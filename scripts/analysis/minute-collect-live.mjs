#!/usr/bin/env node
/**
 * 유동성 종목 1년치 1분봉 수집 — **실전 앱키 · 시세 조회 전용** (분석 전용 · 2026-12-16 사용자 요청 *"실전 앱키를 받을테니"*)
 *
 *     node scripts/analysis/minute-collect-live.mjs --plan                 # 대상 수만 센다(KIS 0)
 *     node scripts/analysis/minute-collect-live.mjs --probe                # 3건만 받아 본다(실전 키 동작·속도 확인)
 *     node scripts/analysis/minute-collect-live.mjs [--rate 5] [--workers 4] [--limit N]
 *     node scripts/analysis/minute-collect-live.mjs --paper [--mini-pc-stopped-until 2026-12-21T07:50]   # 모의 키 · 최신 날짜부터 거꾸로
 *
 * `--paper`(2026-12-16 사용자 *"실전키와 모의키 2개 같이 받으면?"*): 운영 `.env` 에서 **KIS_BASE_URL·APP_KEY·APP_SECRET 세 줄만** 읽어
 *   모의 서버로 같은 일을 하되 **최신 날짜부터 거꾸로** 받는다(실전 키 작업과 가운데서 만난다 · 이미 받은 파일은 서로 건너뛴다).
 *   ⚠️ 모의 키는 mini_pc 운영 데몬과 **같은 키**다 — 평일 07:50~22:00 KST 에는 돌지 않는다(시작 거부 + 도는 중 닿으면 중단).
 *   ⚠️ **실전 키도 같다(L0 C6 · 2026-12-22)** — `.env.collect` 의 실전 키가 L0 부터 mini_pc live 매매 키라 같은 시간 차단을 받는다.
 *   `--mini-pc-stopped-until <KST 시각>` = 사용자가 mini_pc 데몬·GUI 를 멈췄다고 말한 기간에만 붙인다(그 시각까지만 시간 제한 해제 ·
 *   지나면 다시 평일 07:50~22:00 금지 · 리뷰 차단 1 — 무기한 해제 금지 · 2026-12-16 사용자 *"mini_pc 운영 데몬을 그동안 잠시 멈출게
 *   보유종목도없어서 괜찮다"*) · 이 PC 의 데몬이 살아 있으면 어느 경우든 거부(시작 + 10건마다 재확인).
 *
 * 무엇을: KRX 일봉으로 날짜별 대상(전일까지 20일 평균 거래대금 ≥ 50억 · 상품 제외 · 전일 종가 ≥ MIN_PRICE)을 만들고,
 *   2025-12-17 부터 **오래된 날짜 순**으로 각 (종목, 날짜)의 정규장 1분봉을 `kis-minute.mjs::fetchDay`(TR FHKST03010230 · 4호출)로
 *   받아 백테스트 폴더 `minute/<종목>/<날짜>.json` 에 쓴다(장후 수집 `collect-backtest-data.mjs` 와 같은 형식 · 이미 있는 파일은 건너뛴다).
 *
 * ── 계약 ────────────────────────────────────────────────────────────────
 *  1. **실전 키는 리포 루트 `.env.collect` 하나에서만 읽는다**(gitignore `.env.*`) · `--paper` 만 운영 `.env` 의 세 줄(주소·앱키·시크릿)을
 *     읽는다(계좌·모드·Supabase 값은 버린다 · process.env 에 넣지 않는다). `--env-file=.env` 로 띄우면 거부한다. 서버 주소가 모드와 다르면 거부한다.
 *  2. **시세 조회 TR 하나만 부른다**(kis-minute 경유). ⚠️ 대상 계산용 `l-backtest-run.mjs` 가 전이적으로 주문·잔고 모듈을 **로드**하지만
 *     호출 경로는 0 이고, 주문은 계좌 env(부재 보장 · 위 거부)와 process.env 의 KIS_* 를 요구해 이중으로 잠긴다(리뷰 권고 2).
 *  3. 키·토큰·URL 을 출력하지 않는다(실패는 rt_cd·msg_cd·e.name 만 — kis-minute 가 소유).
 *  4. 매매 경로가 아니다 · state/ 무접촉 · 수집물 커밋 금지(백테스트 폴더는 gitignore).
 *  5. 연속 실패 20 → 중단(재실행 = 이어 받기) · 0봉도 기록(조회 범위 밖).
 * ──────────────────────────────────────────────────────────────────────────
 * 면책: 분석 도구이며 투자 자문이 아니다.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const LIVE_BASE = 'https://openapi.koreainvestment.com:9443'
const FROM = '20251217'
const args = process.argv.slice(2)
const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d }
const log = (s) => process.stdout.write(`${s}\n`)

// ── 1. 키 격리 ────────────────────────────────────────────────────────────
const PAPER = args.includes('--paper')
for (const k of ['KIS_CANO', 'KIS_ACNT_PRDT_CD', 'KIS_APP_KEY', 'KIS_APP_SECRET', 'KIS_BASE_URL', 'TRADING_MODE', 'SUPABASE_SERVICE_ROLE_KEY']) {
  if (process.env[k]) { log(`거부: 운영 env(${k})가 보인다 — --env-file=.env 없이 실행하라(키는 .env.collect 에서만 읽는다)`); process.exit(1) }
}
// 두 키 모두 mini_pc 운영 데몬과 **같은 키**다 — 모의 키는 paper 운영 키, 실전 키(`.env.collect`)는 L0 부터 live 매매 키다(NQ3 · F25).
// 평일 07:50~22:00 KST 금지 — 같은 키 한도를 나누면 mini_pc 손절 tick 이 `EGW00201` 로 유실된다(PC 가 달라도 한도는 키 단위).
// 해제는 사용자가 mini_pc 데몬을 멈췄다고 말한 기간(`--mini-pc-stopped-until`)뿐이다. 키 파일을 읽기 **전**에 판정한다.
const kstNow = () => { const d = new Date(Date.now() + 9 * 3600e3); return { dow: d.getUTCDay(), hm: d.getUTCHours() * 100 + d.getUTCMinutes() } }
const untilRaw = opt('mini-pc-stopped-until', null)
const untilMs = untilRaw ? Date.parse(`${untilRaw}:00+09:00`) : null
if (untilRaw && !(untilMs > Date.now())) { log('거부: --mini-pc-stopped-until 은 미래의 KST 시각(YYYY-MM-DDTHH:MM)이어야 한다'); process.exit(1) }
if (args.includes('--mini-pc-stopped')) { log('거부: --mini-pc-stopped 는 없앴다 — --mini-pc-stopped-until <KST 시각> 을 쓴다(무기한 해제 금지)'); process.exit(1) }
const keyBlocked = () => { if (untilMs && Date.now() < untilMs) return false; const { dow, hm } = kstNow(); return dow >= 1 && dow <= 5 && hm >= 750 && hm < 2200 }
if (keyBlocked()) { log(`거부: ${PAPER ? '모의' : '실전'} 키는 평일 07:50~22:00 KST 에 쓰지 않는다(mini_pc 운영 데몬과 같은 키)`); process.exit(1) }
const envFile = join(ROOT, PAPER ? '.env' : '.env.collect')
if (!existsSync(envFile)) { log(`거부: ${PAPER ? '.env' : '.env.collect'} 가 없다`); process.exit(1) }
const KEYS3 = ['KIS_BASE_URL', 'KIS_APP_KEY', 'KIS_APP_SECRET']
const kv = {}
for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
  const i = line.indexOf('=')
  if (i > 0 && !line.trimStart().startsWith('#')) kv[line.slice(0, i).trim()] = line.slice(i + 1).trim()
}
if (PAPER) {
  for (const k of Object.keys(kv)) if (!KEYS3.includes(k)) delete kv[k] // 운영 .env 는 세 줄만 쓴다(계좌·모드·Supabase 무접촉)
  if (!/openapivts\.koreainvestment\.com/.test(kv.KIS_BASE_URL ?? '')) { log('거부: .env 의 KIS_BASE_URL 이 모의 서버가 아니다'); process.exit(1) }
} else {
  if (kv.KIS_BASE_URL !== LIVE_BASE) { log('거부: .env.collect 의 KIS_BASE_URL 이 실전 시세 서버 주소가 아니다'); process.exit(1) }
  const extra = Object.keys(kv).filter((k) => !KEYS3.includes(k))
  if (extra.length) { log(`거부: .env.collect 에 다른 키가 ${extra.length}개 있다 — 세 줄만 둔다`); process.exit(1) }
}
if (!kv.KIS_APP_KEY || !kv.KIS_APP_SECRET) { log('거부: KIS_APP_KEY·KIS_APP_SECRET 이 없다'); process.exit(1) }
const { runningDaemonPid } = await import('../../engine/daemonPid.mjs')
// 모드 무관(L0 C6) — 이 PC 데몬이 살아 있으면 같은 PC 의 KIS 한도를 나눈다.
if (runningDaemonPid()) { log('거부: 이 PC 의 데몬이 살아 있다'); process.exit(1) }
const rate = Number(opt('rate', PAPER ? '0.8' : '0.95'))
if (!(rate > 0 && rate <= 15)) { log('거부: --rate 는 0~15'); process.exit(1) }
process.env.KIS_RATE_LIMIT_PER_SEC = String(rate) // limiter 는 import 시점에 읽는다 — 아래 동적 import 전에 둔다

// ── 2. 대상 ──────────────────────────────────────────────────────────────
const { loadPeriod, avgValue20, isProductLike, MIN_PRICE } = await import('./l-backtest-run.mjs')
const { BT_RAW, BT_MINUTE } = await import('./bt-paths.mjs')
const { tradingDays, series } = loadPeriod({ rawDir: BT_RAW, loadFrom: '20251101' })
const targets = []
for (let di = 1; di < tradingDays.length; di++) {
  const t = tradingDays[di], y = tradingDays[di - 1]
  if (t < FROM) continue
  for (const [tk, s] of series) {
    if (isProductLike(s.name) || s.at.get(t) === undefined) continue
    const yi = s.at.get(y)
    if (yi === undefined || s.bars[yi].close < MIN_PRICE || avgValue20(s, y) < 5e9) continue
    if (!existsSync(join(BT_MINUTE, tk, `${t}.json`))) targets.push({ ticker: tk, day: t })
  }
}
targets.sort((a, b) => a.day.localeCompare(b.day) || a.ticker.localeCompare(b.ticker)) // 오래된 날짜 먼저(조회 깊이 ≈ 1년 — 앞이 먼저 사라진다)
if (PAPER) targets.reverse() // 모의 키는 최신 날짜부터(실전 키 작업과 가운데서 만난다)
log(`[${PAPER ? '모의 키' : '실전 키'}] 대상(남은 것) ${targets.length} 종목·일 · ${targets[0]?.day ?? '-'}→${targets.at(-1)?.day ?? '-'} · 예상 호출 ≤ ${targets.length * 4} · 속도 ${rate}건/초`)
if (args.includes('--plan')) process.exit(0)

// ── 3. 수집 ──────────────────────────────────────────────────────────────
const { getToken, kisConfig } = await import('../../engine/kis/auth.mjs')
const { fetchDay, TR_ID } = await import('./kis-minute.mjs')
const kis = kisConfig({ baseUrl: kv.KIS_BASE_URL, appKey: kv.KIS_APP_KEY, appSecret: kv.KIS_APP_SECRET })
if (kis.isVts !== PAPER) { log('거부: 서버 종류가 모드와 다르다'); process.exit(1) }
const limit = args.includes('--probe') ? 3 : Number(opt('limit', 'Infinity'))
const workers = args.includes('--probe') ? 1 : Math.max(1, Math.min(8, Number(opt('workers', '4'))))
const queue = targets.slice(0, Number.isFinite(limit) ? limit : undefined)
const st = { ok: 0, empty: 0, failed: 0, calls: 0, streak: 0, stop: false, seen: 0 }
const t0 = Date.now()
// 리뷰 권고 1 — 두 키 작업·장후 수집이 같은 폴더를 쓴다: tmp 이름에 pid · rename 실패인데 대상이 이미 있으면 버린다
const writeAtomic = (f, text) => {
  const tmp = `${f}.${process.pid}.tmp`
  writeFileSync(tmp, text)
  try { renameSync(tmp, f) } catch (e) { try { unlinkSync(tmp) } catch {} ; if (!existsSync(f)) throw e }
}
let next = 0
async function worker() {
  while (!st.stop && next < queue.length) {
    if (keyBlocked()) { st.stop = true; log('키 금지 시각(평일 07:50~22:00)에 닿았다 — 중단(재실행 = 이어 받기)'); break }
    if (++st.seen % 10 === 0 && runningDaemonPid()) { st.stop = true; log('이 PC 의 데몬이 떴다 — 중단'); break }
    const { ticker, day } = queue[next++]
    if (existsSync(join(BT_MINUTE, ticker, `${day}.json`))) continue // 다른 키 작업이 이미 받았다
    const token = await getToken(kis) // 리뷰 권고 4 — 캐시가 만료 전 토큰을 돌려주고 만료되면 재발급(하루 넘는 무인 실행)
    const r = await fetchDay(kis, token, ticker, day)
    st.calls += r.calls
    if (r.err) {
      st.failed++
      log(`  실패 ${ticker} ${day}: ${r.err}`)
      if (++st.streak >= 20) { st.stop = true; log('연속 실패 20 — 중단(재실행 = 이어 받기)') }
      continue
    }
    st.streak = 0
    mkdirSync(join(BT_MINUTE, ticker), { recursive: true })
    writeAtomic(join(BT_MINUTE, ticker, `${day}.json`), JSON.stringify({ ticker, day, tr: TR_ID, fetchedAt: new Date().toISOString(), source: PAPER ? 'paper-key-collect' : 'live-key-collect', fields: ['hhmmss', 'open', 'high', 'low', 'close', 'volume'], bars: r.bars }))
    if (r.bars.length) st.ok++
    else st.empty++
    const done = st.ok + st.empty + st.failed
    if (done % 500 === 0 || args.includes('--probe')) {
      const sec = (Date.now() - t0) / 1000
      log(`  ${done}/${queue.length} · 받음 ${st.ok} · 0봉 ${st.empty} · 실패 ${st.failed} · 호출 ${st.calls} · 실효 ${(st.calls / sec).toFixed(2)}건/초 · 현재 ${day}${args.includes('--probe') ? ` · ${ticker} ${r.bars.length}봉` : ''}`)
    }
  }
}
await Promise.all(Array.from({ length: workers }, worker))
log(`끝 · 받음 ${st.ok} · 0봉 ${st.empty} · 실패 ${st.failed} · 호출 ${st.calls} · ${((Date.now() - t0) / 60000).toFixed(1)}분`)
