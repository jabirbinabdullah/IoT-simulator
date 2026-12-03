# CI lokal: langkah yang sama dengan ci.yml (baru).
# Bukti "hijau" sebelum PR bila CI GitHub Actions tidak bisa jalan (kuota habis).
#   powershell -ExecutionPolicy Bypass -File scripts/ci-local.ps1
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)

$steps = @(
    @{ Name = 'npm ci'; Dir = '.'; Cmd = 'npm ci' },
    @{ Name = 'Typecheck'; Dir = '.'; Cmd = 'npm run typecheck' },
    @{ Name = 'Unit test'; Dir = '.'; Cmd = 'npm test' }
)

foreach ($s in $steps) {
    Write-Host "==> $($s.Name)" -ForegroundColor Cyan
    Push-Location $s.Dir
    try { cmd /c $s.Cmd; $code = $LASTEXITCODE } finally { Pop-Location }
    if ($code -ne 0) {
        Write-Host "CI lokal GAGAL di langkah: $($s.Name)" -ForegroundColor Red
        exit $code
    }
}
Write-Host 'CI lokal HIJAU' -ForegroundColor Green
