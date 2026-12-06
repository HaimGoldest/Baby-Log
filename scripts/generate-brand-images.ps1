<#
  Regenerates the images made from the full logo (the artwork with the
  "BabyLog" wordmark): the login page logo and the link-preview image.

  Usage (from the repository root, Windows PowerShell 5.1):
    npm run images:generate                                         # from assets-source/logo-with-text.jpeg
    npm run images:generate -- -Source C:\path\to\logo-with-text.png

  Give a square, opaque PNG or JPG of at least 1024x1024. The artwork is
  opaque and photographic, so neither output is PNG, which would be several
  times larger for no visible gain:
    src/assets/images/login-logo.webp  480x480 WebP; the login page shows it
                                       at 240px, so it stays sharp on 2x
                                       screens. The service worker prefetches
                                       /assets/images/, so it shows offline too.
    src/assets/social/og-image.jpg     1200x630 JPEG, the Open Graph preview
                                       size: the logo centred at full height,
                                       its background carried out to the sides.
                                       JPEG because not every link-preview
                                       crawler reads WebP. Kept out of
                                       /assets/images/ so that app installs do
                                       not download it.

  The og:image tags in src/index.html state the preview's size and type; keep
  them in step. Resizing uses System.Drawing, which ships with Windows, and has
  no WebP encoder; the WebP is encoded by headless Microsoft Edge (also part of
  Windows), or Chrome, through a canvas.
#>
param(
  [string]$Source = 'assets-source/logo-with-text.jpeg',
  [string]$LoginLogo = 'src/assets/images/login-logo.webp',
  [string]$OgImage = 'src/assets/social/og-image.jpg',
  [ValidateRange(50, 100)]
  [int]$Quality = 85
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$LoginLogoSize = 480
$OgWidth = 1200
$OgHeight = 630
# WebP at 80 matches the JPEG at 85 by eye, at well under its size.
$WebpQuality = 0.8
$Browsers = @(
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
)

# Resolves against the PowerShell location; .NET resolves relative paths
# against the process directory, which can differ.
function Resolve-OutputPath([string]$path) {
  $fullPath = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($path)
  New-Item -ItemType Directory -Force (Split-Path $fullPath) | Out-Null
  return $fullPath
}

# Loads the source copied into memory, so the file is not held open.
function Read-Logo([string]$path) {
  $file = New-Object System.Drawing.Bitmap((Resolve-Path $path).Path)
  $bitmap = New-Object System.Drawing.Bitmap($file)
  $file.Dispose()
  return $bitmap
}

# An opaque canvas with high-quality scaling, and the Graphics drawing on it.
function New-Canvas([int]$width, [int]$height) {
  $canvas = New-Object System.Drawing.Bitmap($width, $height, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
  $g = [System.Drawing.Graphics]::FromImage($canvas)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
  return $canvas, $g
}

# Draws a region of the image into a rectangle. Tile-flip sampling stops the
# bicubic filter from fading the region's edges.
function Write-Region($g, $image, [int[]]$to, [int[]]$from) {
  $attributes = New-Object System.Drawing.Imaging.ImageAttributes
  $attributes.SetWrapMode([System.Drawing.Drawing2D.WrapMode]::TileFlipXY)
  $target = New-Object System.Drawing.Rectangle($to[0], $to[1], $to[2], $to[3])
  $g.DrawImage($image, $target, $from[0], $from[1], $from[2], $from[3], [System.Drawing.GraphicsUnit]::Pixel, $attributes)
}

function Save-Jpeg($bitmap, [string]$path) {
  $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
  $parameters = New-Object System.Drawing.Imaging.EncoderParameters(1)
  $parameters.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]$Quality)
  $bitmap.Save($path, $codec, $parameters)
  Write-Result $path $bitmap.Width $bitmap.Height
  $bitmap.Dispose()
}

function Save-Webp($bitmap, [string]$path) {
  [IO.File]::WriteAllBytes($path, (ConvertTo-WebpBytes $bitmap))
  Write-Result $path $bitmap.Width $bitmap.Height
  $bitmap.Dispose()
}

function Write-Result([string]$path, [int]$width, [int]$height) {
  Write-Host ("{0,-17} {1}x{2}  {3:N0} KB" -f (Split-Path $path -Leaf), $width, $height, ((Get-Item $path).Length / 1KB))
}

function Find-Browser() {
  $browser = $Browsers | Where-Object { Test-Path $_ } | Select-Object -First 1
  if (-not $browser) { throw 'The WebP is encoded by Microsoft Edge or Google Chrome; neither was found.' }
  return $browser
}

# A page that draws the image on an opaque canvas, so the WebP carries no
# alpha channel, and prints it back as a WebP data URL. The image goes in as a
# data URL too: a file URL would taint the canvas and block reading it back.
function New-EncoderPage($bitmap) {
  $stream = New-Object IO.MemoryStream
  $bitmap.Save($stream, [System.Drawing.Imaging.ImageFormat]::Png)
  $png = [Convert]::ToBase64String($stream.ToArray())
  return @"
<!doctype html><meta charset="utf-8"><pre id="out"></pre><script>
const img = new Image();
img.onload = () => {
  const canvas = Object.assign(document.createElement('canvas'), { width: img.naturalWidth, height: img.naturalHeight });
  canvas.getContext('2d', { alpha: false }).drawImage(img, 0, 0);
  document.getElementById('out').textContent = canvas.toDataURL('image/webp', $WebpQuality);
};
img.src = 'data:image/png;base64,$png';
</script>
"@
}

# Encodes the bitmap as WebP in a headless browser, which prints the page's
# DOM once the image has loaded and been encoded.
function ConvertTo-WebpBytes($bitmap) {
  # Windows PowerShell turns redirected stderr into errors, which 'Stop' would
  # make fatal; the browser's console chatter there is not a failure.
  $ErrorActionPreference = 'Continue'
  $work = Join-Path ([IO.Path]::GetTempPath()) ('brand-webp-' + [Guid]::NewGuid())
  $page = Join-Path $work 'encode.html'
  New-Item -ItemType Directory $work | Out-Null
  Set-Content -Path $page -Value (New-EncoderPage $bitmap) -Encoding Ascii
  try {
    $dom = & (Find-Browser) --headless=new --disable-gpu --no-first-run "--user-data-dir=$work\profile" --virtual-time-budget=10000 --dump-dom ([Uri]$page).AbsoluteUri 2>$null | Out-String
  } finally {
    Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
  }
  if ($dom -notmatch 'data:image/webp;base64,([A-Za-z0-9+/=]+)') { throw 'The browser returned no WebP image.' }
  # The comma keeps PowerShell from unrolling the array into single bytes.
  return , [Convert]::FromBase64String($Matches[1])
}

function New-LoginLogo($logo) {
  $canvas, $g = New-Canvas $LoginLogoSize $LoginLogoSize
  Write-Region $g $logo @(0, 0, $LoginLogoSize, $LoginLogoSize) @(0, 0, $logo.Width, $logo.Height)
  $g.Dispose()
  return $canvas
}

# One side's fill: the logo's outermost columns averaged across and smoothed
# down, so the background carries on from the edge with no seam or streaks.
function New-EdgeStrip($logo, [int]$fromX) {
  $strip, $g = New-Canvas 1 64
  Write-Region $g $logo @(0, 0, 1, 64) @($fromX, 0, 8, $logo.Height)
  $g.Dispose()
  return $strip
}

# The logo centred at full height, with each side filled from its own edge.
function New-OgImage($logo) {
  $canvas, $g = New-Canvas $OgWidth $OgHeight
  $side = [int](($OgWidth - $OgHeight) / 2)
  $left = New-EdgeStrip $logo 0
  $right = New-EdgeStrip $logo ($logo.Width - 8)
  Write-Region $g $left @(0, 0, $side, $OgHeight) @(0, 0, 1, 64)
  Write-Region $g $right @(($OgWidth - $side), 0, $side, $OgHeight) @(0, 0, 1, 64)
  Write-Region $g $logo @($side, 0, $OgHeight, $OgHeight) @(0, 0, $logo.Width, $logo.Height)
  $g.Dispose(); $left.Dispose(); $right.Dispose()
  return $canvas
}

$logo = Read-Logo $Source
if ($logo.Width -ne $logo.Height) { throw "Source must be square; it is $($logo.Width)x$($logo.Height)." }
if ($logo.Width -lt 1024) {
  Write-Warning "Source is $($logo.Width)px wide: the link preview is upscaled and will look soft."
}

Save-Webp (New-LoginLogo $logo) (Resolve-OutputPath $LoginLogo)
Save-Jpeg (New-OgImage $logo) (Resolve-OutputPath $OgImage)
$logo.Dispose()
