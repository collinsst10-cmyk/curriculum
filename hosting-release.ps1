# Firebase Hosting 배포용 공개 파일만 별도 폴더에 준비한다.
# 기본 동작은 준비만 한다. 운영 전환을 승인받은 뒤에만 -Publish를 사용한다.
param([switch]$Publish, [string]$FirebaseCli = 'firebase')
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

$release = Join-Path ([IO.Path]::GetTempPath()) ('curriculum-host-' + [guid]::NewGuid().ToString('N'))
$public = Join-Path $release 'public'
New-Item -ItemType Directory -Path $public | Out-Null
$trackedAssets = @(git ls-files -- assets)
if ($LASTEXITCODE -ne 0) { throw '공개 이미지 목록을 읽지 못했습니다.' }

# 페이지에서 실제로 참조하는 로컬 스크립트와 스타일만 포함한다.
$pages = @('index.html', 'auth-action.html')
$references = foreach ($page in $pages) {
    $content = Get-Content -LiteralPath $page -Encoding UTF8 -Raw
    [regex]::Matches($content, '(?:src|href)="((?:[A-Za-z0-9_-]+)\.(?:js|css))(?:\?[^"]*)?"') |
      ForEach-Object { $_.Groups[1].Value }
}
$assets = $trackedAssets | Where-Object { $_ -match '^assets/[A-Za-z0-9_-]+\.(png|jpg|jpeg|webp|svg)$' }
$files = @($pages + $references + $assets | Sort-Object -Unique)
foreach ($file in $files) {
    $target = Join-Path $public $file
    $parent = Split-Path -Parent $target
    if (-not (Test-Path -LiteralPath $parent)) { New-Item -ItemType Directory -Path $parent | Out-Null }
    Copy-Item -LiteralPath $file -Destination $target
}
Copy-Item -LiteralPath 'firebase.json','firestore.rules' -Destination $release
Write-Host "배포 준비 폴더: $release"
if (-not $Publish) { return }

Push-Location -LiteralPath $release
try {
    & $FirebaseCli deploy --only hosting --project school-curriculum-478ba --config firebase.json
    if ($LASTEXITCODE -ne 0) { throw 'Firebase Hosting 배포에 실패했습니다.' }
} finally { Pop-Location }
