<#
  Regenerates every app icon from one square image: the PWA set in
  src/assets/icons/ and the browser-tab src/favicon.ico.

  Usage (from the repository root, Windows PowerShell 5.1):
    npm run icons:generate                                   # from assets-source/logo.jpeg
    npm run icons:generate -- -Source C:\path\to\logo.png
    npm run icons:generate -- -Source C:\path\to\logo.png -MaskableScale 0.8
    npm run icons:generate -- -FaviconCrop 373,138,320

  Give a square PNG or JPG of at least 512x512 (1024x1024 is ideal). Every
  output is written in one run, so replacing the image never leaves the set
  half old, half new:
    icon-192.png, icon-512.png    purpose "any": the image as is
    icon-maskable-192/512.png     purpose "maskable": launchers crop it to their
                                  own shape; only the centred circle of 80%
                                  diameter (the safe zone) is sure to show
    apple-touch-icon.png          180x180, opaque: iOS turns transparency black
                                  and rounds the corners itself
    src/favicon.ico               16, 32 and 48px frames for browser tabs, cut
                                  from -FaviconCrop (below)

  A browser tab draws the favicon at 16px, where the whole logo is a smudge,
  so the favicon is cut from -FaviconCrop: a square of the source given as
  x,y,side in source pixels. The default frames the baby's head in
  assets-source/logo.jpeg. The square is masked to its inscribed circle, with
  fully transparent corners and an anti-aliased rim, and the 16px frame is
  lightly sharpened. A new logo needs a new crop; -FaviconCrop full draws the
  whole image instead, unmasked. After the favicon changes, bump the ?v= on
  its link in src/index.html: browsers keep tab icons in a store of their
  own, keyed by URL, and may not fetch the same URL again.

  Full-bleed artwork, whose background runs to the edges with the subject
  inside the safe zone, keeps the default -MaskableScale 1.0: the maskable
  icons are the image itself, unpadded, so there is no seam to show. A logo
  that needs room to fit the safe zone takes -MaskableScale 0.8 and is padded
  with -Background, which defaults to the average colour along the image's
  edge; that blends only where the edge is one flat colour, so a gradient
  background should stay at 1.0. -Background also fills any transparency in
  the opaque apple-touch-icon.

  Uses System.Drawing, which ships with Windows.
#>
param(
  [string]$Source = 'assets-source/logo.jpeg',
  [string]$OutDir = 'src/assets/icons',
  [string]$Favicon = 'src/favicon.ico',
  [ValidateRange(0.5, 1.0)]
  [double]$MaskableScale = 1.0,
  [string]$Background = '',
  [string]$FaviconCrop = '373,138,320'
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$FaviconSizes = @(16, 32, 48)
# Unsharp-mask strength for the 16px favicon frame, which scaling leaves
# soft. Larger frames are left as drawn: sharpening gives them halos.
$FaviconSharpen = 0.5
$Transparent = [System.Drawing.Color]::Transparent

# Resolves against the PowerShell location; .NET resolves relative paths
# against the process directory, which can differ.
function Resolve-OutputPath([string]$path) {
  return $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($path)
}

# Loads the source as a bitmap, copied into memory so the file is not held
# open while the outputs are written.
function Read-Logo([string]$path) {
  $fullPath = (Resolve-Path $path).Path
  # A favicon is an output, and too small to start from. Its PNG frames are
  # also beyond System.Drawing.Icon in Windows PowerShell, which misreads them.
  if ([IO.Path]::GetExtension($fullPath) -ieq '.ico') {
    throw 'Give a PNG or JPG of at least 512x512, not an .ico.'
  }
  $file = New-Object System.Drawing.Bitmap($fullPath)
  $bitmap = New-Object System.Drawing.Bitmap($file)
  $file.Dispose()
  return $bitmap
}

# The average colour along the image's outer edge, made opaque.
function Get-EdgeColor($logo) {
  $right = $logo.Width - 1
  $bottom = $logo.Height - 1
  $samples = foreach ($step in 0..63) {
    $x = [int]($right * $step / 63)
    $y = [int]($bottom * $step / 63)
    $logo.GetPixel($x, 0); $logo.GetPixel($x, $bottom)
    $logo.GetPixel(0, $y); $logo.GetPixel($right, $y)
  }
  $channels = foreach ($name in 'R', 'G', 'B') {
    [int]($samples | Measure-Object -Property $name -Average).Average
  }
  return [System.Drawing.Color]::FromArgb(255, $channels[0], $channels[1], $channels[2])
}

# The favicon's source square from -FaviconCrop ('x,y,side', or 'full' for
# the whole image, which returns $null). Commas or spaces separate the
# numbers, so the value works from npm and from a PowerShell array alike.
function Get-FaviconRect($logo, [string]$crop) {
  if ($crop -eq 'full') { return $null }
  $parts = @($crop.Trim() -split '[,\s]+')
  if ($parts.Count -ne 3 -or @($parts | Where-Object { $_ -notmatch '^\d+$' }).Count) {
    throw "-FaviconCrop takes x,y,side in source pixels, or full; got '$crop'."
  }
  $x, $y, $side = $parts | ForEach-Object { [int]$_ }
  # Smaller than the largest frame would mean upscaling it.
  $minSide = ($FaviconSizes | Measure-Object -Maximum).Maximum
  if ($side -lt $minSide -or $x + $side -gt $logo.Width -or $y + $side -gt $logo.Height) {
    throw ("-FaviconCrop {0} must be at least {1}px and lie inside the {2}x{3} source." -f $crop, $minSide, $logo.Width, $logo.Height)
  }
  return New-Object System.Drawing.Rectangle($x, $y, $side, $side)
}

# Draws the logo, or its $crop rectangle, centred on a square canvas, scaled
# to $scale of its side.
function New-IconBitmap($logo, [int]$size, [double]$scale, $fill, $crop = $null) {
  if (-not $crop) { $crop = New-Object System.Drawing.Rectangle(0, 0, $logo.Width, $logo.Height) }
  $canvas = New-Object System.Drawing.Bitmap($size, $size)
  $g = [System.Drawing.Graphics]::FromImage($canvas)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
  $g.Clear($fill)

  $side = [int][Math]::Round($size * $scale)
  $offset = [int](($size - $side) / 2)
  # Tile-flip sampling stops the bicubic filter from fading the logo's edges.
  $attributes = New-Object System.Drawing.Imaging.ImageAttributes
  $attributes.SetWrapMode([System.Drawing.Drawing2D.WrapMode]::TileFlipXY)
  $target = New-Object System.Drawing.Rectangle($offset, $offset, $side, $side)
  $g.DrawImage($logo, $target, $crop.X, $crop.Y, $crop.Width, $crop.Height, [System.Drawing.GraphicsUnit]::Pixel, $attributes)
  $g.Dispose()
  return $canvas
}

# Unsharp mask: moves each pixel's colour away from the mean of its 3x3
# neighbourhood (edges clamped) by $amount. Alpha is kept.
function Invoke-Sharpen($bitmap, [double]$amount) {
  $size = $bitmap.Width
  $max = $size - 1
  $source = New-Object 'System.Drawing.Color[,]' $size, $size
  for ($y = 0; $y -lt $size; $y++) {
    for ($x = 0; $x -lt $size; $x++) { $source[$x, $y] = $bitmap.GetPixel($x, $y) }
  }
  for ($y = 0; $y -lt $size; $y++) {
    for ($x = 0; $x -lt $size; $x++) {
      $sum = @(0, 0, 0)
      for ($dy = -1; $dy -le 1; $dy++) {
        for ($dx = -1; $dx -le 1; $dx++) {
          $near = $source[[Math]::Min($max, [Math]::Max(0, $x + $dx)), [Math]::Min($max, [Math]::Max(0, $y + $dy))]
          $sum[0] += $near.R; $sum[1] += $near.G; $sum[2] += $near.B
        }
      }
      $pixel = $source[$x, $y]
      $channels = @($pixel.R, $pixel.G, $pixel.B)
      for ($i = 0; $i -lt 3; $i++) {
        $value = $channels[$i] + $amount * ($channels[$i] - $sum[$i] / 9)
        $channels[$i] = [Math]::Min(255, [Math]::Max(0, [int][Math]::Round($value)))
      }
      $bitmap.SetPixel($x, $y, [System.Drawing.Color]::FromArgb($pixel.A, $channels[0], $channels[1], $channels[2]))
    }
  }
}

# Masks the bitmap to its inscribed circle. Pixels wholly outside become fully
# transparent, and each pixel on the rim keeps the share of it the circle
# covers, sampled on an 8x8 grid, so the edge is smooth on any tab colour.
# Colour channels are kept, so a rim pixel blends its own colour into the tab
# and shows no dark or light fringe.
function Set-CircleMask($bitmap) {
  $radius = $bitmap.Width / 2.0
  # Half a pixel's diagonal: pixels whose centre is further than this from the
  # circle lie wholly inside or wholly outside it.
  $reach = [Math]::Sqrt(2) / 2
  for ($y = 0; $y -lt $bitmap.Height; $y++) {
    for ($x = 0; $x -lt $bitmap.Width; $x++) {
      $distance = [Math]::Sqrt([Math]::Pow($x + 0.5 - $radius, 2) + [Math]::Pow($y + 0.5 - $radius, 2))
      if ($distance -le $radius - $reach) { continue }
      $covered = 0
      if ($distance -lt $radius + $reach) {
        for ($sy = 0; $sy -lt 8; $sy++) {
          for ($sx = 0; $sx -lt 8; $sx++) {
            $dx = $x + ($sx + 0.5) / 8 - $radius
            $dy = $y + ($sy + 0.5) / 8 - $radius
            if ($dx * $dx + $dy * $dy -le $radius * $radius) { $covered++ }
          }
        }
      }
      $pixel = $bitmap.GetPixel($x, $y)
      $alpha = [int][Math]::Round($pixel.A * $covered / 64)
      $bitmap.SetPixel($x, $y, [System.Drawing.Color]::FromArgb($alpha, $pixel.R, $pixel.G, $pixel.B))
    }
  }
}

# One favicon frame: the crop drawn at $size, then, unless it is the whole
# image, sharpened at 16px and masked to a circle.
function New-FaviconBitmap($logo, [int]$size, $crop) {
  $bitmap = New-IconBitmap $logo $size 1.0 $Transparent $crop
  if ($crop) {
    if ($size -eq 16) { Invoke-Sharpen $bitmap $FaviconSharpen }
    Set-CircleMask $bitmap
  }
  return $bitmap
}

function Save-Icon($logo, [string]$name, [int]$size, [double]$scale, $fill) {
  $bitmap = New-IconBitmap $logo $size $scale $fill
  $bitmap.Save((Join-Path $OutDir $name), [System.Drawing.Imaging.ImageFormat]::Png)
  $bitmap.Dispose()
  Write-Host ("{0,-24} {1}x{1}" -f $name, $size)
}

# One favicon frame as 32-bit RGBA PNG bytes.
function ConvertTo-PngBytes($logo, [int]$size, $crop) {
  $bitmap = New-FaviconBitmap $logo $size $crop
  $stream = New-Object IO.MemoryStream
  $bitmap.Save($stream, [System.Drawing.Imaging.ImageFormat]::Png)
  $bitmap.Dispose()
  # The comma keeps PowerShell from unrolling the array into single bytes.
  return , $stream.ToArray()
}

# ICONDIRENTRY: width and height (0 stands for 256), no palette, one plane,
# 32 bits per pixel, then the frame's length and offset in the file.
function Write-IcoEntry($writer, [int]$size, [int]$length, [int]$offset) {
  $side = [byte]($size % 256)
  $writer.Write($side); $writer.Write($side)
  $writer.Write([byte]0); $writer.Write([byte]0)
  $writer.Write([uint16]1); $writer.Write([uint16]32)
  $writer.Write([uint32]$length); $writer.Write([uint32]$offset)
}

# Writes a multi-size .ico with PNG frames, which every current browser reads.
function Save-Favicon($logo, [string]$path, $crop) {
  $frames = New-Object 'System.Collections.Generic.List[byte[]]'
  foreach ($size in $FaviconSizes) { $frames.Add((ConvertTo-PngBytes $logo $size $crop)) }

  $writer = New-Object IO.BinaryWriter([IO.File]::Create($path))
  # ICONDIR: reserved, type 1 (icon), frame count.
  $writer.Write([uint16]0); $writer.Write([uint16]1); $writer.Write([uint16]$frames.Count)
  $offset = 6 + 16 * $frames.Count
  for ($i = 0; $i -lt $frames.Count; $i++) {
    Write-IcoEntry $writer $FaviconSizes[$i] $frames[$i].Length $offset
    $offset += $frames[$i].Length
  }
  foreach ($frame in $frames) { $writer.Write($frame) }
  $writer.Dispose()
  $from = if ($crop) { "circle cut from {0},{1},{2}" -f $crop.X, $crop.Y, $crop.Width } else { 'whole image' }
  Write-Host ("{0,-24} {1} ({2})" -f (Split-Path $path -Leaf), ($FaviconSizes -join ', '), $from)
}

$logo = Read-Logo $Source
if ($logo.Width -lt 512) {
  Write-Warning "Source is $($logo.Width)px wide: the 512px icons are upscaled and will look soft."
}
# Checked before anything is written, so a bad crop leaves every icon as it was.
$faviconRect = Get-FaviconRect $logo $FaviconCrop

$OutDir = Resolve-OutputPath $OutDir
New-Item -ItemType Directory -Force $OutDir | Out-Null
$solid = if ($Background) { [System.Drawing.ColorTranslator]::FromHtml($Background) } else { Get-EdgeColor $logo }
if ($MaskableScale -lt 1.0) {
  Write-Host ("Maskable icons at {0:P0} on {1}" -f $MaskableScale, [System.Drawing.ColorTranslator]::ToHtml($solid))
}

Save-Icon $logo 'icon-192.png' 192 1.0 $Transparent
Save-Icon $logo 'icon-512.png' 512 1.0 $Transparent
Save-Icon $logo 'icon-maskable-192.png' 192 $MaskableScale $solid
Save-Icon $logo 'icon-maskable-512.png' 512 $MaskableScale $solid
Save-Icon $logo 'apple-touch-icon.png' 180 1.0 $solid
Save-Favicon $logo (Resolve-OutputPath $Favicon) $faviconRect
$logo.Dispose()
