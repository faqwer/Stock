# T0 실측 원클릭 래퍼 (후보 AG 선행 · docs/WORK-2026-08-12-premarket-two-stage-trigger.md §T0)
#
#   S:\wd\Stock> .\scripts\analysis\t0.ps1
#
# 오늘 덤프가 0~1건이면 **덤프**를, 2건 이상이면 **판정(--compare)** 을 돌린다.
# 강제 지정: .\scripts\analysis\t0.ps1 -Mode dump   |   -Mode compare
#
# 이 파일은 매매 경로가 아니다. 주문을 내지 않고 조회 3종만 부른다.

param([ValidateSet('auto', 'dump', 'compare')][string]$Mode = 'auto', [switch]$Force,
    # ⚠️ 회차마다 종목이 갈리면 **쌍 비교가 통째로 무의미해진다**(2026-09-15 에 실제로 밟았다 —
    # volume-rank 순위가 바뀌어 공통 종목이 005930 하나뿐이었다). 같은 날 여러 번 잴 때는 고정한다.
    [string]$Tickers = '')

$ErrorActionPreference = 'Stop'

# ⚠️ node 는 stdout 에 UTF-8 바이트를 쓰는데 Windows PowerShell 5.1 은 콘솔 코드페이지(한국어
# 949)로 디코드한다 — 예약 실행 로그가 통째로 깨져 **아침에 읽을 수 없다**(실측 2026-09-15).
# 자식 프로세스 출력을 UTF-8 로 읽도록 여기서 먼저 못박는다.
try {
    [Console]::OutputEncoding = [Text.Encoding]::UTF8
    $OutputEncoding = [Text.Encoding]::UTF8
}
catch { }
$repo = Resolve-Path (Join-Path $PSScriptRoot '..\..')
Set-Location $repo

if (-not (Test-Path (Join-Path $repo '.env'))) {
    Write-Host "❌ .env 가 없다: $repo\.env" -ForegroundColor Red
    exit 1
}

# 오늘 덤프 건수 — 파일명이 t0-YYYYMMDD-HHMM.json 이다.
$today = Get-Date -Format 'yyyyMMdd'
$dir = Join-Path $repo 'cache\t0'
$count = 0
if (Test-Path $dir) {
    $count = @(Get-ChildItem $dir -Filter "t0-$today-*.json" -ErrorAction SilentlyContinue).Count
}

if ($Mode -eq 'auto') { $Mode = if ($count -ge 2) { 'compare' } else { 'dump' } }

Write-Host ""
Write-Host "■ T0 — 오늘($today) 덤프 $count 건 · 모드: $Mode" -ForegroundColor Cyan

if ($Mode -eq 'compare') {
    $ErrorActionPreference = 'Continue'   # ↓ 아래 주석 참조
    node scripts/analysis/t0-premarket-probe.mjs --compare 2>&1 | ForEach-Object { $_.ToString() }
    exit $LASTEXITCODE
}

# ⚠️ 시각 가드. 판정은 "이른 덤프 = 장전 동시호가" 를 전제한다 — 엉뚱한 시각에 찍힌 덤프가
# 같은 날짜 폴더에 끼면 그게 '이른 덤프' 가 되어 **조용히 틀린 결론**이 나온다(자정 덤프면
# 현재가가 전일 종가라 "08:30 은 전일 종가다" 로 읽힌다). 재려면 -Force 를 붙인다.
$h = (Get-Date).Hour
if (-not $Force -and ($h -lt 8 -or $h -ge 10)) {
    Write-Host "⛔ 지금은 $('{0:00}:{1:00}' -f $h, (Get-Date).Minute) 다. T0 덤프는 08:35~08:45 와 09:03 두 시각에만 뜬다." -ForegroundColor Red
    Write-Host "   지금 찍으면 오늘 판정의 '이른 덤프' 가 이 파일이 되어 결론이 뒤집힌다." -ForegroundColor Red
    Write-Host "   그래도 재려면: .\scripts\analysis\t0.ps1 -Mode dump -Force" -ForegroundColor DarkGray
    exit 1
}

# 데몬이 떠 있으면 limiter 가 겹쳐 양쪽 다 EGW00201 을 맞는다. 스크립트도 경고하지만
# 여기서 먼저 보여 준다 — 09:03 회차는 데몬을 내리고 재는 편이 낫다.
$pidFile = Join-Path $repo 'state\daemon.pid'
if (Test-Path $pidFile) {
    Write-Host "⚠️ state\daemon.pid 가 있다. 데몬이 살아 있으면 호출이 겹친다 — 아래 경고를 확인하라." -ForegroundColor Yellow
}

# ⚠️ **`Stop` 인 채로 node 를 부르면 안 된다.** Windows PowerShell 5.1 은 네이티브 프로세스의
# stderr 한 줄을 `NativeCommandError` 로 올리는데, `$ErrorActionPreference='Stop'` 이면 그것이
# **치명 오류**가 되어 스크립트가 거기서 죽는다. 이 프로브는 첫 줄부터 stderr 에 limiter 배너를
# 쓰므로 **덤프가 한 건도 안 뜬 채 로그에는 헤더만 남는다**(실측 2026-09-15 · 예약 실행 경로).
# 종료 판정은 어차피 아래 `$LASTEXITCODE` 가 한다. `2>&1 | ForEach-Object { $_.ToString() }` 는
# ErrorRecord 포장(파일·줄번호·CategoryInfo 6줄)을 벗겨 로그를 사람이 읽을 수 있게 만든다.
$ErrorActionPreference = 'Continue'
$probeArgs = @('--env-file=.env', 'scripts/analysis/t0-premarket-probe.mjs')
if ($Tickers) { $probeArgs += @('--tickers', $Tickers) }
node @probeArgs 2>&1 | ForEach-Object { $_.ToString() }
$code = $LASTEXITCODE

if ($code -eq 0) {
    $after = @(Get-ChildItem $dir -Filter "t0-$today-*.json" -ErrorAction SilentlyContinue).Count
    Write-Host ""
    if ($after -ge 2) {
        Write-Host "→ 오늘 덤프 $after 건. 이제 판정: .\scripts\analysis\t0.ps1" -ForegroundColor Green
    }
    else {
        Write-Host "→ 오늘 덤프 $after 건. 09:03 에 한 번 더 돌린 뒤 같은 명령으로 판정한다." -ForegroundColor Green
    }
}
exit $code
