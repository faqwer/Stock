#!/usr/bin/env node
/**
 * 후보 `DS` — 통합 계좌 백테스트 러너 (월간 보유 + 주도주 L1 + 단기 매매 · 결정론 · 호출 0) (2026-11-11)
 * 스펙: docs/WORK-2026-11-11-integrated-account-backtest-spec.md (Q1~Q14 ★ⓐ · §Q-개정-DT 가 일일 손실 축을 소유)
 *
 *     node --max-old-space-size=8192 scripts/analysis/ds-account-run.mjs                       # V-A~V-D × 보수/낙관 × 1,000만/1억 + 누적표 (state/ 읽기 전용)
 *     node --max-old-space-size=8192 scripts/analysis/ds-account-run.mjs --seed                # 설정 원천 = 출하 기본(state/ 없는 환경의 연기 시험)
 *     node --max-old-space-size=8192 scripts/analysis/ds-account-run.mjs --parity P0,P1,P1b,P2  # ☁ parity · P3 는 🖧 mini_pc(업종 마스터 필요)
 *     ... --settings-patch '{"core_pct":40,"satellite_pct":60}'   # 가상(얕은 병합 · 출력 virtual:true) · {"settings":{…},"strategies":{"<키>":{…}}} 도 받는다
 *     ... --tag <이름> · --env-daily-loss <pct>(미지정 = MAX_DAILY_LOSS_PCT 환경변수 · 없으면 −5 · daemon.mjs 와 같은 판독)
 *     ... --single --equity 100000000 [--from YYYY-MM-DD] [--to YYYY-MM-DD]   # 후보 DU(GUI 탭) — 설정 1개 × 보수/낙관 · 요약 파일 + `BT_RESULT <run_id>` · 자금 = 10만~100억 원 · 만원 배수(EJ)
 *     ... --coverage [--from …] [--to …]                                       # 후보 DU — 결측 판정만(`BT_COVERAGE <JSON>`)
 *   DU 모드(--single·--coverage)의 stdout 마지막 줄은 마커 하나: BT_RESULT · BT_MISSING(exit 3) · BT_FAILED <코드> <사유>(exit 2 · 내부 오류 exit 1) · BT_COVERAGE.
 *   ⛔ 인자 없는 실행·--parity 는 DU 이전과 출력이 같다(G-DU1) — 새 옵션은 DU 모드에서만 읽는다.
 *     ... --single ... [--regime-mode default|kospi|no-hysteresis] [--virtual-downtrend d1|d2]   # 후보 DV 실험(--single 전용 · 둘 중 하나만 ·
 *         스펙 docs/archive/WORK-2026-11-14-regime-downtrend-experiment-spec.md) — 요약·상세에 experiment 필드 · 미지정이면 출력 불변
 *     ... --single ... [--virtual-swing s2a|dx-q1|dx-q2|ea-v0|ea-v1|pb-a|pb-b|pb-c]   # 후보 DW·DY·EA·EG(pb-* = 하락장 × 종목 상승 추세 눌림목 · docs/WORK-2026-11-18-eg-downtrend-pullback-spec.md) — F 매핑 + 가상 스윙 세 번째 흐름(--single 전용 · --virtual-downtrend·--regime-mode≠default 와 함께 못 쓴다 ·
 *         (예외 조합 1개: --core-mode v2 + --virtual-swing pb-b1c · 후보 EI §13 — 운영 조건 그대로의 EI 백테스트)
 *     ... --single ... [--virtual-gh bb10|bb20|bb30|etf5|etf10|etf15]   # 후보 GH — 하락장 판정일 스윙 신호(H1 자사주 공시 · H2 KOSPI 괴리일 ETF · scripts/analysis/gh-downtrend.mjs · 백로그 3-57 사전 고정)
 *         --core-mode v2 + --virtual-swing pb-b1c + --virtual-panic 과만(현 운영 조건 위 네 번째 흐름 · 우선순위 EI·투매 > H1 > H2) · 미지정이면 출력·run_id·codeHash 불변
 *     ... --single ... [--virtual-panic]   # 후보 FT-E — 하락장 투매일 반등 흐름(일봉 근사 · 신호 = engine/panicRebound.mjs::judgePanic · 단독 또는 --virtual-swing pb-b1c 와 · 미지정이면 출력·run_id 불변)
 *         스펙 docs/archive/WORK-2026-11-14-swing-reversion-combo-spec.md · docs/archive/WORK-2026-11-16-dx-account-integration-spec.md) — 미지정이면 출력·run_id·codeHash 불변
 *         dx-* 는 <backtest-data>/dart/I002/ 월별 파일이 필요하다(결측 달 = 내부 오류 exit 1 · 건너뛰고 진행하지 않는다)
 *     ... --single ... [--sizing none|r1s]   # 위험 기준 사이징 실험(EQ 문서 §17 · 단독) — 요약 experiment.sizing·sizingStats · 미지정이면 출력 불변
 *     ... --single ... [--core-rule none|a1|b3|a1b3]   # 후보 DZ — 월간 보유 규칙 변형(--single 전용 · --virtual-*·--regime-mode≠default 와 함께 못 쓴다 ·
 *         스펙 docs/archive/WORK-2026-11-16-core-holding-rules-spec.md) — none = 현행 + 지표(experiment.core) · 미지정이면 출력·run_id·codeHash 불변
 *     ... --single ... [--core-etf 069500|102110|148020|105190]   # 후보 EK-2 — 월간 보유 = 바구니 + 지수 ETF(내림 잔여 · raw-etf/ 원천) · --core-mode v2·--virtual-swing pb-b1c 와만 함께
 *         (스펙 docs/WORK-2026-11-19-small-account-plan.md §9) — 요약 experiment.coreEtf·coreEtfStats · 미지정이면 출력·run_id·codeHash 불변
 *     ... --single ... [--core-reentry nondown|next]   # 후보 EK-3 — 계좌 단계 트립(코어 청산) 뒤 코어 재편입 1회(DZ ⓐ1 경로 재사용) · --core-mode v2 필수(--core-etf·--virtual-swing pb-b1c 와 함께 가능)
 *         nondown = 다음 거래일부터 첫 비-하락장 날(VA) · next = 다음 거래일 국면 무관(VB) · (스펙 같은 문서 §11) — 요약 experiment.coreReentry·coreReentryStats · 미지정이면 출력 불변
 *
 * 시뮬레이터는 `dn-account-sim.mjs::simulate` 1벌(`mode.ops`) — 이 파일은 원천·국면·스냅샷·L1 판정·설정·변형·parity·출력만 맡는다.
 * 원천: 단기 = raw/(loadPeriod) · 가격 봉 = 같은 raw 시계열 객체(코어·L1 도 — raw-ext 와 o/h/l/c/v 동치를 M-7 표본으로 단언) ·
 *       raw-ext/ = 기준가(종가 − 대비 · R10)·시총 스냅샷(R5-1)·L1 판정(R6).
 * ⛔ 매매 경로 수정 0 · KIS·LLM·KRX 호출 0 · state/ 읽기 전용(시딩 호출 0) · test-gate 미등록 · 산출 JSON·원천 커밋 금지(KRX 약관 §11②).
 * 면책: 분석 도구이며 투자 자문이 아니다. 과거 재현은 미래 성과를 보장하지 않는다. 모의투자 성과는 실거래를 보장하지 않는다.
 */

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync, writeSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { getHeapStatistics } from 'node:v8'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { computeDailyLossLimit } from '../../engine/daemon.mjs'
import { judgeL1, LEADER_L1_KEY, SNAPSHOT_DAYS, weekKey } from '../../engine/leaderL1.mjs'
import { DEFAULT_DAILY_LOSS_PCT, resolveDailyLossLimit } from '../../engine/risk.mjs'
import { DATA_ROOT } from '../../engine/paths.mjs'
import { DOWNTREND_ELIGIBLE_KEYS, loadSettings, loadStrategies } from '../../engine/state.mjs'
import { MASTER_PART2_LEN, masterZipPath, unzipFirstEntry } from '../kis-master.mjs'
import { selectMcapTop, TOP_N } from './coreSim.mjs'
import { masterSectorMap } from '../sectorCode.mjs'
import { SETTINGS as SEED_SETTINGS, STRATEGIES as SEED_STRATEGIES } from '../seed-strategies.mjs'
import { coverage, isIso, isoOf, lastPublishedDay, loadFromOf, sourceRange } from './bt-coverage.mjs'
import { BT_DIR, BT_ETF, BT_EXT, BT_MINUTE, BT_RAW } from './bt-paths.mjs' // BT_ETF — --coverage 표시 전용(EK-1 · 주식 판독 금지 · G-EK1)
import { preparePeriod, simulate } from './dn-account-sim.mjs'
import { mcapUniverse } from './dn-h5b.mjs'
import { BEAR_MODES, indexIndicators, loadPeriod, regimeFor } from './l-backtest-run.mjs'
import { PERIODS as PR_PERIODS } from './l-plan-replay.mjs'
import { applyVirtual } from './virtual-downtrend.mjs'
import { applySwing, coreVolScaleOf, dxOps, eaOps, pbOps, s2aOps, swingKey, SWING_KINDS } from './virtual-swing.mjs'
import { judgePanic, PANIC_KEY, WINDOW_DAYS as PANIC_WINDOW } from '../../engine/panicRebound.mjs'
import { ATR_K as GH_ATR_K, atr20At, buybackSignalsOf, GH_ETF_CODE, GH_KINDS, ghParams, kospiOkOf } from './gh-downtrend.mjs'
import { minuteSource } from './minute-bars.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = join(HERE, '..', '..')
const LOAD_FROM = '20220801' // R1-2 원천 시작(지표 251봉 · L1 316일 창)
const EVAL_FROM = '20240102' // Q13
const COST = 0.0025
// R13 — 사본 원천의 작성 시점 sha256. 다르면 stderr 경고 1줄 + driftWarning(분석은 진행).
// 2026-11-19 재기준 — 작성 시점(11-11 `1b849ec`) 이후 원천 변경을 대조했다: rollover 는 EI 분기 추가뿐(EI 포지션 전용 · 시뮬레이터는 EI 를 `pb-b1c` 흐름으로 따로 구현) ·
//   7-C 는 EF 국면 무관 재조정(시뮬레이터 = `--core-mode v2` 의 coreRegimeFree) + EI 의 coreOnly 날 L1·EI 입력 생략·EI 입력 추가(별도 흐름). 사본 3곳의 동작 변경 불요 →
//   F 단독 parity(2026-11-13 runs 12/12 동일 · company_pc 2026-11-19)로 확인 뒤 지문만 갱신. 다음에 원천이 바뀌면 다시 대조한다.
// 2026-12-09 재기준(EU ②) — 월간 보유 삭제: build-plan 7-C 블록은 운영 원천에서 지워졌다(축 폐지 · 시뮬레이터의 코어 사본은
//   `coreSim.mjs` 가 삭제 직전 원천을 동결해 갖는다 · 옛 정책 재현 전용). rollover 변경은 코어 갈래뿐(손절 예외 삭제 →
//   잔여 코어 무변경 통과 · F 예약)이고 단기·L1·EI 갈래는 그대로 → 시뮬레이터는 옛 코어 동작을 의도적으로 유지한다.
const DRIFT_ROLLOVER = 'cb97122d99175f4794a234fb06dc644578eed0e7ec0375ee8e543fa064e9c6e5' // scripts/rollover-lines.mjs `function rollover(` 본문
const DRIFT_PLAN_DAY = 'f88fce8a12c91a1e1ca9c39e8bbeb215f207344c9991d78ef925106cca50a353' // scripts/analysis/l-plan-replay.mjs planDay `const planned = await fillSatellites(` ~ `return { planned, reasons, cap }`(셋째 사본 · 분석 코드)
const OLD_SHIP_MAPPING = { uptrend_strategy_keys: ['turtle-20d-breakout', 'volatility-breakout-lw', 'golden-cross-align'], sideways_strategy_keys: ['rsi2-pullback', 'bollinger-lower-reversion'], correction_strategy_keys: ['rsi2-pullback'] }

const argv = process.argv.slice(2)
const flag = (k) => argv.includes(`--${k}`)
const opt = (k) => (argv.includes(`--${k}`) ? argv[argv.indexOf(`--${k}`) + 1] : null)
const fin = (v) => typeof v === 'number' && Number.isFinite(v)
const pc = (v) => (fin(v) ? `${(v * 100).toFixed(2)}%` : '-')
const sha = (s) => createHash('sha256').update(s).digest('hex')
const iso = (d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`
// DU — `--single`·`--coverage` 는 GUI 가 stdout 마지막 줄 마커로 판독한다. 날짜는 ISO 로 바꾼다(GUI `scrub` 이 8자리 숫자를 가린다).
const DU_MODE = flag('single') || flag('coverage')
const isoify = (t) => String(t).replace(/\b((?:19|20)\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])\b/g, '$1-$2-$3')
// 동기 쓰기 — 바로 뒤 process.exit 가 파이프 버퍼의 마커를 잘라 먹지 않게(GUI 는 마커가 없으면 실패로 읽는다)
const marker = (line) => writeSync(1, `\n${line}\n`)
const fail = (code, why, exit = 2) => {
  marker(`BT_FAILED ${code} ${isoify(why)}`)
  process.exit(exit)
}
const die = (msg) => {
  process.stderr.write(`⛔ ${msg}\n`)
  if (DU_MODE) marker(`BT_FAILED ERROR ${isoify(msg)}`)
  process.exit(1)
}
const readJ = (p) => {
  try {
    return JSON.parse(readFileSync(p, 'utf8'))
  } catch {
    return null
  }
}

/** 후보 EK-2 — 월간 보유 ETF 허용 목록(KOSPI200 1배 일반형 · 종목코드 리터럴 1벌 · ⛔ 이름 패턴 금지 · 스펙 §6). */
export const CORE_ETF_CODES = ['069500', '102110', '148020', '105190']
export const CORE_REENTRY_MODES = ['nondown', 'next'] // 후보 EK-3 — VA·VB(스펙 §11)
// 사이징 실험(EQ 문서 §17) — none = 현행 + 손절 거리 분포 · r1s = 단기만 위험 기준.
//   r1·r1l(L1 위험 기준)은 후보 ES 로 운영 산식(planLeaderCandidate)에 들어가 폐지 — 재현은 1975e88 체크아웃.
export const SIZING_MODES = ['none', 'r1s']
export const SIZING_CAP_PCT = 20 // 종목당 20%(AC MAX_POSITION_SIZE_PCT)를 넘는 예산을 만들지 않는다 — 분석 변형의 상한일 뿐 운영 경로 무관
/**
 * 위험 기준(손절 거리) 사이징 — 예산' = 예산 × D_ref / d (d = (기준가 − 손절가)/기준가 · %).
 * D_ref = 단기: 그 전략의 명목 |stop_loss_pct| · L1 은 집계만(배율 1 · 운영 산식이 이미 위험 기준 — 후보 ES). 배율 상한 = SIZING_CAP_PCT / position_size_pct.
 * d·D_ref·비중을 모르면 예산 그대로(지어내지 않는다 · 건수만 센다).
 */
export function sizingOps({ mode }, strategies) {
  const acc = { short: { d: [], m: [], capped: 0, invalid: 0 }, l1: { d: [], m: [], capped: 0, invalid: 0 } }
  const budget = (c, bucket) => {
    const b = c.budgetKRW
    const a = acc[bucket]
    const ref = c.entry?.splits?.[0]?.price
    const stop = c.stopLoss?.price
    if (!(ref > 0) || !(stop > 0) || !(stop < ref)) {
      a.invalid++
      return b
    }
    const d = ((ref - stop) / ref) * 100
    a.d.push(d)
    const key = bucket === 'l1' ? LEADER_L1_KEY : c.strategyKey
    const dRef = mode === 'none' || bucket === 'l1' ? null : Math.abs(strategies[key]?.stop_loss_pct)
    const psp = strategies[key]?.position_size_pct
    if (!(dRef > 0 && dRef < 50) || !(psp > 0)) {
      a.m.push(1)
      return b
    }
    let m = dRef / d
    if (m > SIZING_CAP_PCT / psp) {
      m = SIZING_CAP_PCT / psp
      a.capped++
    }
    a.m.push(m)
    return Math.floor(b * m)
  }
  const q = (xs, p) => (xs.length ? [...xs].sort((x, y) => x - y)[Math.min(xs.length - 1, Math.floor(p * xs.length))] : null)
  const stats = () => Object.fromEntries(Object.entries(acc).map(([k, a]) => [k, { n: a.d.length, invalid: a.invalid, capped: a.capped, dP10: q(a.d, 0.1), dP25: q(a.d, 0.25), dP50: q(a.d, 0.5), dP75: q(a.d, 0.75), dP90: q(a.d, 0.9), mMean: a.m.length ? a.m.reduce((x, y) => x + y, 0) / a.m.length : null, mP10: q(a.m, 0.1), mP90: q(a.m, 0.9) }]))
  return { budget, stats }
}
/**
 * 후보 EK-2 — raw-etf/ 전용 판독 1벌(EK-1 12칸 행 [코드,이름,시,고,저,종,거래량,…]). ⛔ 주식 판독(loadPeriod·loadExtDays)에 섞지 마라(G-EK1c).
 * 허용 코드 1종만 → 주식 시계열과 같은 모양 { market, at, bars }. 시가·종가가 유한 양수인 날만(손상·부재 = 그날 시세 없음 · 추측 0).
 * 연속 두 봉의 종가 변동 > 31% 는 1배 지수 ETF 에서 분할·병합뿐이라(보정 원천 없음) 던진다 — 조용히 손익으로 넣지 않는다.
 */
export function loadEtfSeries(code, loadFrom, loadTo = null, dir = BT_ETF) {
  if (!CORE_ETF_CODES.includes(code)) throw new Error(`허용 밖 ETF 코드 ${code} (허용 ${CORE_ETF_CODES.join('·')})`)
  const s = { market: 'KOSPI', at: new Map(), bars: [] }
  if (!existsSync(dir)) return s
  for (const f of readdirSync(dir).filter((x) => /^ETF-\d{8}\.json$/.test(x)).sort()) {
    const d = f.slice(4, 12)
    if (d < loadFrom || (loadTo && d > loadTo)) continue
    const rows = readJ(join(dir, f))
    const r = Array.isArray(rows) ? rows.find((x) => Array.isArray(x) && x[0] === code) : null
    if (!r || !(fin(r[2]) && r[2] > 0 && fin(r[5]) && r[5] > 0)) continue
    const prev = s.bars.at(-1)
    if (prev && Math.abs(r[5] / prev.close - 1) > 0.31) throw new Error(`ETF ${code} ${prev.date}→${d} 종가 ${prev.close}→${r[5]} — 분할·병합 의심(보정 원천 없음)`)
    s.at.set(d, s.bars.length)
    s.bars.push({ date: d, open: r[2], high: r[3], low: r[4], close: r[5], volume: r[6] })
  }
  return s
}

// ── 원천 ─────────────────────────────────────────────────────────────────────
/** raw-ext 날짜별 행(두 시장 다 있는 날만) — 행: [코드, 이름, 시, 고, 저, 종, 거래량, 거래대금, 시총, 상장주식수, 등락률%, 대비]. */
function loadExtDays(loadFrom, loadTo = null) {
  const dates = [...new Set(readdirSync(BT_EXT).filter((f) => f.startsWith('KOSPI-')).map((f) => f.slice(6, 14)))].filter((d) => d >= loadFrom && (!loadTo || d <= loadTo)).sort()
  const days = []
  for (const d of dates) {
    const k = readJ(join(BT_EXT, `KOSPI-${d}.json`))
    const q = readJ(join(BT_EXT, `KOSDAQ-${d}.json`))
    if (Array.isArray(k) && k.length && Array.isArray(q) && q.length) days.push({ date: d, KOSPI: k, KOSDAQ: q })
  }
  return days
}

/** R10 — 기준가(종가 − 대비 · 없으면 등락률 역산)가 전일 종가와 다른 행만 남긴다(키 `티커|날짜` · 값 = 기준가 · 미상 = null). */
function basisEventsOf(extDays, series) {
  const ev = new Map()
  for (const day of extDays) {
    for (const m of ['KOSPI', 'KOSDAQ']) {
      for (const [tk, , , , , c, , , , , fluc, cmp] of day[m]) {
        const s = series.get(tk)
        const i = s?.at.get(day.date)
        if (i === undefined || i < 1 || !fin(c) || c <= 0) continue
        let basis = null
        if (fin(cmp) && c - cmp > 0) basis = c - cmp
        else if (fin(fluc) && fluc > -100) basis = c / (1 + fluc / 100)
        if (basis === null || basis !== s.bars[i - 1].close) ev.set(`${tk}|${day.date}`, basis)
      }
    }
  }
  return ev
}

/** M-7 — 같은 날 raw ↔ raw-ext o/h/l/c/v 동치(결정론 표본 50행 · 두 원천 혼용의 전제 · 어긋나면 exit 1). */
function assertRawExtSame(extDays, byDay) {
  let bad = 0
  for (let k = 0; k < 50; k++) {
    const day = extDays[Math.floor(((k + 0.5) / 50) * extDays.length)]
    const m = k % 2 ? 'KOSDAQ' : 'KOSPI'
    const row = day[m][(k * 7919) % day[m].length]
    const raw = byDay.get(day.date)?.[m]?.find((r) => r[0] === row[0])
    if (!raw || [2, 3, 4, 5, 6].some((i) => raw[i] !== row[i])) bad++
  }
  if (bad) die(`M-7 raw ↔ raw-ext 동치 실패 ${bad}/50행 — 두 원천을 섞을 수 없다`)
  return { sampled: 50, mismatched: 0 }
}

/** 후보 EC — 날짜별 국면 두 벌 → { mode: {연도: {국면: 일수}}, base: {…}, downgraded: {연도: 일수} } (평가 구간 F~T · 수치만). */
export function regimeYearsOf(modeAt, baseAt, from, to) {
  const out = { mode: {}, base: {}, downgraded: {} }
  for (const [d, rm] of modeAt) {
    if (d < from || d > to) continue
    const y = d.slice(0, 4)
    const rb = baseAt.get(d) ?? null
    if (rm) (out.mode[y] ??= {})[rm] = (out.mode[y][rm] ?? 0) + 1
    if (rb) (out.base[y] ??= {})[rb] = (out.base[y][rb] ?? 0) + 1
    if (rb === 'DOWNTREND' && rm === 'CORRECTION') out.downgraded[y] = (out.downgraded[y] ?? 0) + 1
  }
  return out
}

/** R1-3 — 국면 1패스(`regimeFor(mode)` · 기본 'default' · dn3-s0 방식). days = 날짜 배열 · closeOf(m, d) = 지수 종가. mode = 후보 DV `--regime-mode`. */
function regimePass(days, closeOf, mode = 'default') {
  const at = new Map()
  const st = {}
  const cl = { KOSPI: [], KOSDAQ: [] }
  for (let di = 0; di < days.length; di++) {
    if (di >= 1) {
      const ind = {}
      for (const m of ['KOSPI', 'KOSDAQ']) ind[m] = indexIndicators(cl[m])
      if (Object.hasOwn(BEAR_MODES, mode)) ind.kospiCloses = cl.KOSPI // 후보 EC 만(t−1 까지 · 판정 직후 push 되므로 사본 불필요)
      const r = regimeFor(mode, ind, st)
      at.set(days[di], r.ok ? r.regime : null)
    }
    for (const m of ['KOSPI', 'KOSDAQ']) cl[m].push(closeOf(m, days[di]))
  }
  return at
}

/** R5-1·Q8 — 월 M 의 스냅샷 = 전월 마지막 거래일 F 장후 · 기준 = F 직전 거래일 KOSPI 행 → `selectMcapTop`(KRX 필드 문자열 어댑터). */
function coreSnapshots(tradingDays, extBy) {
  const out = new Map()
  const str = (v) => (fin(v) ? String(v) : '')
  for (let k = 2; k < tradingDays.length; k++) {
    const t = tradingDays[k]
    if (t.slice(0, 6) === tradingDays[k - 1].slice(0, 6)) continue
    const basDd = tradingDays[k - 2] // F = k−1 · 기준 = F 직전
    const rows = (extBy.get(basDd)?.KOSPI ?? []).map(([tk, name, , , , c, v, , mcap]) => ({ BAS_DD: basDd, ISU_CD: tk, ISU_NM: name, TDD_CLSPRC: str(c), ACC_TRDVOL: str(v), MKTCAP: str(mcap) }))
    out.set(t.slice(0, 6), { ...selectMcapTop(rows, basDd, TOP_N), basDd })
  }
  return out
}

/** KIS 마스터 → 업종 맵(leader-l1.mjs::loadSectorMap 과 같은 조합 · export 부품만). 없음·판독 실패 = null. */
function loadSectors() {
  try {
    const m = masterSectorMap(new TextDecoder('euc-kr').decode(unzipFirstEntry(readFileSync(masterZipPath()))), MASTER_PART2_LEN)
    return m.size > 0 ? m : null
  } catch {
    return null
  }
}

/** R6-1 — 판정일 F(다음 거래일이 다른 주) 마다 J(F 직전)로 끝나는 316일 → judgeL1. 설정 무관 · 1회 계산. */
function l1Judgments(tradingDays, extDays, from, to, sectors) {
  const extIdx = new Map(extDays.map((d, i) => [d.date, i]))
  const byF = new Map()
  const byE = new Map()
  for (let k = 1; k + 1 < tradingDays.length; k++) {
    const F = tradingDays[k]
    if (F < from || F > to) continue
    if (weekKey(iso(tradingDays[k + 1])) === weekKey(iso(F))) continue
    const j = extIdx.get(tradingDays[k - 1])
    const days = j === undefined || j + 1 < SNAPSHOT_DAYS ? [] : extDays.slice(j + 1 - SNAPSHOT_DAYS, j + 1)
    byF.set(F, judgeL1({ days, sectors }))
    byE.set(tradingDays[k + 1], F)
  }
  return { byF, byE }
}

// ── 설정 ─────────────────────────────────────────────────────────────────────
function parsePatch(text) {
  if (!text) return null
  let p
  try {
    p = JSON.parse(text)
  } catch (e) {
    die(`--settings-patch JSON 판독 실패 (${e.message})`)
  }
  if (!p || typeof p !== 'object' || Array.isArray(p)) die('--settings-patch 는 객체여야 한다')
  return p.settings || p.strategies ? { settings: p.settings ?? {}, strategies: p.strategies ?? {} } : { settings: p, strategies: {} }
}
/** R2-2 — 얕은 병합(전략 행은 키별 얕은 병합). 원본 무접촉. */
function applyPatch(base, patch) {
  if (!patch) return base
  const strategies = { ...base.strategies }
  for (const [k, row] of Object.entries(patch.strategies)) strategies[k] = { ...(strategies[k] ?? {}), ...row }
  return { ...base, settings: { ...base.settings, ...patch.settings }, strategies, virtual: true, patch }
}
function settingsSource() {
  if (flag('seed')) return { source: 'seed', settings: structuredClone(SEED_SETTINGS), strategies: structuredClone(SEED_STRATEGIES), virtual: false, patch: null }
  const settings = loadSettings()
  const strategies = loadStrategies()
  if (!settings || !strategies) die(`state/settings.json·strategies.json 판독 실패(null · STOCK_ROOT 확인) — 추측하지 않는다(R2-1). 출하 기본으로 시험하려면 --seed`)
  return { source: 'state', settings, strategies, virtual: false, patch: null }
}
function settingsInfo(S) {
  const s = S.settings
  const row = (k) => (S.strategies[k] ? { max_positions: S.strategies[k].max_positions, position_size_pct: S.strategies[k].position_size_pct, active: S.strategies[k].active } : null)
  const values = { core_pct: s.core_pct, satellite_pct: s.satellite_pct, core_max_positions: s.core_max_positions, downtrend_strategy_keys: s.downtrend_strategy_keys, L1: row(LEADER_L1_KEY), LW: row('volatility-breakout-lw') }
  for (const r of ['uptrend', 'sideways', 'correction']) for (const f of ['strategy_keys', 'max_positions', 'exposure_pct']) values[`${r}_${f}`] = s[`${r}_${f}`]
  return { source: S.source, virtual: !!S.virtual, patch: S.patch ?? null, sha256: sha(JSON.stringify({ settings: s, strategies: S.strategies })), values }
}
const usesL1 = (S) => S.strategies[LEADER_L1_KEY]?.active !== false && ['uptrend', 'sideways', 'correction'].some((r) => (S.settings[`${r}_strategy_keys`] ?? []).includes(LEADER_L1_KEY))

// ── 실행 ─────────────────────────────────────────────────────────────────────
const W = {} // 원천·판정 메모(변형 간 공유)
function base(loadFrom = LOAD_FROM, to = null) {
  return baseFor(loadFrom, to, 'default')
}
/** 후보 DV — 국면 모드를 받는 본체. 'default' 의 메모 키는 DV 이전 문자열 그대로(G-DU1) · 그 밖은 끝에 `|<mode>`. */
function baseFor(loadFrom, to, mode) {
  // to = null(인자 없는 실행·parity)이면 DU 이전과 같다 · DU `--single` 은 원천 끝 = to + 30일(R1-2 · preparePeriod 와 같은 규칙)
  const wk = to ? `${loadFrom}|${to}` : loadFrom
  const key = mode === 'default' ? wk : `${wk}|${mode}`
  if (W[key]) return W[key]
  const data = loadPeriod({ rawDir: BT_RAW, loadFrom, to })
  const extDays = loadExtDays(loadFrom, data.loadTo)
  const extBy = new Map(extDays.map((d) => [d.date, d]))
  const idxBy = { KOSPI: new Map(data.idx.KOSPI.map((x) => [x.date, x.close])), KOSDAQ: new Map(data.idx.KOSDAQ.map((x) => [x.date, x.close])) }
  const regimeAt = regimePass(data.tradingDays, (m, d) => idxBy[m].get(d), mode)
  const ordinal = new Map()
  let n = 0
  data.tradingDays.forEach((d, i) => {
    n = i && d.slice(0, 6) === data.tradingDays[i - 1].slice(0, 6) ? n + 1 : 1
    ordinal.set(d, n)
  })
  W[key] = {
    data, extDays, extBy, idxBy, regimeAt, ordinal, regimeMode: mode,
    m7: assertRawExtSame(extDays, data.byDay),
    basisEvents: basisEventsOf(extDays, data.series),
    snapshots: coreSnapshots(data.tradingDays, extBy),
    range: { raw: [data.tradingDays[0], data.tradingDays.at(-1)], rawExt: [extDays[0]?.date, extDays.at(-1)?.date] },
  }
  return W[key]
}
const picksMemo = new Map()
async function picksFor(S, loadFrom, from, to, regimeMode = 'default') {
  // 후보 DV — 'default' 의 키는 DV 이전 그대로 · 가상 해석기(S.resolveActive)는 가상 설정(downtrend_strategy_keys=[VKEY])과 1:1 이라 sha 가 가른다
  const key0 = `${sha(JSON.stringify([S.settings, S.strategies]))}|${loadFrom}|${from}|${to}`
  const key = regimeMode === 'default' ? key0 : `${key0}|${regimeMode}`
  const opts = { settings: S.settings, strategies: S.strategies }
  if (regimeMode !== 'default') opts.regimeMode = regimeMode
  if (S.resolveActive) opts.resolveActive = S.resolveActive
  if (!picksMemo.has(key)) picksMemo.set(key, await preparePeriod({ tag: `ds-${key.slice(0, 8)}`, loadFrom, from, to }, opts))
  return picksMemo.get(key)
}
let minute = null
/**
 * 후보 FT-E(백테스트) — 투매 신호(J → 티커 목록 · 트리거된 J 만). 판정은 운영과 같은 `judgePanic` 1벌(raw-ext 20일 창 · 부분 원천 = ok:false = 신호 없음).
 * J 범위 = 평가 시작 직전 거래일 ~ 끝(시뮬레이터가 `tradingDays[di − 1]` 로 찾는다). 통계는 요약 experiment.panic.stats 로 나간다.
 */
export function panicSignalsOf(extDays, from, to) {
  const signals = new Map()
  const stats = { judged: 0, notJudged: 0, triggered: 0 }
  const i0 = Math.max(PANIC_WINDOW - 1, extDays.findIndex((d) => d.date >= from) - 1)
  for (let j = i0; j >= 0 && j < extDays.length && extDays[j].date <= to; j++) {
    const r = judgePanic({ days: extDays.slice(j + 1 - PANIC_WINDOW, j + 1) })
    if (!r.ok) {
      stats.notJudged++
      continue
    }
    stats.judged++
    if (r.triggered) {
      stats.triggered++
      signals.set(r.signalDate, r.picks.map((x) => x.ticker))
    }
  }
  return { signals, stats }
}
const panicMemo = new Map() // 원천·구간이 같으면 보수/낙관이 신호를 공유한다
const ghMemo = new Map() // 후보 GH — 흐름·구간이 같으면 보수/낙관이 신호를 공유한다
const swingMemo = new Map() // 후보 DW·DY — 원천·구간·종류가 같으면 보수/낙관이 신호를 공유한다(행은 시뮬레이터가 사본으로 배정)
const envPct = opt('env-daily-loss') !== null ? Number(opt('env-daily-loss')) : Number(process.env.MAX_DAILY_LOSS_PCT ?? DEFAULT_DAILY_LOSS_PCT) // daemon.mjs:169 와 같은 판독

/** 한 변형 1회. f = { core, l1, dailyLoss, de, baseEquity } · null 이면 ops 없음(기본 DN-0a 경로). */
async function runOne(S, f, { day0Close, startEquity, loadFrom = LOAD_FROM, loadTo = null, from, to, judgments = null, useMinute = true, regimeMode = 'default' }) {
  const prep = await picksFor(S, loadFrom, from, to, regimeMode)
  const mode = { stale: true, rollover: true, day0Close, cost: COST }
  if (!f) return simulate({ ...prep, mode, settings: S.settings, strategies: S.strategies, startEquity })
  const B = baseFor(loadFrom, loadTo, regimeMode)
  // 후보 DV 한 모드 원칙 — 선발 국면(run)과 1패스 국면(코어·L1·일일 한도·시뮬레이터)이 같은 모드여야 한다(값 일치는 아래 불변식 8)
  if (prep.regimeMode !== B.regimeMode) die(`국면 모드 불일치 — 선발 ${prep.regimeMode} ≠ 1패스 ${B.regimeMode}`)
  // 선발 원천(loadPeriod · 끝 = to+30일)과 러너 원천(끝 = 전체)은 같은 시작·같은 값이다 — 시작일로 배선을 잰다
  if (prep.tradingDays[0] !== B.data.tradingDays[0] || prep.tradingDays.length > B.data.tradingDays.length) die('선발 원천과 러너 원천의 거래일 수열이 다르다 — 배선 사고')
  // R1-3 — 선발이 있는 날의 국면은 1패스 국면과 같아야 한다(불변식 8 · 시뮬레이터도 매일 잰다)
  for (const [t, pk] of prep.picksByDay) if (pk.regime !== B.regimeAt.get(t)) die(`불변식 8 위반 — ${t} 선발 국면 ${pk.regime} ≠ 1패스 ${B.regimeAt.get(t)}`)
  if (useMinute) {
    minute ??= existsSync(BT_MINUTE) ? minuteSource(BT_MINUTE) : null
    if (minute) mode.minute = minute
  }
  mode.ops = {
    ...f, series: B.data.series, regimeAt: B.regimeAt, ordinal: B.ordinal, snapshots: B.snapshots, basisEvents: B.basisEvents,
    l1Judgments: judgments?.byF ?? null, l1E: judgments?.byE ?? null,
    lossLimit: (t, regime) => computeDailyLossLimit({ regimeRaw: { regime, asOfDate: t }, today: t, settings: S.settings, strategies: S.strategies, envPct }).pct,
  }
  // 후보 EB V3 — 기능 플래그(true)를 지수 기반 함수로 바꿔 싣는다(J = t 직전 지수 거래일 · 미래 0)
  if (f.coreVolScale === true) mode.ops.coreVolScale = coreVolScaleOf(B.idxBy.KOSPI)
  // 후보 DV — 가상 하락장 전략(applyVirtual 사본)일 때만 주입. 없으면 시뮬레이터가 운영 함수·허용 목록을 쓴다.
  if (S.resolveActive) Object.assign(mode.ops, { resolveActive: S.resolveActive, downtrendEligible: S.downtrendEligible, exitOf: S.exitOf })
  // 사이징 실험 — 실행마다 새 집계(보수·낙관 섞지 않는다)
  if (f.sizing) {
    const sz = sizingOps(f.sizing, S.strategies)
    mode.ops.sizeBudget = sz.budget
    const r = await simulate({ ...prep, mode, settings: S.settings, strategies: S.strategies, startEquity })
    return { ...r, sizing: sz.stats() }
  }
  // 후보 DW·DY — 가상 스윙 흐름(applySwing 사본)일 때만 주입. DW 규칙 20(1단계 선발이 가상 키에 배정되면 안 된다)의
  //   실제 방어선은 시뮬레이터의 fail(9) 이다 — picksByDay 의 후보(pk.top)에는 strategyKey 가 없어 여기서는 잴 수 없다.
  if (S.virtualSwing) {
    const kind = S.virtualSwing
    const mk = `${kind}|${loadFrom}|${loadTo}|${from}|${to}`
    const args = { extDays: B.extDays, tradingDays: B.data.tradingDays, from, to }
    // 후보 EA — 하락장 × 고변동성 역추세(신호 = 시총 상위 100 의 5일 낙폭 최하위 · V1 = KOSPI 실현변동성 관문)
    // 후보 EG — 하락장 × 종목 상승 추세 눌림목(A 과매도 · B 20일선 지지 · C 장대양봉 뒤 눌림)
    if (!swingMemo.has(mk)) swingMemo.set(mk, kind === 's2a' ? s2aOps(args) : kind.startsWith('ea-') ? eaOps({ ...args, idxBy: B.idxBy, kind }) : kind.startsWith('pb-') ? pbOps({ ...args, kind }) : dxOps({ ...args, idxBy: B.idxBy, kind }))
    mode.ops.swing = swingMemo.get(mk)
  }
  // 후보 FT-E — --virtual-panic 일 때만 주입(없으면 시뮬레이터 무변화)
  if (S.virtualPanic) {
    const pk = `${loadFrom}|${loadTo}|${from}|${to}`
    if (!panicMemo.has(pk)) panicMemo.set(pk, panicSignalsOf(B.extDays, from, to))
    mode.ops.panic = { signals: panicMemo.get(pk).signals, sizePct: S.virtualPanic.sizePct }
  }
  // 후보 GH — --virtual-gh 일 때만 주입(없으면 시뮬레이터 무변화) · 신호는 보수/낙관이 공유
  if (S.virtualGh) {
    const G = ghParams(S.virtualGh)
    const gk = `${G.flow}|${loadFrom}|${loadTo}|${from}|${to}`
    if (!ghMemo.has(gk)) {
      ghMemo.set(gk, G.flow === 'bb'
        ? buybackSignalsOf({ extDays: B.extDays, tradingDays: B.data.tradingDays, from, to })
        : { kospiOk: kospiOkOf(B.data.tradingDays, (d) => B.idxBy.KOSPI.get(d)), etfSeries: loadEtfSeries(GH_ETF_CODE, loadFrom, loadTo) })
    }
    const M = ghMemo.get(gk)
    if (G.flow === 'etf' && !M.etfSeries.bars.some((b) => b.date >= from && b.date <= to)) die(`GH — ETF ${GH_ETF_CODE} 일봉이 ${from}~${to} 에 없다(raw-etf/)`)
    mode.ops.gh = { ...G, signals: M.signals ?? null, kospiOk: M.kospiOk ?? null, etfSeries: M.etfSeries ?? null, etfCode: GH_ETF_CODE, atrAt: atr20At, atrK: GH_ATR_K }
  }
  // 후보 GA — --tp-override 일 때만 주입(없으면 시뮬레이터 무변화)
  if (S.tpOverride) mode.ops.tpOverride = S.tpOverride
  // 후보 GL — --entry-filter 일 때만 주입(없으면 시뮬레이터 무변화)
  if (S.entryFilter) mode.ops.entryFilter = S.entryFilter
  // 후보 GM — --turtle-gap-skip 일 때만 주입(없으면 시뮬레이터 무변화)
  if (Number.isFinite(S.turtleGapSkip)) mode.ops.turtleGapSkip = S.turtleGapSkip
  return simulate({ ...prep, mode, settings: S.settings, strategies: S.strategies, startEquity })
}

function slim(r) {
  // §5 runs 항목 — tradeList 는 남긴다(로컬 산출물 · 커밋 금지)
  const { ambiguity, minuteStats, trades, ...rest } = r
  return { ...rest, trades, minuteStats: minuteStats && minute ? { ...minuteStats, source: minute.stats } : minuteStats }
}
function line(id, r) {
  const ex = typeof r.exposure === 'object' ? `노출 ${pc(r.exposure.all)}(코어 ${pc(r.exposure.core)} · L1 ${pc(r.exposure.l1)} · 단기 ${pc(r.exposure.short)})` : `노출 ${pc(r.exposure)}`
  const extra = r.dailyLoss ? ` · 일일손실 트립 ${r.dailyLoss.tripDays}일 · 재조정 ${r.core.rebalances.length} · L1 편입 ${r.l1.entries}` : ''
  console.log(`[${id}] 총 ${pc(r.total)} · 연 ${pc(r.cagr)} · MDD ${pc(r.mdd)} · ${ex} · 거래 ${r.trades.n}${extra} · KOSPI ${pc(r.bench.KOSPI)} KOSDAQ ${pc(r.bench.KOSDAQ)}`)
}

function drift() {
  const r = readFileSync(join(REPO, 'scripts', 'rollover-lines.mjs'), 'utf8')
  const a = r.indexOf('function rollover(pos, strategyMap) {')
  const roll = a < 0 ? null : sha(r.slice(a, r.indexOf('\n}\n', a) + 2))
  const q = readFileSync(join(HERE, 'l-plan-replay.mjs'), 'utf8')
  const y = q.indexOf('  const planned = await fillSatellites(inputs')
  const planDay = y < 0 ? null : sha(q.slice(y, q.indexOf('  return { planned, reasons, cap }', y)))
  const same = (v, c) => (v === c ? '같음' : '변경')
  const warn = roll !== DRIFT_ROLLOVER || planDay !== DRIFT_PLAN_DAY
  if (warn) process.stderr.write(`⚠️ [DS] 사본 원천이 작성 시점과 다르다(rollover ${same(roll, DRIFT_ROLLOVER)} · planDay ${same(planDay, DRIFT_PLAN_DAY)}) — dn-account-sim.mjs 사본 3곳을 원천과 대조하라\n`)
  return { driftWarning: warn, drift: { rollover: roll, planDay } }
}

// ── parity (§6) ──────────────────────────────────────────────────────────────
const SEED = { source: 'seed', settings: SEED_SETTINGS, strategies: SEED_STRATEGIES, virtual: false, patch: null }

/** P0 — 확장 전(`--p0-ref` · 기본 HEAD) ↔ 지금 dn-account-sim CLI `--only p2023` 의 runs 바이트 동일(generatedAt 제외). */
function parityP0() {
  const outFile = join(BT_DIR, 'dn-account-p2023.json')
  const run = (file) => {
    execFileSync(process.execPath, ['--max-old-space-size=8192', file, '--only', 'p2023'], { cwd: REPO, stdio: ['ignore', 'ignore', 'inherit'] })
    const j = readJ(outFile)
    delete j.generatedAt
    return JSON.stringify(j)
  }
  let before
  const baseFile = opt('p0-base')
  if (baseFile) {
    const j = readJ(baseFile)
    if (!j) die(`--p0-base 판독 실패: ${baseFile}`)
    delete j.generatedAt
    before = JSON.stringify(j)
  } else {
    // 확장 전 = <ref>(기본 HEAD)의 dn-account-sim.mjs. 스크립트 폴더를 더럽히지 않게 OS 임시 폴더에 두고,
    //   상대 import 를 이 폴더 기준 절대 file URL 로 바꾼다(같은 모듈 인스턴스 · 산출 경로 동일). finally + exit 훅으로 지운다.
    const ref = opt('p0-ref') ?? 'HEAD'
    const dir = mkdtempSync(join(tmpdir(), 'ds-p0-'))
    const cleanup = () => rmSync(dir, { recursive: true, force: true })
    process.once('exit', cleanup)
    const src = execFileSync('git', ['show', `${ref}:scripts/analysis/dn-account-sim.mjs`], { cwd: REPO, encoding: 'utf8' })
      .replace(/from '(\.\.?\/[^']+)'/g, (_, s) => `from '${pathToFileURL(resolve(HERE, s)).href}'`)
    const tmp = join(dir, 'dn-account-sim.mjs')
    writeFileSync(tmp, src)
    try {
      before = run(tmp)
    } finally {
      cleanup()
    }
  }
  const after = run(join(HERE, 'dn-account-sim.mjs'))
  return { pass: before === after, block: true, bytes: after.length }
}

/** P1 — 러너 단기 단독(ops 없음 · 시드 · p2023 · 1억) ↔ 같은 입력의 simulate 직접 호출. */
async function parityP1() {
  const P = PR_PERIODS.find((x) => x.tag === 'p2023')
  const out = {}
  for (const day0Close of [false, true]) {
    const a = await runOne(SEED, null, { day0Close, startEquity: 100_000_000, loadFrom: P.loadFrom, from: P.from, to: P.to })
    const b = await simulate({ ...(await preparePeriod(P)), mode: { stale: true, rollover: true, day0Close, cost: COST } })
    out[day0Close ? '낙관' : '보수'] = { runner: { total: a.total, trades: a.trades.n }, direct: { total: b.total, trades: b.trades.n }, pass: a.total === b.total && a.trades.n === b.trades.n }
  }
  return { pass: Object.values(out).every((x) => x.pass), block: true, ...out }
}

/** P1b — 2025 연구(§3.1) 재현 · 옛 출하 매핑 · 2025-01-02~2026-11-02 · 1,000만 · 참고. */
async function parityP1b() {
  const S = applyPatch(SEED, { settings: OLD_SHIP_MAPPING, strategies: {} })
  const ref = { 보수: { total: -0.252, trades: 327 }, 낙관: { total: -0.022, trades: 325 } }
  const out = {}
  for (const day0Close of [false, true]) {
    const r = await runOne(S, null, { day0Close, startEquity: 10_000_000, loadFrom: '20231101', from: '20250102', to: '20261102' })
    const k = day0Close ? '낙관' : '보수'
    out[k] = { total: r.total, trades: r.trades.n, ref: ref[k], pass: Math.abs(r.total - ref[k].total) <= 0.005 && Math.abs(r.trades.n / ref[k].trades - 1) <= 0.02 }
  }
  return { pass: out.보수.pass && out.낙관.pass, block: false, note: '실행기가 리포에 없다(P21) — 불일치는 원인 기록 대상', ...out }
}

/** P2 — 러너 코어 단독(core 100 · satellite 0 · 일일 손실 끔 · V-D 시가평가 · 1억) ↔ dn3-s0 --full F2(0.25%) · 2023-11-01~2026-11-02. */
async function parityP2() {
  const loadFrom = '20221101'
  const from = '20231101'
  const to = '20261102'
  const S = applyPatch(SEED, { settings: { core_pct: 100, satellite_pct: 0 }, strategies: {} })
  const r = await runOne(S, { core: true, l1: false, dailyLoss: null, de: false, baseEquity: 'mtm' }, { day0Close: false, startEquity: 100_000_000, loadFrom, from, to, useMinute: false })
  const B = base(loadFrom)
  // F2 재조정일 규칙(dn3-s0.mjs:95 — 1~5거래일 첫 비-DOWNTREND) · 국면은 dn3-s0 처럼 raw-ext 거래일 수열로 1패스
  const extDates = B.extDays.map((d) => d.date).filter((d) => B.idxBy.KOSPI.has(d) && B.idxBy.KOSDAQ.has(d))
  const regExt = regimePass(extDates, (m, d) => B.idxBy[m].get(d))
  const f2Days = []
  const f2Snap = new Map()
  let month = null
  let ord = 0
  let done = false
  for (let i = 1; i < extDates.length; i++) {
    const t = extDates[i]
    if (t < from || t > to) continue
    if (t.slice(0, 6) !== month) {
      month = t.slice(0, 6)
      ord = 0
      done = false
      f2Snap.set(month, new Set(mcapUniverse(new Map([[extDates[i - 1], B.extBy.get(extDates[i - 1])]]), null, extDates[i - 1], ['KOSPI'], 30)))
    }
    ord++
    if (!done && ord <= 5 && regExt.get(t) && regExt.get(t) !== 'DOWNTREND') {
      f2Days.push(t)
      done = true
    }
  }
  const mine = r.core.rebalances.map((x) => x.day)
  const overlap = mine.map((d) => {
    const m = d.slice(0, 6)
    const snap = B.snapshots.get(m)
    const a = new Set(snap?.ok ? snap.scored.map((x) => x.ticker) : [])
    return [...(f2Snap.get(m) ?? [])].filter((tk) => a.has(tk)).length
  })
  const avgOverlap = overlap.reduce((a, b) => a + b, 0) / Math.max(1, overlap.length)
  const ref = readJ(join(BT_DIR, 'dn3-s0-full.json'))
  const f2 = ref?.runs?.['p2023|F2|0.25'] ?? null
  const dTotal = f2 ? r.total - f2.total : null
  const daysSame = mine.length === f2Days.length && mine.every((d, i) => d === f2Days[i])
  const regimeDiff = extDates.filter((d) => d >= from && d <= to && regExt.get(d) !== B.regimeAt.get(d)).length
  return {
    pass: daysSame && f2 !== null && Math.abs(dTotal) <= 0.1,
    block: true,
    rebalanceDays: { pass: daysSame, mine: mine.length, f2: f2Days.length, onlyMine: mine.filter((d) => !f2Days.includes(d)), onlyF2: f2Days.filter((d) => !mine.includes(d)) },
    targetOverlap: { avg: avgOverlap, min: Math.min(...overlap), pass: avgOverlap >= 28 },
    total: { mine: r.total, f2: f2?.total ?? null, delta: dTotal, pass: f2 !== null && Math.abs(dTotal) <= 0.1, within3pp: f2 !== null && Math.abs(dTotal) <= 0.03, refGeneratedAt: ref?.generatedAt ?? null },
    regimeDaysDiffRawVsExt: regimeDiff,
    mine: { mdd: r.mdd, exposureCore: r.exposure.core, corpActions: r.corpActions, skippedCashCore: r.skippedCash.core, noRebalanceMonths: r.core.noRebalanceMonths, gapBlocked: r.core.rebalances.reduce((a, x) => a + x.gapBlocked, 0), belowOneShare: r.core.rebalances.reduce((a, x) => a + x.belowOneShare, 0) },
    f2: f2 ? { mdd: f2.mdd, exposure: f2.exposure, noBuyMonths: f2.noBuyMonths, months: f2.months } : null,
  }
}

/** P3 — 러너 L1 단독 · 🖧 mini_pc(업종 마스터). */
async function parityP3(sectors) {
  const L1 = [LEADER_L1_KEY]
  const S = applyPatch(SEED, {
    settings: { uptrend_strategy_keys: L1, sideways_strategy_keys: L1, correction_strategy_keys: L1, uptrend_max_positions: 5, sideways_max_positions: 5, correction_max_positions: 5, core_pct: 0, satellite_pct: 100 },
    strategies: { [LEADER_L1_KEY]: { max_positions: 5, position_size_pct: 15, active: true } },
  })
  const B = base()
  const to = [B.range.raw[1], B.range.rawExt[1]].sort()[0]
  const J = l1Judgments(B.data.tradingDays, B.extDays, EVAL_FROM, to, sectors)
  const r = await runOne(S, { core: false, l1: true, dailyLoss: null, de: false, baseEquity: 'cost' }, { day0Close: false, startEquity: 100_000_000, from: EVAL_FROM, to, judgments: J })
  const td = B.data.tradingDays
  const badEntry = r.l1.entryLog.filter(({ day, ticker }) => {
    const j = J.byF.get(J.byE.get(day))
    return !(j?.ok && j.leadOn === true && j.top.some((x) => x.ticker === ticker))
  })
  const badRot = r.l1.rotationLog.filter(({ day, ticker, px }) => {
    const F = td[td.indexOf(day) - 1]
    const s = B.data.series.get(ticker)
    return !(J.byF.has(F) && px === s.bars[s.at.get(day)].open)
  })
  const ref = readJ(join(BT_DIR, 'dn6-leader-pead.json'))
  const refKey = ref ? Object.keys(ref.runs ?? {}).find((k) => k.startsWith('p2023|') && k.includes('L1') && k.endsWith('|0.25')) : null
  return {
    pass: badEntry.length === 0 && badRot.length === 0,
    block: true,
    entries: { n: r.l1.entries, bad: badEntry.length },
    rotations: { n: r.l1.rotationLog.length, bad: badRot.length },
    mine: { total: r.total, trades: r.trades.n, mdd: r.mdd },
    reference: refKey ? { key: refKey, total: ref.runs[refKey].total, trades: ref.runs[refKey].trades?.n ?? null, note: '일정 효과(J = F−1 · Q10 ⓐ) 포함 · 참고' } : '참고 대조 파일 없음(dn6-leader-pead.json)',
  }
}

// ── DU: GUI 단일 실행·결측 판정 (후보 DU R1·R3·R4) ───────────────────────────
const MAP_CELLS = { uptrend_strategy_keys: 'UPTREND', sideways_strategy_keys: 'SIDEWAYS', correction_strategy_keys: 'CORRECTION', downtrend_strategy_keys: 'DOWNTREND' }
const CORE_KEY = 'core-monthly-factor'

/** 후보 EJ — 시작 자금(원). GUI `backtest.ts::isEquityKRW` 와 같은 범위(10만~100억 · 만원 단위) — ⛔ clamp 금지(거부만). */
export const isStartEquity = (v) => Number.isInteger(v) && v % 10_000 === 0 && v >= 100_000 && v <= 10_000_000_000
/** 후보 EJ — 자금 배분 키(월간 보유 비중) · 둘이 함께 · 0~100 정수 · 합 100. 종목당 상한 등 나머지는 GUI `validateCapital` 이 먼저 거른다. */
const CAPITAL_KEYS = ['core_pct', 'satellite_pct']
/**
 * R3-3 — 탭 패치 사전 검사. 통과 = null · 위반 = `<칸>:<키>` 사유 문자열.
 * ⛔ 경고 후 탈락으로 바꾸지 마라 — 데몬 `resolveActiveStrategies` 는 조용히 빼지만, 여기서 빼면 결과표에 사용자가 고르지 않은 조합이 적힌다.
 */
export function checkPatch(patch, strategies) {
  if (!patch) return null
  const chosen = new Set()
  const ps = patch.settings ?? {}
  if (CAPITAL_KEYS.some((k) => Object.hasOwn(ps, k))) {
    const pct = (v) => Number.isInteger(v) && v >= 0 && v <= 100
    // 짝 없이 오면 빠진 쪽이 undefined 라 pct() 에서 거부된다(둘이 함께)
    if (!pct(ps.core_pct) || !pct(ps.satellite_pct) || ps.core_pct + ps.satellite_pct !== 100) return `core_pct·satellite_pct: 0~100 정수 · 합 100 (받은 값 ${ps.core_pct}·${ps.satellite_pct})`
  }
  for (const [cell, keys] of Object.entries(ps)) {
    if (CAPITAL_KEYS.includes(cell)) continue
    const regime = MAP_CELLS[cell]
    if (!regime) return `${cell}:알 수 없는 칸`
    if (!Array.isArray(keys) || keys.some((k) => typeof k !== 'string')) return `${cell}:배열 아님`
    if (new Set(keys).size !== keys.length) return `${cell}:중복`
    for (const k of keys) {
      const row = strategies?.[k]
      const ar = Array.isArray(row?.allowed_regimes) ? row.allowed_regimes : null
      if (!row || !ar) return `${cell}:${k} 전략 없음`
      if (regime === 'DOWNTREND') {
        // R3-1 — 하락장 칸 = 허용 목록 ∩ allowed_regimes 정확히 ['DOWNTREND'](⛔ 넓히지 않는다 · CN)
        if (!DOWNTREND_ELIGIBLE_KEYS.includes(k) || ar.length !== 1 || ar[0] !== 'DOWNTREND') return `${cell}:${k} 하락장 불가`
      } else if (k === CORE_KEY || DOWNTREND_ELIGIBLE_KEYS.includes(k) || !ar.includes(regime)) return `${cell}:${k} 국면 불가`
      chosen.add(k)
    }
  }
  for (const [k, row] of Object.entries(patch.strategies ?? {})) {
    const keys = row && typeof row === 'object' ? Object.keys(row) : []
    if (!chosen.has(k) || keys.length !== 1 || row.active !== true) return `strategies:${k} 허용 안 됨(선택 키의 active:true 만)`
  }
  return null
}

const num = (v) => (fin(v) ? v : null)
/** 수치 잎만 복사(문자열·배열 0) — 키가 국면·연도·청산 사유·전략 키뿐인 객체 전용. depth 2. */
const nums = (o, depth = 1) => {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null
  const out = {}
  for (const [k, v] of Object.entries(o)) {
    if (fin(v)) out[k] = v
    else if (depth > 0 && v && typeof v === 'object' && !Array.isArray(v)) out[k] = nums(v, depth - 1)
  }
  return out
}
const stat = (x) => (x && typeof x === 'object' ? { n: num(x.n), mean: num(x.mean), win: num(x.win), t: num(x.t) } : null)
const sumOf = (arr, k) => (Array.isArray(arr) ? arr.reduce((a, x) => a + (fin(x?.[k]) ? x[k] : 0), 0) : 0)

/** 후보 EV — 위험 지표 화이트리스트(키 명시 · 숫자는 num · 날짜는 8자리→ISO 또는 ISO 통과값만 · 그 밖 null). */
const EV_DAY = (d) => (typeof d === 'string' && /^\d{8}$/.test(d) ? isoOf(d) : typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null)
export function riskSummary(x) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null
  return { vol: num(x.vol), sharpe: num(x.sharpe), sortino: num(x.sortino), mddPeakDay: EV_DAY(x.mddPeakDay), mddTroughDay: EV_DAY(x.mddTroughDay), mddDays: num(x.mddDays), recoveryDays: num(x.recoveryDays), longestUnderwaterDays: num(x.longestUnderwaterDays) }
}
/** 후보 EV — 월별 수익률 화이트리스트(키 'YYYY-MM' 만 · 값 유한수만). */
export function monthsOf(o) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null
  return Object.fromEntries(Object.entries(o).filter(([k, v]) => /^\d{4}-(0[1-9]|1[0-2])$/.test(k) && fin(v)))
}

/**
 * R4-3 — 요약 화이트리스트(이 함수 1곳 · 명시적으로 고른 필드만 나간다).
 * ⛔ 거래 배열·티커·종목명·재조정 종목 목록·L1 상위 목록·원천 행 파생 값을 더하지 마라(KRX 약관 §11② — Supabase 도 제3자 서버다 · 집계 수치만).
 * ⛔ 결과 객체를 spread 하지 마라 — 시뮬레이터가 다음에 더하는 배열이 조용히 새어 나간다.
 */
export function summaryOf({ runId, generatedAt, codeHash, drift: dr, period, dataRange, startEquity, envDailyLossPct, settings, l1Judge, runs, runtime = null, experiment = null }) {
  const one = (r) => ({
    days: num(r.days),
    total: num(r.total),
    cagr: num(r.cagr),
    mdd: num(r.mdd),
    exposure: fin(r.exposure) ? r.exposure : nums(r.exposure, 0),
    bench: nums(r.bench, 0),
    trades: stat(r.trades),
    byYear: nums(r.byYear, 0),
    byMonth: monthsOf(r.byMonth),
    risk: riskSummary(r.risk),
    byRegime: nums(r.byRegime, 1),
    byBucket: Object.fromEntries(['core', 'l1', 'short'].map((b) => [b, r.byBucket?.[b] ? { pnlKRW: num(r.byBucket[b].pnlKRW), contributionPct: num(r.byBucket[b].contributionPct), trades: stat(r.byBucket[b].trades) } : null])),
    byStrategy: Object.fromEntries(Object.entries(r.byStrategy ?? {}).map(([k, v]) => [k, stat(v)])),
    byExit: nums(r.byExit, 0),
    dailyLoss: r.dailyLoss ? { tripDays: num(r.dailyLoss.tripDays), trips: (r.dailyLoss.trips ?? []).map((t) => ({ day: typeof t.day === 'string' && /^\d{8}$/.test(t.day) ? isoOf(t.day) : null, stage: typeof t.stage === 'string' ? t.stage : null, metric: num(t.metric), limit: num(t.limit) })) } : null,
    de: nums(r.de, 0),
    core: r.core ? { rebalanceCount: Array.isArray(r.core.rebalances) ? r.core.rebalances.length : null, noRebalanceMonths: num(r.core.noRebalanceMonths), snapshotFailed: num(r.core.snapshotFailed), gapBlocked: sumOf(r.core.rebalances, 'gapBlocked'), belowOneShare: sumOf(r.core.rebalances, 'belowOneShare'), cashSkipped: sumOf(r.core.rebalances, 'cashSkipped') } : null,
    l1: { judgments: num(l1Judge?.judgments), judgeFailed: num(l1Judge?.judgeFailed), leadOnWeeks: num(l1Judge?.leadOnWeeks), entries: num(r.l1?.entries), rotations: num(r.l1?.rotations), stops: num(r.l1?.stops) },
    skippedCash: nums(r.skippedCash, 0),
    jumpExits: num(r.jumpExits),
    corpActions: num(r.corpActions),
  })
  const v = settings.values ?? {}
  const out = {
    schema: 1,
    run_id: runId,
    generatedAt,
    codeHash,
    drift: { rollover: dr.drift.rollover, planDay: dr.drift.planDay },
    driftWarning: !!dr.driftWarning,
    period,
    dataRange,
    startEquity,
    envDailyLossPct,
    settings: {
      source: settings.source,
      virtual: !!settings.virtual,
      // 후보 FT-E — 투매는 매핑이 아니라 --virtual-panic 흐름으로 돈다 → 표시용 매핑(결과 목록 · Supabase 행)에만 하락장 칸 끝에 붙인다(매핑 순서 [EI, 투매] 와 같다)
      mapping: Object.fromEntries(Object.keys(MAP_CELLS).map((c) => [c, [...(Array.isArray(v[c]) ? v[c] : []), ...(c === 'downtrend_strategy_keys' && experiment?.virtualPanic === true ? [PANIC_KEY] : [])]])),
      sha256: settings.sha256,
      values: v,
    },
    runs: { 보수: one(runs.보수), 낙관: one(runs.낙관) },
    // DU §11 M-6 — 필요량 기준을 실측으로 맞춰 가는 재료(실행기·실제 힙 상한·최대 RSS · 수치만)
    runtime: runtime ? { runner: runtime.runner === 'electron' ? 'electron' : 'node', limitMB: num(runtime.limitMB), peakRssMB: num(runtime.peakRssMB) } : null,
    disclaimer: '분석 도구이며 투자 자문이 아니다. 과거 재현은 미래 성과를 보장하지 않는다. 모의투자 성과는 실거래를 보장하지 않는다.',
  }
  // 후보 DV 규칙 19 — 옵션 실행만(기본 실행은 키 자체가 없다 · G-DV1 ⓔ). 수치·국면·전략 키 문자열만(티커 0).
  //   byRegimeStrategy = { 보수|낙관: { <진입 국면>: { <전략 키>: stat } } } — 호출부가 거래 목록에서 미리 집계해 넘긴다.
  if (experiment) {
    const brs = (o) => Object.fromEntries(Object.entries(o ?? {}).map(([rg, m]) => [rg, Object.fromEntries(Object.entries(m ?? {}).map(([k, x]) => [k, stat(x)]))]))
    out.experiment = {
      regimeMode: typeof experiment.regimeMode === 'string' ? experiment.regimeMode : null,
      virtualDowntrend: experiment.virtualDowntrend === 'd1' || experiment.virtualDowntrend === 'd2' ? experiment.virtualDowntrend : null,
      vkey: typeof experiment.vkey === 'string' ? experiment.vkey : null,
      driftWarning: !!experiment.driftWarning,
      byRegimeStrategy: { 보수: brs(experiment.byRegimeStrategy?.보수), 낙관: brs(experiment.byRegimeStrategy?.낙관) },
    }
    // 후보 DW 규칙 21 · DY 규칙 16 — --virtual-swing 실행만(키가 없으면 DV 출력 그대로). 집계 수치만(규칙 18).
    //   키 = 흐름 tag(s2a = DW 출력 그대로 · dx = 보수/낙관 + stats 1회 · 진행 중 달은 개수만 — 문자열 0).
    if (experiment.virtualSwing !== undefined) {
      const vs = SWING_KINDS.includes(experiment.virtualSwing) ? experiment.virtualSwing : null
      const tag = vs?.startsWith('ea-') ? 'ea' : vs?.startsWith('pb-') ? 'pb' : vs !== null && vs !== 's2a' ? 'dx' : 's2a'
      const st = experiment.dx?.stats
      const ea = experiment.ea?.stats
      const pb = experiment.pb?.stats
      Object.assign(out.experiment, {
        virtualSwing: vs,
        skey: typeof experiment.skey === 'string' ? experiment.skey : null,
        [tag]: {
          보수: nums(experiment[tag]?.보수, 0),
          낙관: nums(experiment[tag]?.낙관, 0),
          ...(tag === 'dx' ? { stats: st ? { ...nums(st, 0), partialMonths: Array.isArray(st.partialMonths) ? st.partialMonths.length : null } : null } : {}),
          ...(tag === 'ea' ? { stats: ea ? nums(ea, 0) : null } : {}), // EA 신호 관문 통계(일수만 · 문자열 0)
          ...(tag === 'pb' ? { stats: pb ? nums(pb, 0) : null } : {}), // EG 신호 통계(일수·행 수만 · 문자열 0)
        },
      })
    }
    // 후보 FT-E — --virtual-panic 실행만(키가 없으면 위 출력 그대로). 집계 수치만(티커·날짜 0).
    if (experiment.virtualPanic === true) {
      Object.assign(out.experiment, { virtualPanic: true, panic: { 보수: nums(experiment.panic?.보수, 0), 낙관: nums(experiment.panic?.낙관, 0), stats: nums(experiment.panic?.stats, 0) } })
    }
    // 후보 GA — --tp-override 실행만(키가 없으면 위 출력 그대로). 전략 키·수치만.
    if (experiment.tpOverride !== undefined) {
      const k = experiment.tpOverride?.key
      Object.assign(out.experiment, { tpOverride: { key: [LEADER_L1_KEY, PANIC_KEY, swingKey('pb-b1c')].includes(k) ? k : null, pct: num(experiment.tpOverride?.pct) } })
    }
    // 후보 GL — --entry-filter 실행만(키가 없으면 위 출력 그대로). 종류·수치만.
    if (experiment.entryFilter !== undefined) {
      const ef = experiment.entryFilter
      Object.assign(out.experiment, { entryFilter: { kind: ['f1', 'f2', 'f3'].includes(ef?.kind) ? ef.kind : null, vwapPct: num(ef?.vwapPct), hod: ef?.hod === true } })
    }
    // 후보 GM — --turtle-gap-skip 실행만(키가 없으면 위 출력 그대로). 수치만.
    if (experiment.turtleGapSkip !== undefined) Object.assign(out.experiment, { turtleGapSkip: num(experiment.turtleGapSkip) })
    // 후보 DZ — --core-rule 실행만(키가 없으면 위 출력 그대로). 집계 수치·거래일 수 배열만(티커·날짜 0).
    const ints = (a) => (Array.isArray(a) ? a.filter(Number.isInteger) : [])
    const cm = (x) => (x && typeof x === 'object' ? { avgExposurePct: num(x.avgExposurePct), reentryGaps: ints(x.reentryGaps), reentryOpenDays: Number.isInteger(x.reentryOpenDays) ? x.reentryOpenDays : null, coreLiquidatingTrips: num(x.coreLiquidatingTrips), belowOneShare: num(x.belowOneShare) } : null)
    if (experiment.coreRule !== undefined) {
      Object.assign(out.experiment, {
        coreRule: ['none', 'a1', 'b3', 'a1b3'].includes(experiment.coreRule) ? experiment.coreRule : null,
        core: { 보수: cm(experiment.core?.보수), 낙관: cm(experiment.core?.낙관) },
      })
    }
    // 후보 EB — --core-mode 실행만. 코어 지표는 DZ 형식 그대로 · volScale = V3 재조정일 s 분포(수치만)
    if (experiment.coreMode !== undefined) {
      Object.assign(out.experiment, {
        coreMode: ['v1', 'v2', 'v3'].includes(experiment.coreMode) ? experiment.coreMode : null,
        core: { 보수: cm(experiment.core?.보수), 낙관: cm(experiment.core?.낙관) },
        volScale: nums(experiment.volScale, 0),
      })
    }
    // 후보 EC — --regime-mode bear-* 실행만. 연도·국면 키와 일수만(티커·날짜 0)
    if (experiment.ec !== undefined) out.experiment.ec = nums(experiment.ec, 2)
    // 후보 EK-2 — --core-etf 실행만. 허용 코드(공개 상품 코드 · 원천 행 아님)와 코어 내역 수치만
    if (experiment.coreEtf !== undefined) {
      const ce = (x) => (x && typeof x === 'object' ? { basketExposure: num(x.basketExposure), etfExposure: num(x.etfExposure), qtyLast: num(x.qtyLast), qtyMax: num(x.qtyMax), rebalances: num(x.rebalances), residualAvgKRW: num(x.residualAvgKRW), unusedAvgKRW: num(x.unusedAvgKRW), missingDays: num(x.missingDays), cashSkipped: num(x.cashSkipped) } : null)
      Object.assign(out.experiment, { coreEtf: CORE_ETF_CODES.includes(experiment.coreEtf) ? experiment.coreEtf : null, coreEtfStats: { 보수: ce(experiment.coreEtfStats?.보수), 낙관: ce(experiment.coreEtfStats?.낙관) } })
    }
    // 후보 EK-3 — --core-reentry 실행만. 횟수 + 트립일 → 재편입일(ISO · 계좌 단계 트립 날짜는 dailyLoss.trips 에도 이미 나간다) + 거래일 수
    if (experiment.coreReentry !== undefined) {
      const d8 = (d) => (typeof d === 'string' && /^\d{8}$/.test(d) ? isoOf(d) : null)
      const cr = (x) => (x && typeof x === 'object' ? { count: num(x.count), events: (Array.isArray(x.events) ? x.events : []).map((e) => ({ tripDay: d8(e?.tripDay), reentryDay: d8(e?.day), gapDays: Number.isInteger(e?.gap) ? e.gap : null })) } : null)
      Object.assign(out.experiment, { coreReentry: CORE_REENTRY_MODES.includes(experiment.coreReentry) ? experiment.coreReentry : null, coreReentryStats: { 보수: cr(experiment.coreReentryStats?.보수), 낙관: cr(experiment.coreReentryStats?.낙관) } })
    }
    // 사이징 실험 — 집계 수치만(티커·날짜 0)
    if (experiment.sizing !== undefined) {
      const sb = (z) => Object.fromEntries(['short', 'l1'].map((k) => [k, nums(z?.[k], 4)]))
      Object.assign(out.experiment, { sizing: SIZING_MODES.includes(experiment.sizing) ? experiment.sizing : null, sizingStats: { 보수: sb(experiment.sizingStats?.보수), 낙관: sb(experiment.sizingStats?.낙관) } })
    }
  }
  return out
}

/** R4-1 — 요약 원본 폴더 = <데이터 루트>/backtest-results/(⛔ state/·BT_DIR 아래 금지 — 운영 상태·KRX 원천과 섞지 않는다). */
export function summaryDir(dataRoot = DATA_ROOT) {
  const dir = join(dataRoot, 'backtest-results')
  const inside = (a, b) => {
    const r = resolve(a)
    const p = resolve(b)
    return r === p || r.startsWith(p.endsWith('/') || p.endsWith('\\') ? p : `${p}${process.platform === 'win32' ? '\\' : '/'}`)
  }
  if (inside(dir, join(dataRoot, 'state')) || inside(dir, BT_DIR)) throw new Error(`요약 폴더가 state/·백테스트 원천 아래다: ${dir}`)
  return dir
}

const ALL_FEATURES = { core: true, l1: true, dailyLoss: 'DT', de: true, baseEquity: 'cost' }
async function duMain() {
  const SR = sourceRange({ rawDir: BT_RAW, extDir: BT_EXT })
  // 빈 원천(설치본 첫 사용 · DU §12)에서도 --coverage 는 답한다(= 전부 누락 → KRX 에서 받기) — NO_SOURCE 는 --single 만
  const empty = !SR.raw[0] || !SR.rawExt[0]
  const srcStart = empty ? null : SR.raw[0] > SR.rawExt[0] ? SR.raw[0] : SR.rawExt[0]
  const srcEnd = empty ? null : SR.raw[1] < SR.rawExt[1] ? SR.raw[1] : SR.rawExt[1]
  const from = opt('from') ?? iso(EVAL_FROM)
  const to = opt('to') ?? (flag('coverage') || empty ? lastPublishedDay() : srcEnd)
  if (!isIso(from) || !isIso(to) || from > to) fail('BAD_RANGE', `기간 형식 오류 from=${from} to=${to}(YYYY-MM-DD · from ≤ to)`)
  if (flag('coverage')) {
    marker(`BT_COVERAGE ${JSON.stringify({ ...coverage({ from, to, rawDir: BT_RAW, extDir: BT_EXT, etfDir: BT_ETF }), dir: BT_DIR })}`) // dir — 탭 머리의 실제 원천 폴더(R2-4 · 해석 사본을 GUI 에 두지 않는다)
    process.exit(0)
  }
  // 후보 DV — --single 전용 실험 옵션(⛔ duMain 밖에서 읽지 마라 · G-DV1 ⓕ · --coverage·인자 없는 실행·--parity 는 무시).
  //   미지정 = 현행(experiment 키 없음 · run_id 해시 입력 불변). 원천 판정보다 앞 — 잘못된 옵션은 원천과 무관하게 거부한다.
  const experimental = flag('regime-mode') || flag('virtual-downtrend')
  const regimeMode = flag('regime-mode') ? opt('regime-mode') : 'default'
  const REGIME_MODES = ['default', 'kospi', 'no-hysteresis', ...Object.keys(BEAR_MODES)] // 후보 EC — bear-10·bear-15
  if (!REGIME_MODES.includes(regimeMode)) fail('BAD_REGIME_MODE', `--regime-mode 는 ${REGIME_MODES.join('·')} 만(받은 값 ${regimeMode})`)
  const virtualDowntrend = flag('virtual-downtrend') ? opt('virtual-downtrend') : null
  if (virtualDowntrend !== null && !['d1', 'd2'].includes(virtualDowntrend)) fail('BAD_VIRTUAL', `--virtual-downtrend 는 d1·d2 만(받은 값 ${virtualDowntrend})`)
  if (virtualDowntrend !== null && regimeMode !== 'default') fail('BAD_VIRTUAL', `--virtual-downtrend 는 --regime-mode default 에서만(받은 값 ${regimeMode} · 국면×가상 조합 금지 — 단독 효과부터)`)
  // 후보 DW 규칙 19 — --single 전용 · 단독 효과(가상 하락장·국면 변형과 섞지 않는다) · 미지정 = 현행(출력·run_id·codeHash 불변)
  const virtualSwing = flag('virtual-swing') ? opt('virtual-swing') : null
  // 후보 FT-E(백테스트) — 하락장 투매일 반등 흐름(일봉 근사 · 단독 또는 EI(pb-b1c)와 함께 · 그 밖 실험과는 거부)
  const virtualPanic = flag('virtual-panic')
  // 후보 GH — 현 운영 조건(--core-mode v2 + --virtual-swing pb-b1c + --virtual-panic) 위에서만 · 그 밖 실험과 섞지 않는다
  const virtualGh = flag('virtual-gh') ? opt('virtual-gh') : null
  if (virtualGh !== null && !GH_KINDS.includes(virtualGh)) fail('BAD_GH', `--virtual-gh 는 ${GH_KINDS.join('·')} 만(받은 값 ${virtualGh})`)
  if (virtualGh !== null && !(virtualPanic && virtualSwing === 'pb-b1c' && opt('core-mode') === 'v2')) fail('BAD_GH', '--virtual-gh 는 --core-mode v2 + --virtual-swing pb-b1c + --virtual-panic 과 함께만')
  if (virtualGh !== null && (flag('tp-override') || flag('sizing') || flag('core-etf') || flag('core-rule') || flag('core-reentry') || flag('virtual-downtrend') || (flag('regime-mode') && opt('regime-mode') !== 'default'))) fail('BAD_GH', '--virtual-gh 는 다른 실험 옵션과 함께 못 쓴다(단독 효과)')
  // 후보 GA(분석 전용) — 익절 없는 전략 하나(l1·ei·panic)에 전량 익절선 +pct% 를 건다 · 미지정 = 현행(출력·run_id 불변) · 운영 매매 경로 무관
  const tpOverrideRaw = flag('tp-override') ? opt('tp-override') : null
  const tpM = tpOverrideRaw === null ? null : /^(l1|ei|panic)=(\d+(?:\.\d+)?)$/.exec(tpOverrideRaw)
  // 후보 GL(분석 전용 · 백로그 3-68) — 터틀·볼린저 분봉 진입의 장중 추격 회피 · f1[@pct] = VWAP +pct%(기본 4) · f2 = 장중 신고가 · f3[@pct] = 둘 중 하나 · 미지정 = 현행(출력·run_id 불변)
  const entryFilterRaw = flag('entry-filter') ? opt('entry-filter') : null
  const efM = entryFilterRaw === null ? null : /^(?:(f[13])(?:@(\d+(?:\.\d+)?))?|(f2))$/.exec(entryFilterRaw)
  if (entryFilterRaw !== null && !(efM && (efM[2] === undefined || (+efM[2] > 0 && +efM[2] <= 30)))) fail('BAD_ENTRY_FILTER', `--entry-filter 는 f1[@0 초과 30 이하 %]·f2·f3[@%] 하나(받은 값 ${entryFilterRaw})`)
  if (entryFilterRaw !== null && virtualGh !== null) fail('BAD_ENTRY_FILTER', '--entry-filter 는 --virtual-gh 와 함께 못 쓴다')
  // 후보 GM(분석 전용 · 백로그 3-70) — 터틀 갭 위 출발일 진입 생략 · x = 0 이상 30 이하 % · 미지정 = 현행(출력·run_id 불변) · 단독 효과
  const gapSkipRaw = flag('turtle-gap-skip') ? opt('turtle-gap-skip') : null
  if (gapSkipRaw !== null && !(/^\d+(?:\.\d+)?$/.test(gapSkipRaw ?? '') && +gapSkipRaw <= 30)) fail('BAD_GAP_SKIP', `--turtle-gap-skip 은 0 이상 30 이하 % 하나(받은 값 ${gapSkipRaw})`)
  if (gapSkipRaw !== null && (virtualGh !== null || flag('sizing') || entryFilterRaw !== null)) fail('BAD_GAP_SKIP', '--turtle-gap-skip 은 --virtual-gh·--sizing·--entry-filter 와 함께 못 쓴다(단독 효과 · sizing 분기는 ops 주입 전에 돌아간다)')
  if (entryFilterRaw !== null && flag('sizing')) fail('BAD_ENTRY_FILTER', '--entry-filter 는 --sizing 과 함께 못 쓴다(sizing 분기가 ops 주입 전에 돌아간다 · 리뷰 차단)')
  if (tpOverrideRaw !== null && !(tpM && +tpM[2] > 0 && +tpM[2] <= 100)) fail('BAD_TP', `--tp-override 는 l1|ei|panic=<0 초과 100 이하 %> 하나(받은 값 ${tpOverrideRaw})`)
  if (virtualPanic && (virtualDowntrend !== null || regimeMode !== 'default' || (virtualSwing !== null && virtualSwing !== 'pb-b1c'))) fail('BAD_PANIC', '--virtual-panic 은 단독 또는 --virtual-swing pb-b1c 와만(가상 하락장·국면 변형·그 밖 스윙과 섞지 않는다)')
  if (virtualSwing !== null && !SWING_KINDS.includes(virtualSwing)) fail('BAD_SWING', `--virtual-swing 는 ${SWING_KINDS.join('·')} 만(받은 값 ${virtualSwing})`)
  if (virtualSwing !== null && virtualDowntrend !== null) fail('BAD_SWING', `--virtual-swing 은 가상 하락장(${virtualDowntrend})과 함께 못 쓴다`)
  if (virtualSwing !== null && regimeMode !== 'default') fail('BAD_SWING', `--virtual-swing 은 --regime-mode default 에서만(받은 값 ${regimeMode})`)
  // 후보 DZ — --single 전용 · 단독 효과 · 미지정 = 현행(ALL_FEATURES 그대로 · experiment·run_id 입력 불변)
  const coreRule = flag('core-rule') ? opt('core-rule') : null
  if (coreRule !== null && !['none', 'a1', 'b3', 'a1b3'].includes(coreRule)) fail('BAD_CORE_RULE', `--core-rule 은 none·a1·b3·a1b3 만(받은 값 ${coreRule})`)
  if (coreRule !== null && (virtualDowntrend !== null || virtualSwing !== null || regimeMode !== 'default')) fail('BAD_CORE_RULE', `--core-rule 은 --virtual-*·--regime-mode≠default 와 함께 못 쓴다(받은 값 ${virtualDowntrend ?? virtualSwing ?? regimeMode})`)
  // 후보 EB — --single 전용 · 단독 효과(다른 실험 옵션과 함께 못 쓴다) · 미지정 = 현행
  const coreMode = flag('core-mode') ? opt('core-mode') : null
  if (coreMode !== null && !['v1', 'v2', 'v3'].includes(coreMode)) fail('BAD_CORE_MODE', `--core-mode 는 v1·v2·v3 만(받은 값 ${coreMode})`)
  // 후보 EI §13 — 유일한 예외 조합 = v2(운영 EF 규칙) + pb-b1c(운영 EI 규칙의 일봉 구현). 두 기능은 각자 하던 일을 그대로 한다
  //   (EF = 국면 무관 재조정·2단 일일 손실 · pb-b1c = 하락장 흐름 · 단기 몫). 다른 swing 종류·v1·v3 조합은 미검증이라 거부 유지.
  const eiOps = coreMode === 'v2' && virtualSwing === 'pb-b1c'
  if (virtualPanic && coreMode !== null && coreMode !== 'v2') fail('BAD_PANIC', `--virtual-panic 은 --core-mode v2 와만(받은 값 ${coreMode})`)
  if (coreMode !== null && (coreRule !== null || virtualDowntrend !== null || (virtualSwing !== null && !eiOps) || regimeMode !== 'default')) fail('BAD_CORE_MODE', `--core-mode 는 --core-rule·--virtual-*·--regime-mode≠default 와 함께 못 쓴다(예외: --core-mode v2 + --virtual-swing pb-b1c)`)
  const features = coreRule === null
    ? ALL_FEATURES
    : { ...ALL_FEATURES, coreMetrics: true, coreReentryAfterTrip: coreRule === 'a1' || coreRule === 'a1b3', splitDailyLoss: coreRule === 'b3' || coreRule === 'a1b3', envLossLimit: resolveDailyLossLimit(envPct, undefined).pct }
  // 후보 EB 규칙 1~3 — V1 국면 무관 · V2 + 손실 한도 분리(DZ ⓑ3 그대로) · V3 + 변동성 배율. --core-rule 과 배타라 features 와 겹치지 않는다.
  // 후보 EK-2 — --single 전용 · 허용 4종 · 함께 쓸 수 있는 것 = --core-mode v2 · --virtual-swing pb-b1c(둘 다도) · 그 밖 실험과는 거부(미검증 조합)
  const coreEtf = flag('core-etf') ? opt('core-etf') : null
  if (coreEtf !== null && !CORE_ETF_CODES.includes(coreEtf)) fail('BAD_CORE_ETF', `--core-etf 는 ${CORE_ETF_CODES.join('·')} 만(받은 값 ${coreEtf})`)
  if (coreEtf !== null && (coreRule !== null || virtualDowntrend !== null || (virtualSwing !== null && virtualSwing !== 'pb-b1c') || (coreMode !== null && coreMode !== 'v2') || regimeMode !== 'default')) fail('BAD_CORE_ETF', '--core-etf 는 --core-mode v2·--virtual-swing pb-b1c 와만 함께 쓴다(--core-rule·--virtual-downtrend·그 밖 --virtual-swing·--core-mode v1·v3·--regime-mode≠default 거부)')
  // 후보 EK-3 — --core-mode v2 전용(EF 국면 무관 + 손실 한도 분리 = 계좌 단계 트립이 코어를 파는 유일한 경로) · 조합 판정은 위 --core-mode 검사가 이미 소유(--core-rule·--virtual-* 거부)
  const coreReentry = flag('core-reentry') ? opt('core-reentry') : null
  if (coreReentry !== null && !CORE_REENTRY_MODES.includes(coreReentry)) fail('BAD_CORE_REENTRY', `--core-reentry 는 ${CORE_REENTRY_MODES.join('·')} 만(받은 값 ${coreReentry})`)
  if (coreReentry !== null && coreMode !== 'v2') fail('BAD_CORE_REENTRY', `--core-reentry 는 --core-mode v2 와만 쓴다(받은 --core-mode ${coreMode ?? '없음'} · --core-rule ${coreRule ?? '없음'})`)
  // 사이징 실험(EQ §17) — --single 전용 · 단독 효과(다른 실험과 거부) · 미지정 = 현행(experiment·run_id 입력 불변)
  const sizing = flag('sizing') ? opt('sizing') : null
  if (sizing !== null && !SIZING_MODES.includes(sizing)) fail('BAD_SIZING', `--sizing 은 ${SIZING_MODES.join('·')} 만(받은 값 ${sizing})`)
  if (sizing !== null && (coreRule !== null || coreMode !== null || coreEtf !== null || virtualDowntrend !== null || virtualSwing !== null || regimeMode !== 'default')) fail('BAD_SIZING', '--sizing 은 다른 실험 옵션과 함께 못 쓴다(단독 효과부터)')
  if (virtualPanic && (coreRule !== null || coreEtf !== null || sizing !== null)) fail('BAD_PANIC', '--virtual-panic 은 --core-rule·--core-etf·--sizing 과 함께 못 쓴다(미검증 조합)')
  const coreModeFeatures = coreMode === null ? null : { ...ALL_FEATURES, coreMetrics: true, coreRegimeFree: true, ...(coreMode === 'v1' ? {} : { splitDailyLoss: true, envLossLimit: resolveDailyLossLimit(envPct, undefined).pct }), ...(coreMode === 'v3' ? { coreVolScale: true } : {}), ...(coreReentry !== null ? { coreReentryAfterTrip: true, coreReentry } : {}) }
  if (empty) fail('NO_SOURCE', `원천 없음(${BT_DIR})`)
  const startEquity = Number(opt('equity'))
  if (!isStartEquity(startEquity)) fail('BAD_EQUITY', `시작 자금은 정수 원 · 10,000원 배수 · 100,000~10,000,000,000 (받은 값 ${opt('equity')})`)
  const loadFrom = loadFromOf(from)
  if (loadFrom < srcStart) {
    // 가능한 첫 시작 = 원천 시작(1일이 아니면 다음 달) + 17개월의 1일
    const m = new Date(Date.UTC(Number(srcStart.slice(0, 4)), Number(srcStart.slice(5, 7)) - 1 + (srcStart.endsWith('-01') ? 0 : 1) + 17, 1))
    fail('RANGE_START', `가능한 첫 시작 ${m.toISOString().slice(0, 10)}`)
  }
  // R1-6 — 갭 원천으로 돌리지 않는다(⛔ 결측을 건너뛰고 진행하지 마라 — 그날이 조용히 빠진 결과가 표에 쌓인다)
  const cov = coverage({ from, to, rawDir: BT_RAW, extDir: BT_EXT })
  if (cov.raw.count + cov.ext.count > 0) {
    marker(`BT_MISSING ${JSON.stringify(cov)}`)
    process.exit(3)
  }
  if (to > srcEnd) fail('RANGE_END', `원천 끝 ${srcEnd}`)
  const base0 = settingsSource()
  const patch = parsePatch(opt('settings-patch'))
  const bad = checkPatch(patch, base0.strategies)
  if (bad) fail('BAD_PATCH', bad)
  let S = applyPatch(base0, patch)
  if (virtualDowntrend !== null) {
    // 규칙 7 — checkPatch(운영 가드 그대로) → applyPatch → applyVirtual(사본). 거부 사유는 BAD_VIRTUAL 로만 나간다.
    try {
      S = applyVirtual(S, virtualDowntrend)
    } catch (e) {
      fail('BAD_VIRTUAL', e?.message ?? String(e))
    }
  }
  if (virtualSwing !== null) {
    // 규칙 7 — checkPatch(운영 가드 그대로) → applyPatch → applySwing(사본). 거부 사유는 BAD_SWING 으로만 나간다.
    const S0 = S
    try {
      S = applySwing(S, virtualSwing)
    } catch (e) {
      fail('BAD_SWING', e?.message ?? String(e))
    }
    // 규칙 B — 일일 손실 한도가 가상 키 유무로 바뀌면 가상 스윙 효과와 섞인다(⛔ 값을 고치지 않는다 · 거부)
    for (const regime of ['UPTREND', 'SIDEWAYS', 'CORRECTION']) {
      const lim = (X) => computeDailyLossLimit({ regimeRaw: { regime, asOfDate: 'D' }, today: 'D', settings: X.settings, strategies: X.strategies, envPct }).pct
      if (lim(S0) !== lim(S)) fail('BAD_SWING', `${regime} 일일 손실 한도가 가상 키로 바뀐다 (${lim(S0)} → ${lim(S)}) — 가상 스윙 효과와 섞인다`)
    }
  }
  // 후보 EF 후속 — 옛 "하락장 매핑 [] 에서만" 거부를 지웠다: 시뮬레이터가 국면 무관 모드에서 하락장 예외일에도 월간 트랙을 돈다(운영 EF R2-2 와 같음).
  // 후보 FT-E — 투매 키는 하락장 매핑으로 돌지 않는다(러너가 1단계 선발을 그 키에 배정하게 된다) · --virtual-panic 흐름으로만.
  //   GUI 는 매핑에서 키를 빼고 인자를 붙인다(gui/main/backtest.ts::eiRunOf). 함께 도는 하락장 키는 EI 가상 키(pb-b1c)뿐 · 비중 = 투매 행 position_size_pct(⛔ 지어내지 않는다).
  const dtKeys = Array.isArray(S.settings.downtrend_strategy_keys) ? S.settings.downtrend_strategy_keys : []
  if (dtKeys.includes(PANIC_KEY)) fail('BAD_PANIC', `downtrend_strategy_keys 에 ${PANIC_KEY} 가 있다 — 매핑에서 빼고 --virtual-panic 으로 돌린다`)
  if (virtualPanic) {
    const ei = virtualSwing === 'pb-b1c' ? swingKey('pb-b1c') : null
    if (dtKeys.some((k) => k !== ei)) fail('BAD_PANIC', `--virtual-panic 과 함께 도는 하락장 키는 EI(pb-b1c)뿐이다 (받은 값 ${JSON.stringify(dtKeys)})`)
    const sizePct = S.strategies[PANIC_KEY]?.position_size_pct
    if (!(typeof sizePct === 'number' && sizePct > 0 && sizePct <= 20)) fail('BAD_PANIC', `${PANIC_KEY} 행의 position_size_pct 가 0 초과 20 이하가 아니다 (${JSON.stringify(sizePct)}) — 행이 없으면 seed-strategies 로 시딩한다`)
    S = { ...S, virtualPanic: { sizePct } }
  }
  if (virtualGh !== null) S = { ...S, virtualGh }
  if (tpM) {
    const alias = tpM[1]
    if (coreMode !== 'v2') fail('BAD_TP', `--tp-override 는 --core-mode v2 와만(받은 값 ${coreMode})`)
    if (alias === 'ei' && virtualSwing !== 'pb-b1c') fail('BAD_TP', '--tp-override ei 는 --virtual-swing pb-b1c 와만')
    if (alias === 'panic' && !virtualPanic) fail('BAD_TP', '--tp-override panic 은 --virtual-panic 과만')
    if (alias === 'l1' && !usesL1(S)) fail('BAD_TP', '--tp-override l1 은 L1 이 매핑에 있을 때만')
    S = { ...S, tpOverride: { key: alias === 'l1' ? LEADER_L1_KEY : alias === 'ei' ? swingKey('pb-b1c') : PANIC_KEY, pct: +tpM[2] } }
  }
  if (efM) {
    const kind = efM[1] ?? efM[3]
    S = { ...S, entryFilter: { kind, vwapPct: kind === 'f2' ? null : efM[2] !== undefined ? +efM[2] : 4, hod: kind !== 'f1', keys: ['turtle-20d-breakout', 'bollinger-lower-reversion', 'bollinger-squeeze-breakout'] } }
  }
  if (gapSkipRaw !== null) S = { ...S, turtleGapSkip: +gapSkipRaw }
  const [L, F, T] = [compactOf(loadFrom), compactOf(from), compactOf(to)]
  const B = baseFor(L, T, regimeMode)
  let judgments = null
  if (usesL1(S)) {
    const sectors = loadSectors()
    if (!sectors) fail('NO_SECTOR_MASTER', masterZipPath())
    judgments = l1Judgments(B.data.tradingDays, B.extDays, F, T, sectors)
  }
  // 후보 EK-2 — ETF 시계열(raw-etf/ · 평가 구간에 1봉도 없으면 원천 부재로 멈춘다 — 조용히 현행 결과를 내지 않는다)
  let etfOps = null
  if (coreEtf !== null) {
    const series = loadEtfSeries(coreEtf, L, T)
    if (!series.bars.some((b) => b.date >= F && b.date <= T)) fail('NO_ETF_SOURCE', `ETF ${coreEtf} 일봉이 ${from}~${to} 에 없다(raw-etf/ · 탭 [KRX에서 받기])`)
    etfOps = { code: coreEtf, series }
  }
  const l1Judge = judgments ? { judgments: judgments.byF.size, judgeFailed: [...judgments.byF.values()].filter((j) => !j.ok).length, leadOnWeeks: [...judgments.byF.values()].filter((j) => j.ok && j.leadOn === true).length } : null
  const runs = {}
  for (const day0Close of [false, true]) {
    const f0 = sizing !== null ? { ...features, sizing: { mode: sizing } } : coreModeFeatures ?? features
    const r = await runOne(S, etfOps ? { ...f0, coreEtf: etfOps } : f0, { day0Close, startEquity, loadFrom: L, loadTo: T, from: F, to: T, judgments, regimeMode })
    runs[day0Close ? '낙관' : '보수'] = r
    line(day0Close ? '낙관' : '보수', r)
    if (coreRule !== null || coreMode !== null) {
      const c = r.coreMetrics
      console.log(`  [${coreMode !== null ? `EB ${coreMode}` : `DZ ${coreRule}`}] 코어 노출 ${c.avgExposurePct.toFixed(2)}% · 코어 청산 트립 ${c.coreLiquidatingTrips}일 · 공백 ${c.reentryGaps.length}건(최대 ${c.reentryGaps.length ? Math.max(...c.reentryGaps) : '-'}) · 미종결 ${c.reentryOpenDays ?? '-'} · 1주 미만 ${c.belowOneShare}`)
    }
    if (sizing !== null) {
      const z = r.sizing
      const f2 = (v) => (v === null ? '-' : v.toFixed(2))
      for (const k of ['short', 'l1']) console.log(`  [사이징 ${sizing} ${k}] n ${z[k].n} · 손절 거리 p10/p50/p90 ${f2(z[k].dP10)}/${f2(z[k].dP50)}/${f2(z[k].dP90)}% · 배율 평균 ${f2(z[k].mMean)}(p10 ${f2(z[k].mP10)} · p90 ${f2(z[k].mP90)}) · 상한 ${z[k].capped} · 판독 불가 ${z[k].invalid}`)
    }
    if (virtualGh !== null) {
      const g = r.gh
      const gt = r.tradeList.filter((x) => x.key === ghParams(virtualGh).key)
      console.log(`  [GH ${virtualGh}] 신호 ${g.signals} · 매수 ${g.buys} · 자리 없음 ${g.noSlot} · 현금 부족 ${g.cashSkip} · 손실 재진입 차단 ${g.lossBlocked} · ATR 불가 ${g.noAtr} · ETF 양보 ${g.yielded} · 조건 청산 ${g.condExit} · 거래 ${gt.length} · 거래당 ${gt.length ? ((gt.reduce((q, x) => q + x.ret, 0) / gt.length) * 100).toFixed(2) : '-'}%`)
    }
    if (coreReentry !== null) {
      const c = r.coreReentry
      console.log(`  [EK-3 ${coreReentry}] 재편입 ${c.count}회 · ${c.events.map((x) => `${x.tripDay}→${x.day}(${x.gap}일)`).join(' ') || '-'}`)
    }
    if (etfOps) {
      const e = r.coreEtf
      console.log(`  [EK-2 ${coreEtf}] 바구니 노출 ${pc(e.basketExposure)} · ETF 노출 ${pc(e.etfExposure)} · ETF 수량 마지막 ${e.qtyLast}(최대 ${e.qtyMax}) · 잔여 평균 ${Math.round(e.residualAvgKRW ?? 0)}원 · 미사용 평균 ${Math.round(e.unusedAvgKRW ?? 0)}원 · ETF 시세 없는 재조정 ${e.missingDays} · 현금 부족 ${e.cashSkipped}`)
    }
  }
  // 후보 EC 규칙 6 — 연도별 국면 일수(변형 vs 기준) · 내려간 날(기준 하락장 → 변형 조정장). 기준 국면은 가벼운 1패스로 다시 잰다(원천 재적재 0).
  const ec = Object.hasOwn(BEAR_MODES, regimeMode) ? regimeYearsOf(B.regimeAt, regimePass(B.data.tradingDays, (m, d) => B.idxBy[m].get(d), 'default'), F, T) : null
  const dr = drift()
  const info = settingsInfo(S)
  // DY 규칙 16 — 실험 옵션이면 신호·국면이 실제로 의존하는 분석 파일도 해시 입력(⛔ 옵션 미지정 실행의 입력 구성은 바꾸지 마라 · G-DU 계약)
  //   DV(--regime-mode·--virtual-downtrend) = virtual-downtrend.mjs + 국면 판정(regimeFor)·선발 원천 l-backtest-run.mjs · dx = dn6-leader-pead.mjs + 그 직접 import(dn5-swing.mjs·dn6-dart-probe.mjs) · ⚠️ 간접 import(dn-h6·dn-h5b·dn-h5·l-backtest-run·bt-paths)는 해시에 없다
  const hashFiles = [
    ...(experimental ? ['virtual-downtrend.mjs', 'l-backtest-run.mjs'] : []),
    ...(virtualSwing || coreMode === 'v3' ? ['virtual-swing.mjs'] : []), // EB V3 = coreVolScaleOf
    ...(virtualSwing?.startsWith('dx-') ? ['dn6-leader-pead.mjs', 'dn5-swing.mjs', 'dn6-dart-probe.mjs'] : []),
    ...(virtualGh ? ['gh-downtrend.mjs'] : []),
  ]
  const codeHash = sha(readFileSync(join(HERE, 'dn-account-sim.mjs'), 'utf8') + readFileSync(fileURLToPath(import.meta.url), 'utf8') + hashFiles.map((f) => readFileSync(join(HERE, f), 'utf8')).join('')).slice(0, 12)
  const now = new Date()
  const runId = `${now.toISOString().slice(0, 19).replace(/[-:]/g, '')}Z-${sha([info.sha256, from, to, startEquity, codeHash, ...(experimental ? [regimeMode, virtualDowntrend] : []), ...(virtualSwing ? [virtualSwing] : []), ...(virtualPanic ? ['virtual-panic'] : []), ...(virtualGh ? [`virtual-gh=${virtualGh}`] : []), ...(S.tpOverride ? [`tp-override=${S.tpOverride.key}=${S.tpOverride.pct}`] : []), ...(S.entryFilter ? [`entry-filter=${S.entryFilter.kind}=${S.entryFilter.vwapPct}`] : []), ...(Number.isFinite(S.turtleGapSkip) ? [`turtle-gap-skip=${S.turtleGapSkip}`] : []), ...(coreMode !== null ? [`core-mode=${coreMode}`] : []), ...(coreEtf !== null ? [`core-etf=${coreEtf}`] : []), ...(coreReentry !== null ? [`core-reentry=${coreReentry}`] : []), ...(sizing !== null ? [`sizing=${sizing}`] : []), ...(coreRule !== null ? [`core-rule=${coreRule}`] : [])].join('|')).slice(0, 8)}-${randomBytes(2).toString('hex')}`
  const minuteDays = existsSync(BT_MINUTE) ? readdirSync(BT_MINUTE).filter((d) => /^\d{6}$/.test(d)).flatMap((tk) => readdirSync(join(BT_MINUTE, tk)).map((f) => f.slice(0, 8))).sort() : []
  const dataRange = { raw: B.range.raw.map((d) => (d ? iso(d) : null)), rawExt: B.range.rawExt.map((d) => (d ? iso(d) : null)), minute: [minuteDays[0] ? iso(minuteDays[0]) : null, minuteDays.at(-1) ? iso(minuteDays.at(-1)) : null] }
  // 최대 RSS — `resourceUsage().maxRSS` 는 모든 플랫폼에서 KB(Node 문서) · 힙 상한은 실제 V8 값(인자가 먹었는지의 증거)
  const runtime = { runner: process.versions.electron ? 'electron' : 'node', limitMB: Math.round(getHeapStatistics().heap_size_limit / 1048576), peakRssMB: Math.round(process.resourceUsage().maxRSS / 1024) }
  // 후보 DV 규칙 18 — 국면×전략 거래(진입 국면 · n·승률·거래당 평균). 거래 목록은 여기서만 읽고 summaryOf 에는 집계만 넘긴다(R4-3).
  const byRegimeStrategyOf = (r) => {
    const g = {}
    for (const x of r.tradeList ?? []) (((g[x.regime ?? 'NONE'] ??= {})[x.key] ??= [])).push(x.ret)
    return Object.fromEntries(Object.entries(g).map(([rg, m]) => [rg, Object.fromEntries(Object.entries(m).map(([k, xs]) => [k, { n: xs.length, mean: xs.reduce((a, b) => a + b, 0) / xs.length, win: xs.filter((v) => v > 0).length / xs.length }]))]))
  }
  // DY — dx 신호 통계는 runOne 이 만든 메모에서 읽는다. 키가 runOne 과 어긋나 못 찾으면 조용한 null 대신 멈춘다.
  const dxStats = () => {
    const st = swingMemo.get(`${virtualSwing}|${L}|${T}|${F}|${T}`)?.stats
    if (!st) die(`${virtualSwing} 신호 통계를 찾지 못했다(메모 키 ${virtualSwing}|${L}|${T}|${F}|${T}) — runOne 의 메모 키와 어긋났다`)
    return st
  }
  const experiment = experimental || virtualSwing || virtualPanic || tpOverrideRaw !== null || entryFilterRaw !== null || gapSkipRaw !== null || coreRule !== null || coreMode !== null || coreEtf !== null || sizing !== null
    ? {
        regimeMode, virtualDowntrend, vkey: S.vkey ?? null, driftWarning: !!S.virtualDrift, byRegimeStrategy: { 보수: byRegimeStrategyOf(runs.보수), 낙관: byRegimeStrategyOf(runs.낙관) },
        ...(virtualSwing === 's2a' ? { virtualSwing, skey: S.skey, s2a: { 보수: runs.보수.s2a, 낙관: runs.낙관.s2a } } : {}),
        ...(virtualSwing?.startsWith('dx-') ? { virtualSwing, skey: S.skey, dx: { 보수: runs.보수.dx, 낙관: runs.낙관.dx, stats: dxStats() } } : {}),
        ...(virtualSwing?.startsWith('ea-') ? { virtualSwing, skey: S.skey, ea: { 보수: runs.보수.ea, 낙관: runs.낙관.ea, stats: dxStats() } } : {}),
        ...(virtualSwing?.startsWith('pb-') ? { virtualSwing, skey: S.skey, pb: { 보수: runs.보수.pb, 낙관: runs.낙관.pb, stats: dxStats() } } : {}),
        ...(S.tpOverride ? { tpOverride: S.tpOverride } : {}),
        ...(S.entryFilter ? { entryFilter: S.entryFilter } : {}),
        ...(Number.isFinite(S.turtleGapSkip) ? { turtleGapSkip: S.turtleGapSkip } : {}),
        ...(virtualGh ? { virtualGh, gh: { 보수: runs.보수.gh, 낙관: runs.낙관.gh, stats: [...ghMemo.values()][0]?.stats ?? null } } : {}),
        ...(virtualPanic ? { virtualPanic: true, panic: { 보수: runs.보수.panic, 낙관: runs.낙관.panic, stats: panicMemo.get(`${L}|${T}|${F}|${T}`)?.stats ?? die('투매 신호 통계를 찾지 못했다 — runOne 의 메모 키와 어긋났다') } } : {}),
        ...(coreRule !== null ? { coreRule, core: { 보수: runs.보수.coreMetrics, 낙관: runs.낙관.coreMetrics } } : {}),
        ...(coreMode !== null ? { coreMode, core: { 보수: runs.보수.coreMetrics, 낙관: runs.낙관.coreMetrics }, volScale: runs.보수.volScale ?? null } : {}),
        ...(ec ? { ec } : {}),
        ...(coreEtf !== null ? { coreEtf, coreEtfStats: { 보수: runs.보수.coreEtf, 낙관: runs.낙관.coreEtf } } : {}),
        ...(coreReentry !== null ? { coreReentry, coreReentryStats: { 보수: runs.보수.coreReentry, 낙관: runs.낙관.coreReentry } } : {}),
        ...(sizing !== null ? { sizing, sizingStats: { 보수: runs.보수.sizing, 낙관: runs.낙관.sizing } } : {}),
      }
    : null
  const summary = summaryOf({ runId, generatedAt: now.toISOString(), codeHash, drift: dr, period: [from, to], dataRange, startEquity, envDailyLossPct: envPct, settings: info, l1Judge, runs, runtime, experiment })
  // R4-4 — 상세(거래 목록 포함)는 BT_DIR 에만(⛔ 커밋·업로드 금지) · 탭은 읽지 않는다
  writeFileSync(join(BT_DIR, `ds-account-${runId}.json`), JSON.stringify({ ...summary, settings: info, l1Judge, runs: { 보수: slim(runs.보수), 낙관: slim(runs.낙관) } }, null, 2))
  // R4-2 — 요약 원본은 원자적으로(⛔ 반쪽 JSON 을 GUI 가 "판독 불가" 행으로 영구히 보이지 않게)
  const dir = summaryDir()
  mkdirSync(dir, { recursive: true })
  const file = join(dir, `${runId}.json`)
  writeFileSync(`${file}.tmp`, JSON.stringify(summary, null, 2))
  renameSync(`${file}.tmp`, file)
  marker(`BT_RESULT ${runId}`)
  process.exit(0)
}
const compactOf = (isoDate) => isoDate.replaceAll('-', '')

// ── 메인 ─────────────────────────────────────────────────────────────────────
export { parityP3 } // 분석 검증용(가짜 업종 맵으로 L1 경로 연기 시험) — CLI 는 아래 가드 안
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (DU_MODE) {
    try {
      await duMain()
    } catch (e) {
      die(e?.message ?? String(e))
    }
  }
  const tag = opt('tag') ?? (opt('parity') ? 'parity' : 'main')
  const out = { generatedAt: null, disclaimer: '분석 도구이며 투자 자문이 아니다. 과거 재현은 미래 성과를 보장하지 않는다.', ...drift(), envDailyLossPct: envPct }
  const parity = opt('parity')
  try {
    if (parity) {
      const want = parity.split(',').map((x) => x.trim())
      out.parity = {}
      for (const p of want) {
        if (!['P0', 'P1', 'P1b', 'P2', 'P3'].includes(p)) die(`알 수 없는 parity 단계: ${p}`)
        let sectors = null
        if (p === 'P3' && !(sectors = loadSectors())) die(`P3 는 업종 마스터(${masterZipPath()})가 필요하다 — 🖧 mini_pc 에서 실행한다(M-5)`)
        const r = p === 'P0' ? parityP0() : p === 'P1' ? await parityP1() : p === 'P1b' ? await parityP1b() : p === 'P2' ? await parityP2() : await parityP3(sectors)
        out.parity[p] = r
        console.log(`[parity ${p}] ${r.pass ? '합격' : '불합격'}${r.block ? ' (차단)' : ' (참고)'} ${JSON.stringify(r, (k, v) => (k === 'onlyMine' || k === 'onlyF2' ? (v.length > 12 ? `${v.length}건` : v) : v))}`)
      }
    } else {
      const S = applyPatch(settingsSource(), parsePatch(opt('settings-patch')))
      const B = base()
      const to = [B.range.raw[1], B.range.rawExt[1]].sort()[0]
      const needL1 = usesL1(S)
      let judgments = null
      if (needL1) {
        const sectors = loadSectors()
        if (!sectors) die(`설정이 주도주 L1 을 매핑했는데 업종 마스터(${masterZipPath()})가 없다 — 🖧 mini_pc 에서 실행한다(M-5)`)
        judgments = l1Judgments(B.data.tradingDays, B.extDays, EVAL_FROM, to, sectors)
      }
      const minuteDays = existsSync(BT_MINUTE) ? readdirSync(BT_MINUTE).filter((d) => /^\d{6}$/.test(d)).flatMap((tk) => readdirSync(join(BT_MINUTE, tk)).map((f) => f.slice(0, 8))).sort() : []
      Object.assign(out, {
        dataRange: { ...B.range, minute: [minuteDays[0] ?? null, minuteDays.at(-1) ?? null] },
        period: [EVAL_FROM, to],
        settings: settingsInfo(S),
        m7: B.m7,
        l1Judge: judgments ? { judgments: judgments.byF.size, judgeFailed: [...judgments.byF.values()].filter((j) => !j.ok).length, leadOnWeeks: [...judgments.byF.values()].filter((j) => j.ok && j.leadOn === true).length } : null,
        runs: {},
      })
      const ALL = { core: true, l1: true, dailyLoss: 'DT', de: true, baseEquity: 'cost' }
      const VARIANTS = {
        'V-A': [S, ALL],
        'V-B': [SEED, ALL],
        'V-C': [{ ...S, virtual: true }, { ...ALL, dailyLoss: 'PRE_DT' }], // 진단 F1(가상) — DT 이전 산식(이월분 0)
        'V-D': [{ ...S, virtual: true }, { ...ALL, baseEquity: 'mtm' }], // 진단 F2(가상) — 기준자산 시가평가
      }
      for (const [v, [VS, f]] of Object.entries(VARIANTS)) {
        for (const startEquity of [10_000_000, 100_000_000]) {
          for (const day0Close of [false, true]) {
            const id = `${v}|${day0Close ? '낙관' : '보수'}|${startEquity / 1e6}M`
            const r = await runOne(VS, f, { day0Close, startEquity, from: EVAL_FROM, to, judgments: v === 'V-B' ? null : judgments })
            out.runs[id] = { virtual: v === 'V-C' || v === 'V-D' || !!VS.virtual, ...slim(r) }
            line(id, r)
          }
        }
      }
      // 기능 누적표(§5 · V-A 보수 · 1,000만) — parity 통과 뒤에만 해석한다(§6)
      out.ablation = []
      const steps = [
        ['단기만', { core: false, l1: false, dailyLoss: null, de: false, baseEquity: 'cost' }],
        ['+코어', { core: true, l1: false, dailyLoss: null, de: false, baseEquity: 'cost' }],
        ['+L1', { core: true, l1: true, dailyLoss: null, de: false, baseEquity: 'cost' }],
        ['+일일 손실', { core: true, l1: true, dailyLoss: 'DT', de: false, baseEquity: 'cost' }],
        ['+DE', ALL],
      ]
      for (const [step, f] of steps) {
        const r = await runOne(S, f, { day0Close: false, startEquity: 10_000_000, from: EVAL_FROM, to, judgments })
        out.ablation.push({ step, total: r.total, mdd: r.mdd })
        console.log(`[누적 ${step}] 총 ${pc(r.total)} · MDD ${pc(r.mdd)}`)
      }
    }
  } catch (e) {
    die(`${e.message}`)
  }
  out.generatedAt = new Date().toISOString()
  const file = join(BT_DIR, `ds-account-${tag}.json`)
  writeFileSync(file, JSON.stringify(out, null, 2))
  console.log(`→ ${file} (⛔ 커밋 금지)`)
  if (out.parity && Object.values(out.parity).some((r) => r.block && !r.pass)) process.exit(1)
}
