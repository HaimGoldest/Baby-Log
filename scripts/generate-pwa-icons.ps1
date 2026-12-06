<#
  Regenerates the PWA icon set in src/assets/icons/ from one logo image.

  Usage (from the repository root, Windows PowerShell 5.1):
    npm run icons:generate                                   # from src/favicon.ico (192px frame)
    npm run icons:generate -- -Source C:\path\to\logo.png    # from a high-resolution logo

  Give a square PNG or JPG of at least 512x512 (1024x1024 is ideal); an .ico
  works too, and its largest frame is used. Every output is written in one
  run, so replacing the logo never leaves the set half old, half new:
    icon-192.png, icon-512.png    purpose "any": the logo as is, transparent corners kept
    icon-maskable-192/512.png     purpose "maskable": the logo at 80% (the maskable
                                  safe zone) on a solid background, so any launcher
                                  shape crops only background
    apple-touch-icon.png          180x180, opaque: iOS turns transparency black and
                                  rounds the corners itself

  -Background must match the colour at the edge of the logo, so the logo blends
  into the padding. Uses System.Drawing, which ships with Windows.
#>
param(
  [string]$Source = 'src/favicon.ico',
  [string]$OutDir = 'src/assets/icons',
  [string]$Background = '#79685f'
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

# Loads the source as a bitmap; for an .ico, the largest frame it holds.
function Read-Logo([string]$path) {
  $fullPath = (Resolve-Path $path).Path
  if ([IO.Path]::GetExtension($fullPath) -ieq '.ico') {
    $icon = New-Object System.Drawing.Icon($fullPath, 1024, 1024)
    return $icon.ToBitmap()
  }
  return New-Object System.Drawing.Bitmap($fullPath)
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
  $path = Join-Path $OutDir $name
  $bitmap.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
  $bitmap.Dispose()
  Write-Host ("{0,-24} {1}x{1}" -f $name, $size)
}

$logo = Read-Logo $Source
if ($logo.Width -lt 512) {
  Write-Warning "Source is $($logo.Width)px wide: the 512px icons are upscaled and will look soft."
}

New-Item -ItemType Directory -Force $OutDir | Out-Null
$transparent = [System.Drawing.Color]::Transparent
$solid = [System.Drawing.ColorTranslator]::FromHtml($Background)

Save-Icon $logo 'icon-192.png' 192 1.0 $transparent
Save-Icon $logo 'icon-512.png' 512 1.0 $transparent
Save-Icon $logo 'icon-maskable-192.png' 192 0.8 $solid
Save-Icon $logo 'icon-maskable-512.png' 512 0.8 $solid
Save-Icon $logo 'apple-touch-icon.png' 180 1.0 $solid
$logo.Dispose()
