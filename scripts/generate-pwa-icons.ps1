<#
  Regenerates every app icon from one square image: the PWA set in
  src/assets/icons/ and the browser-tab src/favicon.ico.

  Usage (from the repository root, Windows PowerShell 5.1):
    npm run icons:generate -- -Source C:\path\to\logo.png
    npm run icons:generate -- -Source C:\path\to\logo.png -MaskableScale 0.8

  Give a square PNG or JPG of at least 512x512 (1024x1024 is ideal). Every
  output is written in one run, so replacing the image never leaves the set
  half old, half new:
    icon-192.png, icon-512.png    purpose "any": the image as is
    icon-maskable-192/512.png     purpose "maskable": launchers crop it to their
                                  own shape; only the centred circle of 80%
                                  diameter (the safe zone) is sure to show
    apple-touch-icon.png          180x180, opaque: iOS turns transparency black
                                  and rounds the corners itself
    src/favicon.ico               16, 32 and 48px frames for browser tabs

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
  [string]$Source = '',
  [string]$OutDir = 'src/assets/icons',
  [string]$Favicon = 'src/favicon.ico',
  [ValidateRange(0.5, 1.0)]
  [double]$MaskableScale = 1.0,
  [string]$Background = ''
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

if (-not $Source) {
  throw 'Pass the image to generate from: npm run icons:generate -- -Source C:\path\to\logo.png'
}

$FaviconSizes = @(16, 32, 48)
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

# Draws the logo centred on a square canvas, scaled to $scale of its side.
function New-IconBitmap($logo, [int]$size, [double]$scale, $fill) {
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
  $g.DrawImage($logo, $target, 0, 0, $logo.Width, $logo.Height, [System.Drawing.GraphicsUnit]::Pixel, $attributes)
  $g.Dispose()
  return $canvas
}

function Save-Icon($logo, [string]$name, [int]$size, [double]$scale, $fill) {
  $bitmap = New-IconBitmap $logo $size $scale $fill
  $bitmap.Save((Join-Path $OutDir $name), [System.Drawing.Imaging.ImageFormat]::Png)
  $bitmap.Dispose()
  Write-Host ("{0,-24} {1}x{1}" -f $name, $size)
}

# The logo drawn at one size, as PNG bytes.
function ConvertTo-PngBytes($logo, [int]$size) {
  $bitmap = New-IconBitmap $logo $size 1.0 $Transparent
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
function Save-Favicon($logo, [string]$path) {
  $frames = New-Object 'System.Collections.Generic.List[byte[]]'
  foreach ($size in $FaviconSizes) { $frames.Add((ConvertTo-PngBytes $logo $size)) }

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
  Write-Host ("{0,-24} {1}" -f (Split-Path $path -Leaf), ($FaviconSizes -join ', '))
}

$logo = Read-Logo $Source
if ($logo.Width -lt 512) {
  Write-Warning "Source is $($logo.Width)px wide: the 512px icons are upscaled and will look soft."
}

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
Save-Favicon $logo (Resolve-OutputPath $Favicon)
$logo.Dispose()
