Add-Type -AssemblyName System.Drawing

$srcPath = Join-Path $PSScriptRoot "..\build\icon.png"
if (-not (Test-Path $srcPath)) {
    Write-Error "Source icon not found at $srcPath"
    exit 1
}

$srcImg = [System.Drawing.Image]::FromFile($srcPath)
Write-Output "Source icon loaded: $($srcImg.Width)x$($srcImg.Height)"

$resDir = Join-Path $PSScriptRoot "..\android\app\src\main\res"

$densities = @(
    @{ Name = "mipmap-mdpi"; LegacySize = 48; ForegroundSize = 108 },
    @{ Name = "mipmap-hdpi"; LegacySize = 72; ForegroundSize = 162 },
    @{ Name = "mipmap-xhdpi"; LegacySize = 96; ForegroundSize = 216 },
    @{ Name = "mipmap-xxhdpi"; LegacySize = 144; ForegroundSize = 324 },
    @{ Name = "mipmap-xxxhdpi"; LegacySize = 192; ForegroundSize = 432 }
)

function Resize-Image($source, $targetWidth, $targetHeight, $destFile) {
    $bmp = New-Object System.Drawing.Bitmap $targetWidth, $targetHeight
    $graphics = [System.Drawing.Graphics]::FromImage($bmp)
    $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $graphics.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality

    $graphics.DrawImage($source, 0, 0, $targetWidth, $targetHeight)
    $graphics.Dispose()

    $bmp.Save($destFile, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
    Write-Output "Generated: $destFile ($($targetWidth)x$($targetHeight))"
}

function Create-Foreground($source, $canvasSize, $destFile) {
    # Foreground has a canvas of canvasSize, with the icon centered at ~70% size for the adaptive safe-zone
    $bmp = New-Object System.Drawing.Bitmap $canvasSize, $canvasSize
    $graphics = [System.Drawing.Graphics]::FromImage($bmp)
    $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $graphics.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality

    $iconSize = [int]($canvasSize * 0.72)
    $offset = [int](($canvasSize - $iconSize) / 2)

    $graphics.DrawImage($source, $offset, $offset, $iconSize, $iconSize)
    $graphics.Dispose()

    $bmp.Save($destFile, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
    Write-Output "Generated Foreground: $destFile ($($canvasSize)x$($canvasSize))"
}

foreach ($d in $densities) {
    $dir = Join-Path $resDir $d.Name
    if (-not (Test-Path $dir)) {
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
    }

    $legacyFile = Join-Path $dir "ic_launcher.png"
    $roundFile = Join-Path $dir "ic_launcher_round.png"
    $fgFile = Join-Path $dir "ic_launcher_foreground.png"

    Resize-Image $srcImg $d.LegacySize $d.LegacySize $legacyFile
    Resize-Image $srcImg $d.LegacySize $d.LegacySize $roundFile
    Create-Foreground $srcImg $d.ForegroundSize $fgFile
}

$srcImg.Dispose()
Write-Output "All Android icons generated successfully from build/icon.png!"
