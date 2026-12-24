# CI lokal: langkah yang sama dengan ci.yml (baru).
# Bukti "hijau" sebelum PR bila CI GitHub Actions tidak bisa jalan (kuota habis).
#   powershell -ExecutionPolicy Bypass -File scripts/ci-local.ps1
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)

$steps = @(
    @{ Name = 'npm ci'; Dir = '.'; Cmd = 'npm ci' },
    @{ Name = 'Typecheck'; Dir = '.'; Cmd = 'npm run typecheck' },
    @{ Name = 'Unit test'; Dir = '.'; Cmd = 'npm test' },
    @{ Name = 'Build web'; Dir = '.'; Cmd = 'npm run build' }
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
# --- Secret scan (gitleaks): pengganti job pemindaian rahasia di GitHub Actions.
# Butuh Docker Desktop yang berjalan. Temuan lama yang sudah diperiksa dicatat di .gitleaksignore.
$gitleaksImage = 'ghcr.io/gitleaks/gitleaks:v8.30.1'

function Invoke-SecretScan {
    # Docker dan gitleaks menulis peringatan/log ke stderr. Di Windows PowerShell 5.1, bersama
    # 'Stop' itu dianggap galat dan skrip berhenti walau tidak ada masalah. Di fungsi ini hasil
    # ditentukan oleh kode keluar ($LASTEXITCODE), bukan oleh stderr.
    $ErrorActionPreference = 'Continue'
    docker info *> $null
    if ($LASTEXITCODE -ne 0) {
        Write-Host 'Docker tidak berjalan. Nyalakan Docker Desktop lalu ulangi.' -ForegroundColor Red
        return 1
    }
    $root = (Get-Location).Path
    $mirror = Join-Path ([IO.Path]::GetTempPath()) ('gitleaks-' + [guid]::NewGuid().ToString('N'))
    try {
        # Pindai salinan mirror, bukan folder ini: di worktree, .git menunjuk ke folder
        # lain yang tidak terlihat dari dalam container. Mirror memuat semua branch lokal.
        git clone --quiet --mirror $root $mirror
        if ($LASTEXITCODE -ne 0) { return $LASTEXITCODE }

        $ignoreArgs = @()
        $scanArgs = @()
        if (Test-Path (Join-Path $root '.gitleaksignore')) {
            $ignoreArgs = @('-v', "${root}\.gitleaksignore:/ignore/.gitleaksignore:ro")
            $scanArgs = @('--gitleaks-ignore-path', '/ignore/.gitleaksignore')
        }

        Write-Host '--- riwayat commit (semua branch)'
        docker run --rm -v "${mirror}:/repo" @ignoreArgs -w /repo `
            $gitleaksImage git . --redact --no-banner @scanArgs | Out-Host
        if ($LASTEXITCODE -ne 0) { return $LASTEXITCODE }

        # Perubahan yang belum di-commit, termasuk berkas baru yang belum di-add (yang di-ignore
        # git tidak ikut). Berkas baru diubah jadi diff terhadap /dev/null agar ikut terbaca.
        Write-Host '--- perubahan belum di-commit (termasuk berkas baru)'
        $diff = @(git diff HEAD)
        foreach ($f in @(git -c core.quotepath=off ls-files --others --exclude-standard)) {
            $diff += @(git diff --no-index -- /dev/null $f)
        }
        $diff | docker run --rm -i $gitleaksImage stdin --redact --no-banner | Out-Host
        return $LASTEXITCODE
    }
    finally {
        Remove-Item -Recurse -Force $mirror -ErrorAction SilentlyContinue
    }
}

Write-Host '==> Secret scan (gitleaks)' -ForegroundColor Cyan
$code = Invoke-SecretScan
if ($code -ne 0) {
    Write-Host 'CI lokal GAGAL di langkah: Secret scan (gitleaks)' -ForegroundColor Red
    exit $code
}

Write-Host 'CI lokal HIJAU' -ForegroundColor Green
