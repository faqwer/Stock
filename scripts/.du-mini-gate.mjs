#!/usr/bin/env node
/**
 * 리스크 판정 순수 함수 회귀 테스트. 네트워크·계좌 불필요.
 *
 *   node scripts/test-gate.mjs                    # 순수 함수 케이스만 (기본)
 *   node --env-file=.env scripts/test-gate.mjs --integration
 *                                                 # apply-plan spawn 통합 케이스 포함 (KIS 필요)
 *
 * 지키는 불변식:
 *   - 미체결 주문이 있는 종목에 일일손실 청산 주문을 겹쳐 내지 않는다
 *     (겹치면 attachPending이 기존 orderId를 덮어써 체결 추적이 끊긴다)
 *   - 임계 판정과 시그널 생성이 분리되어, 트립 후 평가손이 회복돼도 청산이 중단되지 않는다
 *   - qty NaN이 진입 시그널을 통과하지 못한다
 *   - apply-plan.mjs가 상태·재무 게이트를 실제로 호출한다 (--integration에서만 검증)
 */

import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync, existsSync, unlinkSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { basename, join, relative, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

import {
  CORE_REFRESH_MAX_ORDINAL,
  isMonthlyTriggerDay,
  isTradingDay,
  kstParts,
  nextTradingDay,
  previousTradingDay,
  tradingDayOrdinalInMonth,
} from '../engine/calendar.mjs'
import {
  capitalPcts,
  EXPOSURE_PCT_DEFAULT,
  MAX_POSITIONS_DEFAULT,
  resolveActiveStrategies,
  resolveActiveStrategy,
  strategyCapacity,
  strategyHeldCount,
  strategyToParams,
} from '../engine/state.mjs'
import {
  CORE_WEIGHT_CAP,
  cappedWeights,
  coreRebalanceBuysStalled,
  coreSellItems,
  coreSellsOutstanding,
  coreTargetBudgetKRW,
  coreTargetQty,
  coreTargetWeights,
} from '../engine/coreIndex.mjs'
import {
  applyPendingFill,
  classifyBalanceDelta,
  classifyCashBlock,
  classifyCcldSummary,
  isAccountOrderReject,
  isNoRemainingCancelError,
  isSettled,
  resolvePendingOrders,
  sellQtyGate,
} from '../engine/executor.mjs'
import { parseCcldSummary } from '../engine/kis/balance.mjs'
import {
  applyFillToHeldQty,
  coreSellReleasedFrom,
  eodExitLabel,
  forgetHeldQty,
  initHeldQty,
  parseTickBudgetMs,
  baseQtyOf,
  unrealizedPnlKRW,
  TICK_BUDGET_DEFAULT_MS,
  TICK_BUDGET_MAX_MS,
  TICK_BUDGET_MIN_MS,
} from '../engine/daemon.mjs'
import { ceilToTick, floorToTick, tickSize } from '../engine/pricing.mjs'
import {
  allocateCandidates,
  assignByPriority,
  computeCapitalPlan,
  computeCoreReservedByHoldings,
  effectiveQuotaWarning,
  fillSatellites,
  financialVerdict,
  getOrderableCashRetryOnce,
  getPriceRetryOnce,
  CASH_RETRY_DELAY_MS,
  MIN_MARKET_CAP_KRW,
  planCandidate,
  PLAN_SKIP_REASON,
  applyDerivedLines,
  resolveEntryRef,
  positionBucket,
  quarterlyOperatingIncome,
  quoteIsLive,
  REGIME_MULTIPLIER as REGIME_MULTIPLIER_BP,
  regimeMultiplierFor,
  resolveMarket,
  satelliteInputsOf,
  screenStatus,
  strategyEligible,
} from './build-plan.mjs'
import {
  coreGenOf,
  downloadMasterFile,
  FACTOR_SET_VERSION,
  KRX_MIN_ROWS,
  parseMasterFile,
  planCoreCandidate,
  selectMcapTop,
} from './core-monthly.mjs'
import { BAND_PCT, decideRegime, hysteresisInput, isPrevFresh, paramsFor } from './decide-regime.mjs'
import {
  DISPLAY_NAME_RENAMES,
  S6_REMOVED_STRATEGY_KEYS as SEED_RETIRED_KEYS,
  SETTINGS as SEED_SETTINGS,
  STRATEGIES as SEED_STRATEGIES,
} from './seed-strategies.mjs'
import { fetchSeries, PERIOD_PLAN, UNIVERSE_D_PLAN } from './fetch-candles.mjs'
import {
  dailyLossExitSignals,
  evaluateCoreRebalanceSell,
  evaluateEntry,
  evaluateEodExit,
  evaluateHolding,
  isDailyLossBreached,
  isStopLossArmed,
  isValidStopPrice,
  isValidTakeProfitPrice,
  REASON,
  reconcilePositions,
  resolveDailyLossLimit,
  stopLossExempt,
} from '../engine/risk.mjs'
import * as INDICATORS from '../engine/indicators.mjs'
import { buyFillMessage, unconfirmedTimeoutMessage } from '../engine/notify/templates.mjs'
import { lwTriggerAtOpen, strategyRules } from '../engine/strategyRules.mjs'
import { LEADER_L1_KEY } from '../engine/leaderL1.mjs'
import { LW_STRATEGY_KEY, LW_TRIGGER_KEYS, resolveIntradayTrigger } from '../engine/intradayTrigger.mjs'
import {
  adLine,
  atr,
  bbWidthRank126,
  bollinger,
  chaikinOsc,
  chaikinOscFromCandles,
  ema,
  emaSeries,
  high20,
  high50w,
  low10,
  ma200Slope,
  macd,
  periodReturn,
  rsi,
  sma,
  smaSeries,
} from '../engine/indicators.mjs'

/** 리포 루트. Windows 의 `/S:/...` 형태를 드라이브 문자로 되돌린다. */
const REPO_ROOT_PATH = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')

/**
 * 임시 STOCK_ROOT 에 `state/strategies.json` 을 심는다 (④ §8.2).
 *
 * **apply-plan 은 이 파일이 없으면 계획 전체를 거부한다** — fail-closed 가 규약이고
 * G-N8b 가 그 부재 쪽을 잠근다. 그래서 "정상 계획이 통과한다" 를 단언하는 픽스처는
 * 전부 이 파일을 먼저 깔아야 한다. 값은 시딩 상수를 그대로 쓴다 — 픽스처용 사본을
 * 만들면 FK 계약이 두 벌이 된다.
 */
const seedStrategiesFile = (root, strategies = SEED_STRATEGIES) => {
  mkdirSync(join(root, 'state'), { recursive: true })
  writeFileSync(
    join(root, 'state', 'strategies.json'),
    JSON.stringify({ updatedAt: new Date().toISOString(), strategies }),
  )
  return root
}

let passed = 0
/** 통과한 게이트 이름 — 선행 전제를 "같은 실행에서 초록" 으로 재는 게이트(G-BG17)가 읽는다. */
const passedNames = new Set()
const pass = (name) => {
  passed += 1
  passedNames.add(name)
  console.log(`  ✅ ${name}`)
}
const fail = (name, e) => {
  console.error(`  ❌ ${name}\n     ${e.message}`)
  process.exitCode = 1
}

/**
 * ★ **async 테스트는 호출부에서 `await check(...)` 해야 한다.**
 *
 * 예전에는 `fn()` 의 반환값을 버렸다 — async 테스트가 **실행되기도 전에 ✅ 로 찍히고**
 * 본문은 나중에 돌았다. 즉 **검증이 아니었다.** 더 나쁜 것은, 늦게 도는 본문이 이미
 * 해제된 mock·지워진 임시 디렉토리를 만나 **실제 알림 spawn 을 시도하는 것까지
 * 관측됐다**(2026-08-25). 자동 START 3건이 그동안 이 상태였다.
 */
const check = (name, fn) => {
  try {
    const r = fn()
    if (r && typeof r.then === 'function') {
      return r.then(
        () => pass(name),
        (e) => fail(name, e),
      )
    }
    pass(name)
  } catch (e) {
    fail(name, e)
  }
  return undefined
}

const pos = (ticker, extra = {}) => ({
  ticker,
  name: `종목${ticker}`,
  qty: 10,
  avgPrice: 10000,
  lastPrice: 9000,
  ...extra,
})


// ── 후보 DU — GUI 백테스트 탭 DU-1(러너·수집기)·DU-2(gui/main·0037) (스펙 docs/WORK-2026-11-12-du-gui-backtest-tab-spec.md §6) ──
console.log('\n후보 DU — 백테스트 탭 러너·수집기·IPC·0037 (G-DU1~G-DU10)')
{
  const duRead = (...p) => readFileSync(join(REPO_ROOT_PATH, ...p), 'utf8').replace(/\r\n/g, '\n')
  const duStrip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
  const duRunSrc = duRead('scripts', 'analysis', 'ds-account-run.mjs')
  const duLbSrc = duRead('scripts', 'analysis', 'l-backtest.mjs')
  const duBtJs = join(REPO_ROOT_PATH, 'gui', 'dist', 'main', 'backtest.js')
  const duStoreJs = join(REPO_ROOT_PATH, 'gui', 'dist', 'main', 'backtestStore.js')
  const duTmp = () => mkdtempSync(join(tmpdir(), 'du-gate-'))
  // 함수 본문 — 시작 문자열부터 다음 최상위 `\n}\n` 까지(진짜 줄바꿈 · 죽은 단언 방지는 길이로 잰다)
  const duBody = (src, head) => {
    const a = src.indexOf(head)
    assert.ok(a >= 0, `본문을 못 찾았다: ${head}`)
    const b = src.indexOf('\n}\n', a)
    assert.ok(b > a, `본문 끝을 못 찾았다: ${head}`)
    return src.slice(a, b + 2)
  }
  const duNode = (args, env = {}, input) => spawnSync(process.execPath, args, { cwd: REPO_ROOT_PATH, encoding: 'utf8', env: { ...process.env, KIS_APP_KEY: '', KIS_APP_SECRET: '', ...env }, input, timeout: 120_000 })
  const duLastMarker = (out) => out.split('\n').filter((l) => /^(BT_|FETCH_DONE)/.test(l)).at(-1) ?? ''

  check('G-DU1 ★ 인자 없는 러너 = 현행 — DU 옵션은 DU 모드에서만 읽는다 · base() 기본 경로 키 불변 (바이트 동일은 CLI 검증 §8-1 · 2026-11-12 기록)', () => {
    const du = duBody(duRunSrc, 'async function duMain() {')
    assert.ok(du.length > 2000, 'duMain 본문이 비정상적으로 짧다(죽은 단언)')
    const outside = duRunSrc.replace(du, '')
    for (const k of ["opt('from')", "opt('to')", "opt('equity')"]) {
      assert.ok(du.includes(k), `duMain 이 ${k} 를 읽지 않는다`)
      assert.ok(!outside.includes(k), `${k} 를 duMain 밖에서 읽는다 — 인자 없는 실행이 바뀔 수 있다`)
    }
    assert.match(duRunSrc, /const DU_MODE = flag\('single'\) \|\| flag\('coverage'\)\n/)
    assert.match(duRunSrc, /  if \(DU_MODE\) \{\n    try \{\n      await duMain\(\)/, 'DU 모드 분기가 메인 맨 앞이 아니다')
    // 기본 경로의 원천 메모 키 = loadFrom(DU 이전과 같다) · to 가 있을 때만 키가 갈린다
    assert.match(duRunSrc, /const wk = to \? `\$\{loadFrom\}\|\$\{to\}` : loadFrom\n/)
    assert.match(duRunSrc, /function base\(loadFrom = LOAD_FROM, to = null\) \{/)
    assert.match(duRunSrc, /      const B = base\(\)\n      const to = \[B\.range\.raw\[1\], B\.range\.rawExt\[1\]\]\.sort\(\)\[0\]/, '기본 경로의 base() 호출이 바뀌었다')
  })

  const duRunner = await import(pathToFileURL(join(REPO_ROOT_PATH, 'scripts', 'analysis', 'ds-account-run.mjs')).href)

  check('G-DU2 ★★ 요약 화이트리스트 — 거래 목록·티커·종목명이 든 결과 → 요약에 0 · 함수 소스에 tradeList·spread 0', () => {
    const tk = { ticker: '005930', name: '삼성전자', pnlKRW: 1 }
    const fake = () => ({
      days: 10, total: 0.1, cagr: 0.05, mdd: -0.2, exposure: { all: 0.3, core: 0.1, l1: 0.1, short: 0.1, top: ['000660'] },
      bench: { KOSPI: 0.1, KOSDAQ: -0.1 }, trades: { n: 3, mean: 0.01, win: 0.5, t: 1, list: [tk] },
      byYear: { 2024: 0.1 }, byRegime: { UPTREND: { days: 5, pnlKRW: 100, pnlPct: 0.1, tickers: ['035720'] } },
      byBucket: { core: { pnlKRW: 1, contributionPct: 0.1, trades: { n: 1, mean: 0, win: 0, t: 0 }, turnover: 1, items: [tk] }, l1: null, short: { pnlKRW: 2, contributionPct: 0.2, trades: { n: 2, mean: 0, win: 1, t: 0 } } },
      byStrategy: { 'rsi2-pullback': { n: 2, mean: 0.01, win: 0.5, t: 1, tickers: ['091990'] } }, byExit: { INTRADAY: 2, last: '247540' },
      dailyLoss: { tripDays: 1, trips: [{ day: '20240105', stage: 'L1', metric: -3, limit: -2, unrealByBucket: { '005380': 1 }, carry: 1 }] },
      de: { cutoffApplied: 1 }, core: { rebalances: [{ month: '202401', day: '20240102', gapBlocked: 1, belowOneShare: 2, cashSkipped: 3, items: [tk] }], noRebalanceMonths: 1, snapshotFailed: 0 },
      l1: { entries: 1, rotations: 0, stops: 0, entryLog: [{ day: '20240102', ticker: '042700' }], rotationLog: [], top: [tk] },
      skippedCash: { core: 0, l1: 0, short: 1 }, jumpExits: 0, corpActions: 0, tradeList: [tk, { ticker: '000270', name: '기아' }], minuteStats: { used: 1 },
    })
    const s = duRunner.summaryOf({
      runId: '20261112T000000Z-abcdef12-ab12', generatedAt: '2026-11-12T00:00:00.000Z', codeHash: 'c'.repeat(12),
      drift: { driftWarning: false, drift: { rollover: 'a', coreBlock: 'b', planDay: 'c', extra: ['005930'] } }, period: ['2024-01-02', '2026-11-02'],
      dataRange: { raw: ['2022-08-01', '2026-11-02'], rawExt: ['2022-08-01', '2026-11-02'], minute: [null, null] }, startEquity: 100_000_000, envDailyLossPct: -5,
      settings: { source: 'seed', virtual: true, sha256: 'f'.repeat(64), values: { uptrend_strategy_keys: ['turtle-20d-breakout'], sideways_strategy_keys: [], correction_strategy_keys: [], downtrend_strategy_keys: [] } },
      l1Judge: { judgments: 5, judgeFailed: 0, leadOnWeeks: 2 }, runs: { 보수: fake(), 낙관: fake() },
    })
    const t = JSON.stringify(s)
    assert.equal((t.match(/"\d{6}"/g) ?? []).length, 0, `요약에 6자리 티커 문자열이 있다: ${(t.match(/"\d{6}"/g) ?? []).slice(0, 3)}`)
    for (const bad of ['tradeList', '삼성전자', '기아', 'entryLog', 'rotationLog', 'minuteStats', 'unrealByBucket', 'tickers', '"items"', '"top"', '"list"']) assert.ok(!t.includes(bad), `요약에 ${bad} 가 있다`)
    // 값은 살아 있다(빈 요약으로 통과하는 죽은 단언 방지)
    assert.equal(s.runs.보수.total, 0.1)
    assert.equal(s.runs.보수.core.gapBlocked, 1)
    assert.equal(s.runs.보수.core.cashSkipped, 3)
    assert.equal(s.runs.보수.dailyLoss.trips[0].day, '2024-01-05')
    assert.equal(s.runs.낙관.l1.leadOnWeeks, 2)
    assert.deepEqual(s.settings.mapping.uptrend_strategy_keys, ['turtle-20d-breakout'])
    assert.equal(s.schema, 1)
    const src = duBody(duRunSrc, 'export function summaryOf(')
    assert.ok(!duStrip(src).includes('tradeList'), 'summaryOf 소스가 tradeList 를 참조한다')
    assert.ok(!/\.\.\.r\b|\.\.\.runs|\.\.\.summary/.test(src), 'summaryOf 가 결과 객체를 spread 한다 — 다음에 더해지는 배열이 샌다')
  })

  check('G-DU3 ★★ KIS 0 — l-backtest·bt-coverage import 그래프에 engine/kis 0 · 러너는 engine/kis 직접 import 0 · spawn 은 --env-file 없이 자격 빈 값', () => {
    const seen = new Set()
    const walk = (file) => {
      if (seen.has(file)) return
      seen.add(file)
      const src = readFileSync(file, 'utf8')
      for (const [, spec] of src.matchAll(/^\s*(?:import|export)\s[^'"]*?from\s+'(\.{1,2}\/[^']+)'/gm)) walk(join(file, '..', spec))
    }
    for (const f of ['l-backtest.mjs', 'bt-coverage.mjs']) walk(join(REPO_ROOT_PATH, 'scripts', 'analysis', f))
    const kis = [...seen].filter((f) => /[\\/]engine[\\/]kis[\\/]/.test(f))
    assert.ok(seen.size >= 4, `그래프가 비정상적으로 작다(${seen.size}) — 정규식이 import 를 놓친다`)
    assert.deepEqual(kis, [], `수집기 그래프에 KIS 모듈: ${kis.join(', ')}`)
    // 러너는 daemon.mjs(computeDailyLossLimit) 를 거쳐 engine/kis 를 **적재**한다(스펙 P4) — 그래서 KIS 0 은 자격 없는 spawn 이 보장한다(아래)
    assert.ok(!/from '\.\.\/\.\.\/engine\/kis\//.test(duRunSrc), '러너가 engine/kis 를 직접 import 한다')
    assert.match(duRunSrc, /^import \{ computeDailyLossLimit \} from '\.\.\/\.\.\/engine\/daemon\.mjs'$/m, 'daemon.mjs 에서 판정 함수 외의 것을 가져온다')
    assert.ok(existsSync(duBtJs), `${duBtJs} 없음 — npm --prefix gui run build:main`)
    const bt = createRequire(import.meta.url)(duBtJs)
    const roots = { repo: '/r', data: '/d' }
    const env = bt.runnerEnv(roots, 'KIS_APP_KEY=abcdefgh123\nSUPABASE_SERVICE_ROLE_KEY=zzzzzzzzzz\nBACKTEST_DATA_DIR=/bt\n')
    for (const k of ['KIS_APP_KEY', 'KIS_APP_SECRET', 'SUPABASE_SERVICE_ROLE_KEY', 'TELEGRAM_BOT_TOKEN', 'KRX_API_KEY']) assert.equal(env[k], '', `러너 자식 env ${k} 가 빈 문자열이 아니다`)
    assert.equal(env.STOCK_ROOT, '/d')
    assert.equal(env.TRADING_MODE, 'paper')
    assert.equal(env.BACKTEST_DATA_DIR, '/bt')
    const args = bt.runnerArgs(roots, ['--single'])
    assert.ok(!args.some((a) => a.startsWith('--env-file')), `러너 인자에 --env-file: ${args}`)
    const btSrc = duRead('gui', 'main', 'backtest.ts')
    const runBody = duBody(btSrc, 'async function runBacktest(')
    assert.ok(runBody.includes('runnerArgs(roots, args)') && runBody.includes('runnerEnv(roots, text)'), 'runBacktest 가 runnerArgs·runnerEnv 를 거치지 않는다')
    assert.ok(!runBody.includes('--env-file'), 'runBacktest 에 --env-file')
  })

  const duBt = existsSync(duBtJs) ? createRequire(import.meta.url)(duBtJs) : null

  check('G-DU4 ★★ 배제 판정 — run 은 BUSY 외 거부 0 · 데몬 가동 = 허용 + 안내 · fetch 순서 BUSY→COLLECTING→NO_KEY→DAILY_CAP · 시각·운영 상태 참조 0', () => {
    assert.ok(duBt, 'gui/dist/main/backtest.js 없음')
    const g = duBt.evaluateBacktestGate
    const base = { busy: false, daemonAlive: false, collecting: false, krxKeySet: true, ledgerCalls: 0 }
    assert.deepEqual(g('run', base), { ok: true, notice: null })
    assert.deepEqual(g('run', { ...base, daemonAlive: true }), { ok: true, notice: 'DAEMON_MEMORY' }, '데몬 가동이 실행을 막거나 안내가 없다')
    // 입력에 시각이 없다 — 08:30·16:00 어느 때든 같은 답(시각 규칙 0 · Q2)
    assert.deepEqual(g('run', { ...base, daemonAlive: true, collecting: true, krxKeySet: false, ledgerCalls: 99_999 }), { ok: true, notice: 'DAEMON_MEMORY' }, 'run 이 BUSY 외 사유로 막힌다')
    assert.equal(g('run', { ...base, busy: true }).reason, 'BUSY')
    const all = { busy: true, daemonAlive: true, collecting: true, krxKeySet: false, ledgerCalls: 8000 }
    assert.equal(g('fetch', all).reason, 'BUSY')
    assert.equal(g('fetch', { ...all, busy: false }).reason, 'COLLECTING')
    assert.equal(g('fetch', { ...all, busy: false, collecting: false }).reason, 'NO_KEY')
    assert.equal(g('fetch', { ...all, busy: false, collecting: false, krxKeySet: true }).reason, 'DAILY_CAP')
    assert.deepEqual(g('fetch', { ...all, busy: false, collecting: false, krxKeySet: true, ledgerCalls: 7999 }), { ok: true, notice: null })
    assert.deepEqual(g('fetch', { ...base, ledgerCalls: null, daemonAlive: true }), { ok: true, notice: null }, '데몬 가동이 재수집을 막는다')
    const src = duStrip(duRead('gui', 'main', 'backtest.ts'))
    assert.ok(!/'\d\d:\d\d'/.test(src), '백테스트 판정에 시각 리터럴')
    for (const k of ['premarketRunning', 'postmarketRunning', 'STAGE_TIMES', 'AUTO_START_TIMES', 'isTradingDay']) assert.ok(!src.includes(k), `backtest.ts 가 ${k} 를 참조한다(Q2 — 시각·운영 상태 차단 0)`)
  })

  await check('G-DU4b ★ 실행·취소·재수집 — 스텁 자식으로 단위 호출(결과 마커 · 취소 = 자식 종료·파일 0 · 재수집 raw→ext·FETCH_DONE)', async () => {
    assert.ok(duBt, 'gui/dist/main/backtest.js 없음')
    const repo = duTmp()
    const data = duTmp()
    try {
      mkdirSync(join(repo, 'scripts', 'analysis'), { recursive: true })
      const id = '20261112T000000Z-abcdef12-ab12'
      const summary = JSON.stringify({ schema: 1, run_id: id, generatedAt: '2026-11-12T00:00:00.000Z', codeHash: 'c'.repeat(12), period: ['2024-01-02', '2026-11-02'], startEquity: 100000000, driftWarning: false, settings: { sha256: 'f'.repeat(64), virtual: true, mapping: { uptrend_strategy_keys: [] } }, runs: { 보수: { total: 0.1 }, 낙관: { total: 0.2 } } })
      // 스텁 러너 — --coverage: 첫 호출 결측 2일(raw) · 그 뒤 0 · --single: STUB_MODE 로 성공/대기
      writeFileSync(join(repo, 'scripts', 'analysis', 'ds-account-run.mjs'), `
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const a = process.argv.slice(2)
const root = process.env.STOCK_ROOT
if (a.includes('--coverage')) {
  const f = join(root, 'cov-called'); const n = existsSync(f) ? 0 : 2; writeFileSync(f, '1')
  console.log('BT_COVERAGE ' + JSON.stringify({ range: ['2022-08-01', a[a.indexOf('--to') + 1]], checkedTo: '2026-11-11', raw: { count: n, first: n ? '2026-11-10' : null, last: n ? '2026-11-11' : null }, ext: { count: 0, first: null, last: null }, sourceRange: { raw: [null, null], rawExt: [null, null] }, dir: root }))
} else {
  if (process.env.KIS_APP_KEY !== '' || a.some((x) => x.startsWith('--env-file'))) { console.log('BT_FAILED ERROR 자격'); process.exit(1) }
  mkdirSync(join(root, 'backtest-results'), { recursive: true })
  writeFileSync(join(root, 'backtest-results', '${id}.json'), ${JSON.stringify(summary)})
  console.log('[보수] 진행'); console.log('BT_RESULT ${id}')
}
`)
      writeFileSync(join(repo, 'scripts', 'analysis', 'l-backtest.mjs'), `
const a = process.argv.slice(2)
console.log('백필 대상 ' + a.join(' '))
console.log('FETCH_DONE ' + JSON.stringify({ ok: a.includes('--ext') ? 0 : 8, failed: 0, calls: a.includes('--ext') ? 0 : 8, stopped: null, remaining: 0 }))
`)
      writeFileSync(join(data, '.env'), 'KRX_API_KEY=krxkeyvalue123\n')
      const roots = { repo, data }
      const ok = await duBt.__test.runBacktest(roots, { mapping: { uptrend_strategy_keys: ['x'], sideways_strategy_keys: [], correction_strategy_keys: [], downtrend_strategy_keys: [] }, from: '2024-01-02', to: '2026-11-02', equity: 100000000 })
      assert.equal(ok.ok, true, `스텁 실행 실패: ${JSON.stringify(ok)}`)
      assert.equal(ok.runId, id)
      assert.equal(ok.store.status, 'NOT_CONFIGURED', 'Supabase 미설정이 NOT_CONFIGURED 가 아니다')
      const bad = await duBt.__test.runBacktest(roots, { mapping: {}, from: '2024-01-02', to: '2026-11-02', equity: 5 })
      assert.equal(bad.code, 'BAD_INPUT')
      // BUSY — 첫 실행이 슬롯을 쥔 동안(await 전) 두 번째 실행은 BUSY(슬롯 1개 · R6-1)
      const t0 = Date.now()
      const p = duBt.__test.runBacktest({ repo, data: duTmp() }, { mapping: { uptrend_strategy_keys: [], sideways_strategy_keys: [], correction_strategy_keys: [], downtrend_strategy_keys: [] }, from: '2024-01-02', to: '2026-11-02', equity: 10000000 })
      const busy = await duBt.__test.runBacktest(roots, { mapping: { uptrend_strategy_keys: [], sideways_strategy_keys: [], correction_strategy_keys: [], downtrend_strategy_keys: [] }, from: '2024-01-02', to: '2026-11-02', equity: 10000000 })
      assert.equal(busy.code, 'BUSY', '실행 중 두 번째 실행이 BUSY 가 아니다')
      await p
      assert.ok(Date.now() - t0 < 30_000)
      // 취소 — 60초 대기 스텁으로 교체 · 400ms 뒤 취소 → CANCELLED · 10초 안 · 요약 폴더 0
      writeFileSync(join(repo, 'scripts', 'analysis', 'ds-account-run.mjs'), "console.log('진행'); setTimeout(() => {}, 60000)\n")
      const data2 = duTmp()
      const t1 = Date.now()
      const pc = duBt.__test.runBacktest({ repo, data: data2 }, { mapping: { uptrend_strategy_keys: [], sideways_strategy_keys: [], correction_strategy_keys: [], downtrend_strategy_keys: [] }, from: '2024-01-02', to: '2026-11-02', equity: 10000000 })
      await new Promise((r) => setTimeout(r, 400))
      assert.deepEqual(duBt.__test.cancel(), { cancelled: true })
      const c = await pc
      assert.equal(c.code, 'CANCELLED', `취소 결과: ${JSON.stringify(c)}`)
      assert.ok(Date.now() - t1 < 10_000, '취소가 자식을 끝내지 않았다')
      assert.ok(!existsSync(join(data2, 'backtest-results')), '취소했는데 요약 폴더가 생겼다')
      // 재수집 — raw → ext 두 자식 · 끝나면 커버리지 갱신
      writeFileSync(join(repo, 'scripts', 'analysis', 'ds-account-run.mjs'), readFileSync(join(repo, 'scripts', 'analysis', 'l-backtest.mjs'), 'utf8').replace(/[\s\S]*/, `
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const a = process.argv.slice(2); const root = process.env.STOCK_ROOT
const f = join(root, 'cov-called'); const n = existsSync(f) ? 0 : 2; writeFileSync(f, '1')
console.log('BT_COVERAGE ' + JSON.stringify({ range: ['2022-08-01', '2026-11-12'], checkedTo: '2026-11-11', raw: { count: n, first: null, last: null }, ext: { count: 0, first: null, last: null }, sourceRange: { raw: [null, null], rawExt: [null, null] }, dir: root }))
`))
      const fr = await duBt.__test.fetchSource(roots, { from: '2024-01-02', to: '2026-11-12' })
      assert.equal(fr.ok, true, `재수집 실패: ${JSON.stringify(fr)}`)
      assert.equal(fr.raw.calls, 8)
      assert.ok(fr.ext, 'ext 자식이 돌지 않았다')
      assert.equal(fr.coverage.raw.count, 0, '끝난 뒤 커버리지 갱신이 없다')
      const nothing = await duBt.__test.fetchSource(roots, { from: '2024-01-02', to: '2026-11-12' })
      assert.equal(nothing.code, 'NOTHING_MISSING')
      const nokey = await duBt.__test.fetchSource({ repo, data: duTmp() }, { from: '2024-01-02', to: '2026-11-12' })
      assert.equal(nokey.code, 'NO_KEY')
    } finally {
      rmSync(repo, { recursive: true, force: true })
      rmSync(data, { recursive: true, force: true })
    }
  })

  check('G-DU5 ★★ 역방향 결합 금지 — daemonControl·postmarket·premarket 이 backtest·backtestStore 를 import 하지 않는다', () => {
    for (const f of ['daemonControl.ts', 'postmarket.ts', 'premarket.ts']) {
      const src = duRead('gui', 'main', f)
      assert.ok(src.length > 1000, `${f} 판독 이상`)
      // 부작용 import(`import './backtest'`)·require·동적 import 까지 — 모듈 지정자 문자열 자체를 0 으로 잰다
      assert.ok(!/['"`]\.\/backtest(Store)?(\.js)?['"`]/.test(src), `${f} 가 백테스트 모듈을 import 한다 — 자동 START·장후·장전 판정에 백테스트가 섞인다(R6-2)`)
    }
    // 유일한 결합 = 장후 원천 수집기가 재수집 중이면 기다린다
    assert.match(duRead('gui', 'main', 'backtestCollect.ts'), /  if \(analysisBusy\.backtestFetch\) return 'waiting'/)
    // 순환 끊기(리뷰 권고) — 플래그 공용 모듈은 아무것도 import 하지 않고, backtestCollect 는 backtest 를 import 하지 않는다
    assert.ok(!/^import /m.test(duRead('gui', 'main', 'analysisBusy.ts')), 'analysisBusy.ts 가 import 를 갖는다 — 순환의 자리')
    assert.ok(!/['"]\.\/backtest['"]/.test(duRead('gui', 'main', 'backtestCollect.ts')), 'backtestCollect 가 backtest 를 import 한다(순환)')
    // 모듈 로드 격리 — index.ts 는 backtest 를 정적 import 하지 않고 try 안의 require 로만 연다
    const idx = duRead('gui', 'main', 'index.ts')
    assert.ok(!/^import [^\n]*['"]\.\/backtest['"]/m.test(idx), 'index.ts 가 backtest 를 정적 import 한다 — 로드 예외가 GUI 기동(START 경로)을 막는다')
    assert.match(idx, /  try \{\n(?:    \/\/[^\n]*\n)*    const \{ registerBacktest \} = require\('\.\/backtest'\) as typeof import\('\.\/backtest'\)\n    registerBacktest\(roots\)/, 'backtest 로드가 try 안이 아니다')
  })

  const duCov = await import(pathToFileURL(join(REPO_ROOT_PATH, 'scripts', 'analysis', 'bt-coverage.mjs')).href)

  check('G-DU6 ★★ 결측 판정 1벌 — 휴장 [] · 파일 없음 · ext 없음 · 최근 거래일 [] · --single 결측 exit 3 · RANGE_START exit 2 · 패치 사전 검사', () => {
    assert.equal(duCov.loadFromOf('2024-01-02'), '2022-08-01', 'loadFrom 이 현행 상수와 다르다')
    assert.equal(duCov.loadFromOf('2025-06-30'), '2024-01-01')
    const dir = duTmp()
    try {
      const raw = join(dir, 'raw')
      const ext = join(dir, 'raw-ext')
      mkdirSync(raw)
      mkdirSync(ext)
      const row = JSON.stringify([['005930', 'x', 1, 1, 1, 1, 1, 1]])
      const put = (d, { r = row, e = row, idx = '{"close":1}', skipRaw = [], skipExt = [] } = {}) => {
        for (const s of ['KOSPI', 'KOSDAQ']) if (!skipRaw.includes(s)) writeFileSync(join(raw, `${s}-${d}.json`), r)
        for (const s of ['IDX_KOSPI', 'IDX_KOSDAQ']) if (!skipRaw.includes(s)) writeFileSync(join(raw, `${s}-${d}.json`), r === '[]' ? '[]' : idx)
        for (const s of ['KOSPI', 'KOSDAQ']) if (!skipExt.includes(s) && e !== null) writeFileSync(join(ext, `${s}-${d}.json`), e)
      }
      // 2025-11-03(월)~2025-11-07(금) · 2026-11-09(월)~2026-11-11(수) — now = 2026-11-12 15:00 KST
      put('20251103')
      put('20251104', { r: '[]', e: null }) // 옛 연도 [] = 휴장(정상)
      put('20251105', { skipRaw: ['IDX_KOSDAQ'] }) // raw 파일 없음
      put('20251106', { skipExt: ['KOSDAQ'] }) // ext 없음
      put('20251107')
      const now = new Date('2026-11-12T15:00:00+09:00')
      const c1 = duCov.coverage({ from: '2027-04-01', to: '2025-11-07', rawDir: raw, extDir: ext, now }).raw // from > to 는 던진다
      void c1
    } catch (e) {
      assert.match(String(e.message), /기간 형식 오류/, `from > to 가 형식 오류가 아니다: ${e.message}`)
    }
    try {
      const raw = join(dir, 'raw')
      const ext = join(dir, 'raw-ext')
      const now = new Date('2026-11-12T15:00:00+09:00')
      // 범위를 좁히려고 loadFrom 이 2025-11-01 이 되는 from(2027-04-xx)을 쓰고 to 로 자른다 — 대신 직접 구간 판정을 잰다
      const cov = duCov.coverage({ from: '2027-04-01', to: '2027-04-01', rawDir: raw, extDir: ext, now })
      assert.equal(cov.range[0], '2025-11-01')
      assert.equal(cov.checkedTo, '2026-11-11', '직전 거래일 상한이 아니다(미게시 날을 결측으로 센다)')
      // 2025-11-03~07: 결측 raw = 11-05 · ext = 11-06 · 11-04 [] 는 휴장 — 그 밖 2025-11-10~2026-11-11 평일은 파일 없음(raw 결측)
      assert.equal(cov.raw.first, '2025-11-05', `raw 첫 결측: ${JSON.stringify(cov.raw)}`)
      assert.equal(cov.ext.count, 1, `ext 결측: ${JSON.stringify(cov.ext)}`)
      assert.equal(cov.ext.first, '2025-11-06')
      // 최근 10거래일 안의 [] 는 결측(③) · 그 밖 [] 는 휴장
      const recent = duCov.recentTradingDays(now)
      assert.equal(recent.size, 10)
      assert.ok(recent.has('2026-11-12') && recent.has('2026-10-30') && !recent.has('2026-10-29'), `최근 10거래일: ${[...recent]}`)
      assert.equal(duCov.emptyIsGap('2026-11-11', recent), true)
      assert.equal(duCov.emptyIsGap('2025-11-04', recent), false)
      // --single 결측 → BT_MISSING exit 3 · 원천보다 이른 시작 → RANGE_START exit 2 (스텁 원천 · state 없음 = --seed)
      put2(raw, ext)
      const env = { BACKTEST_DATA_DIR: dir, STOCK_ROOT: duTmp() }
      const m = duNode(['scripts/analysis/ds-account-run.mjs', '--seed', '--single', '--equity', '100000000', '--from', '2024-01-02', '--to', '2024-03-29'], env)
      assert.equal(m.status, 3, `결측 원천에서 exit ${m.status}: ${m.stdout.slice(-300)} ${m.stderr.slice(-300)}`)
      assert.match(duLastMarker(m.stdout), /^BT_MISSING \{/)
      const rs = duNode(['scripts/analysis/ds-account-run.mjs', '--seed', '--single', '--equity', '100000000', '--from', '2023-01-02', '--to', '2024-03-29'], env)
      assert.equal(rs.status, 2)
      assert.match(duLastMarker(rs.stdout), /^BT_FAILED RANGE_START 가능한 첫 시작 2024-01-01$/)
      const be = duNode(['scripts/analysis/ds-account-run.mjs', '--seed', '--single', '--equity', '5'], env)
      assert.equal(be.status, 2)
      assert.match(duLastMarker(be.stdout), /^BT_FAILED BAD_EQUITY /)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
    function put2(raw, ext) {
      // 원천 시작 = 2022-08-01(첫 비-[] 파일) — loadFrom(2024-01-02) 와 같다
      for (const s of ['KOSPI', 'KOSDAQ', 'IDX_KOSPI', 'IDX_KOSDAQ']) writeFileSync(join(raw, `${s}-20220801.json`), s.startsWith('IDX') ? '{"close":1}' : JSON.stringify([['005930', 'x', 1, 1, 1, 1, 1, 1]]))
      for (const s of ['KOSPI', 'KOSDAQ']) writeFileSync(join(ext, `${s}-20220801.json`), JSON.stringify([['005930', 'x', 1, 1, 1, 1, 1, 1]]))
    }
    // R3-3 패치 사전 검사(값)
    const S = { 'rsi2-pullback': { allowed_regimes: ['SIDEWAYS', 'CORRECTION'] }, 'core-monthly-factor': { allowed_regimes: ['UPTREND', 'SIDEWAYS', 'CORRECTION'] }, 'downtrend-rs-breakout': { allowed_regimes: ['DOWNTREND'] }, 'turtle-20d-breakout': { allowed_regimes: ['UPTREND'] } }
    const cp = duRunner.checkPatch
    assert.equal(cp(null, S), null)
    assert.equal(cp({ settings: { sideways_strategy_keys: ['rsi2-pullback'] }, strategies: { 'rsi2-pullback': { active: true } } }, S), null)
    assert.match(cp({ settings: { uptrend_strategy_keys: ['rsi2-pullback'] }, strategies: {} }, S), /^uptrend_strategy_keys:rsi2-pullback/)
    assert.match(cp({ settings: { uptrend_strategy_keys: ['core-monthly-factor'] }, strategies: {} }, S), /국면 불가/)
    assert.match(cp({ settings: { uptrend_strategy_keys: ['turtle-20d-breakout', 'turtle-20d-breakout'] }, strategies: {} }, S), /중복/)
    assert.match(cp({ settings: { uptrend_strategy_keys: ['nope'] }, strategies: {} }, S), /전략 없음/)
    assert.equal(cp({ settings: { downtrend_strategy_keys: ['downtrend-rs-breakout'] }, strategies: {} }, S), null)
    assert.match(cp({ settings: { downtrend_strategy_keys: ['rsi2-pullback'] }, strategies: {} }, S), /하락장 불가/)
    assert.match(cp({ settings: { uptrend_strategy_keys: ['downtrend-rs-breakout'] }, strategies: {} }, { ...S, 'downtrend-rs-breakout': { allowed_regimes: ['DOWNTREND', 'UPTREND'] } }), /국면 불가/)
    assert.match(cp({ settings: { core_pct: 40 }, strategies: {} }, S), /알 수 없는 칸/)
    assert.match(cp({ settings: {}, strategies: { 'rsi2-pullback': { active: true } } }, S), /허용 안 됨/)
    assert.match(cp({ settings: { sideways_strategy_keys: ['rsi2-pullback'] }, strategies: { 'rsi2-pullback': { position_size_pct: 20 } } }, S), /허용 안 됨/)
    const du = duBody(duRunSrc, 'async function duMain() {')
    assert.ok(du.indexOf("fail('BAD_PATCH', bad)") > 0 && du.indexOf("fail('BAD_PATCH', bad)") < du.indexOf('applyPatch(base0, patch)'), '패치 검사가 적용 앞이 아니다')
    assert.ok(du.indexOf('process.exit(3)') < du.indexOf('settingsSource()'), '결측 검사가 시뮬레이션 준비 뒤다')
    // 러너·수집기가 같은 판정을 쓴다(사본 0)
    assert.match(duLbSrc, /import \{ emptyIsGap, isEmptyFile, isoOf, recentTradingDays \} from '\.\/bt-coverage\.mjs'/)
  })

  check('G-DU7 ★★ 미게시 영구 캐시 방지·장부 — 최근 거래일 0행은 [] 로 저장 안 함 · 옛 휴장 [] 저장 · 장부 8,000 에서 daily-cap 정지', () => {
    const dir = duTmp()
    try {
      const kst = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10)
      writeFileSync(join(dir, 'krx-fetch-ledger.json'), JSON.stringify({ date: kst, calls: 7998 }))
      const code = `
const calls = []
globalThis.fetch = async (url) => { calls.push(String(url)); return new Response(JSON.stringify({ OutBlock_1: [] }), { status: 200 }) }
const lb = await import(${JSON.stringify(pathToFileURL(join(REPO_ROOT_PATH, 'scripts', 'analysis', 'l-backtest.mjs')).href)})
const now = new Date('2026-11-12T15:00:00+09:00')
const a = await lb.backfill('20261111', '20261111', 'k', { now })
const fs = await import('node:fs')
const recentSaved = fs.existsSync(process.env.BACKTEST_DATA_DIR + '/raw/KOSPI-20261111.json')
const b = await lb.backfill('20251110', '20251111', 'k', { now })
const oldSaved = fs.existsSync(process.env.BACKTEST_DATA_DIR + '/raw/KOSPI-20251110.json') ? fs.readFileSync(process.env.BACKTEST_DATA_DIR + '/raw/KOSPI-20251110.json', 'utf8') : null
const ledger = JSON.parse(fs.readFileSync(process.env.BACKTEST_DATA_DIR + '/krx-fetch-ledger.json', 'utf8'))
console.log('RESULT ' + JSON.stringify({ a, b, recentSaved, oldSaved, ledger, n: calls.length, cap: lb.DAILY_CALL_CAP }))
`
      // 1차: 장부 7998 — 최근일 4서비스 중 2건만 호출(미게시 → 재시도 0) 뒤 daily-cap
      const r = duNode(['--input-type=module', '-e', code], { BACKTEST_DATA_DIR: dir })
      const line = r.stdout.split('\n').find((l) => l.startsWith('RESULT '))
      assert.ok(line, `스텁 실행 실패: ${r.stderr.slice(-400)}`)
      const j = JSON.parse(line.slice(7))
      assert.equal(j.cap, 8000)
      assert.equal(j.a.calls, 2, `상한 전 호출 수: ${JSON.stringify(j.a)}`)
      assert.equal(j.a.stopped, 'daily-cap')
      assert.equal(j.a.remaining, 2, `남은 일감: ${JSON.stringify(j.a)}`)
      assert.equal(j.a.failed, 2, '최근 거래일 0행이 미게시 실패가 아니다')
      assert.equal(j.recentSaved, false, '최근 거래일 0행이 [] 로 저장됐다 — 휴장으로 영구 캐시')
      assert.equal(j.b.calls, 0, '상한에 닿은 뒤에도 호출했다')
      assert.equal(j.ledger.calls, 8000)
      assert.equal(j.n, 2)
      // 2차: 장부 0 — 옛 연도 0행 = 휴장 [] 저장(현행 유지)
      writeFileSync(join(dir, 'krx-fetch-ledger.json'), JSON.stringify({ date: kst, calls: 0 }))
      const r2 = duNode(['--input-type=module', '-e', code], { BACKTEST_DATA_DIR: dir })
      const j2 = JSON.parse(r2.stdout.split('\n').find((l) => l.startsWith('RESULT ')).slice(7))
      assert.equal(j2.oldSaved, '[]', `옛 휴장일 0행이 [] 로 저장되지 않았다: ${JSON.stringify(j2)}`)
      assert.equal(j2.a.calls, 4, '최근 거래일 미게시를 재시도했다(장후 수집기 규칙: 미게시 재시도 0)')
      assert.equal(j2.recentSaved, false)
      assert.equal(j2.ledger.calls, 4 + 8, `장부가 호출마다 늘지 않았다: ${JSON.stringify(j2.ledger)}`)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
    assert.match(duLbSrc, /const opts = \{ refuseEmpty: recent\.has\(isoOf\(day\)\) \}/, 'refuseEmpty 배선이 최근 거래일 판정이 아니다')
    assert.match(duLbSrc, /log\(`FETCH_DONE \$\{JSON\.stringify\(r\)\}`\)/)
  })

  await check('G-DU8 ★ 위치·운영 쓰기 0 — 요약은 <데이터 루트>/backtest-results(state/·BT_DIR 밖) · backtest*.ts 쓰기 함수 import 0 · .gitignore', async () => {
    const d = join(tmpdir(), 'du-root')
    assert.equal(duRunner.summaryDir(d), join(d, 'backtest-results'))
    assert.ok(!duRunner.summaryDir(d).startsWith(join(d, 'state')), '요약이 state/ 아래다')
    const { BT_DIR: duBtDir } = await import(pathToFileURL(join(REPO_ROOT_PATH, 'scripts', 'analysis', 'bt-paths.mjs')).href)
    assert.throws(() => duRunner.summaryDir(duBtDir), /백테스트 원천/, '요약 폴더가 BT_DIR 아래로 가는 데이터 루트를 거부하지 않는다')
    for (const f of ['backtest.ts', 'backtestStore.ts']) {
      const src = duStrip(duRead('gui', 'main', f))
      for (const w of ['writeMapping', 'writeStrategy', 'writeCapital', 'writeCommission', 'writeFileSync', 'renameSync', 'mkdirSync', 'unlinkSync', 'rmSync']) assert.ok(!src.includes(w), `${f} 가 ${w} 를 쓴다 — 운영 상태·로컬 원본 쓰기 금지`)
    }
    assert.ok(/^\/backtest-results\/$/m.test(duRead('.gitignore')), '.gitignore 에 /backtest-results/ 가 없다')
    assert.ok(duRunSrc.includes('const dir = summaryDir()\n  mkdirSync(dir, { recursive: true })'), '러너가 summaryDir 로 쓰지 않는다')
    assert.match(duRunSrc, /writeFileSync\(`\$\{file\}\.tmp`, JSON\.stringify\(summary, null, 2\)\)\n  renameSync\(`\$\{file\}\.tmp`, file\)/, '요약 쓰기가 원자적이 아니다')
  })

  check('G-DU9 ★★ 0037 형태 — 최대 번호 · RLS · 정책 0 · GRANT · default·FK·트리거·CHECK·publication 0 · 버전 37 · 웹·engine 참조 0', () => {
    const migDir = join(REPO_ROOT_PATH, 'supabase', 'migrations')
    const names = readdirSync(migDir).filter((n) => /^\d{4}_.*\.sql$/.test(n)).sort()
    assert.equal(names.at(-1), '0037_backtest_runs.sql', `최대 번호가 0037 이 아니다: ${names.at(-1)}`)
    const body = readFileSync(join(migDir, '0037_backtest_runs.sql'), 'utf8').replace(/\r\n/g, '\n').replace(/--.*$/gm, '')
    assert.match(body, /create table if not exists public\.backtest_runs \(/)
    assert.match(body, /alter table public\.backtest_runs enable row level security;/)
    assert.ok(!/create\s+policy/i.test(body), '정책이 있다 — 웹은 읽지 않는다(정책 0)')
    assert.match(body, /grant select, insert, update, delete on public\.backtest_runs to anon, authenticated, service_role;/)
    for (const w of [/\bdefault\b/i, /\breferences\b/i, /\btrigger\b/i, /\bcheck\s*\(/i, /publication/i, /replica\s+identity/i]) assert.ok(!w.test(body), `0037 에 ${w} — Z-8 함정·Realtime 유출 경로`)
    assert.match(body, /insert into public\.schema_version \(version\) values \(37\) on conflict do nothing;/)
    assert.match(body, /notify pgrst, 'reload schema';/)
    for (const c of ['run_id', 'created_at', 'host_id', 'code_hash', 'period_from', 'period_to', 'start_equity', 'settings_sha256', 'virtual', 'mapping', 'drift_warning', 'cons_total', 'cons_mdd', 'cons_exposure', 'cons_trades', 'opt_total', 'opt_mdd', 'opt_exposure', 'trip_days', 'summary']) assert.match(body, new RegExp(`\\n  ${c} +[a-z]`), `컬럼 ${c} 없음`)
    assert.ok(!readFileSync(join(REPO_ROOT_PATH, 'supabase', '0000_bootstrap.sql'), 'utf8').includes('backtest_runs'), 'bootstrap 에 backtest_runs')
    // 코드 참조만 센다(주석의 언급은 원칙 기록 — supabaseRead.ts 머리 주석의 예외 1줄)
    const grepTree = (root) => {
      const hits = []
      for (const f of readdirSync(root, { recursive: true })) {
        const p = join(root, String(f))
        if (!/\.(m?js|ts|tsx)$/.test(p) || /node_modules/.test(p)) continue
        if (duStrip(readFileSync(p, 'utf8')).includes('backtest_runs')) hits.push(p)
      }
      return hits
    }
    assert.deepEqual(grepTree(join(REPO_ROOT_PATH, 'frontend', 'src')), [], '웹이 backtest_runs 를 참조한다')
    assert.deepEqual(grepTree(join(REPO_ROOT_PATH, 'engine')), [], 'engine/ 이 backtest_runs 를 참조한다(작성자 = GUI main 하나)')
    const gm = grepTree(join(REPO_ROOT_PATH, 'gui', 'main')).map((p) => basename(p))
    assert.deepEqual(gm, ['backtestStore.ts'], `gui/main 에서 backtest_runs 를 아는 파일: ${gm}`)
    assert.ok(/'6'|=\s*6\b|"6"/.test(readFileSync(join(REPO_ROOT_PATH, 'frontend', '.env.example'), 'utf8').match(/VITE_APP_MIN_SCHEMA_VERSION.*$/m)?.[0] ?? "'6'") , 'VITE_APP_MIN_SCHEMA_VERSION 이 6 이 아니다')
  })

  const duStore = existsSync(duStoreJs) ? createRequire(import.meta.url)(duStoreJs) : null

  check('G-DU10 ★★ GUI 작성 경로 — POST on_conflict·ignore-duplicates·타임아웃 · rowFromSummary 무변형 · 응답 분류 · host-id 읽기만', () => {
    assert.ok(duStore, 'gui/dist/main/backtestStore.js 없음')
    const src = duRead('gui', 'main', 'backtestStore.ts')
    const post = duBody(src, 'export async function postRow(')
    for (const k of ['?on_conflict=run_id', "prefer: 'return=minimal,resolution=ignore-duplicates'", 'signal: AbortSignal.timeout(POST_TIMEOUT_MS)', "method: 'POST'", 'scrubKey(']) assert.ok(post.includes(k), `postRow 에 ${k} 가 없다`)
    assert.match(src, /^import \{ readFileSync, readdirSync \} from 'node:fs'$/m, 'backtestStore 가 fs 쓰기 함수를 import 한다(host-id 생성 금지)')
    assert.ok(!src.includes('readOrCreateHostId'), 'host-id 를 만드는 함수를 쓴다')
    // 경로 사본 동치 — hostGuard.mjs::hostIdPath 와 같은 식(어긋나면 이 PC 가 "다른 PC" 로 보인다)
    const HOST_PATH = "join(env.LOCALAPPDATA || homedir(), 'StockDaemonHost', 'host-id')"
    assert.ok(src.includes(HOST_PATH) && duRead('engine', 'hostGuard.mjs').includes(`  return ${HOST_PATH}\n`), 'backtestStore 의 host-id 경로가 hostGuard.mjs::hostIdPath 와 다르다')
    const summary = { schema: 1, run_id: '20261112T010203Z-abcdef12-ab12', generatedAt: '2026-11-12T01:02:03.000Z', codeHash: 'c'.repeat(12), driftWarning: true, period: ['2024-01-02', '2026-11-02'], startEquity: 10000000, settings: { sha256: 'f'.repeat(64), virtual: true, mapping: { uptrend_strategy_keys: ['turtle-20d-breakout'], sideways_strategy_keys: [] } }, runs: { 보수: { total: -0.1, mdd: -0.2, exposure: { all: 0.05 }, trades: { n: 370 }, dailyLoss: { tripDays: 2 } }, 낙관: { total: 0.04, mdd: -0.08, exposure: 0.06 } } }
    const before = JSON.stringify(summary)
    const row = duStore.rowFromSummary(summary, null)
    assert.equal(JSON.stringify(summary), before, 'rowFromSummary 가 요약을 바꿨다')
    assert.equal(row.summary, summary, 'summary 가 무변형 그대로가 아니다')
    assert.deepEqual({ ...row, summary: undefined }, { run_id: summary.run_id, created_at: summary.generatedAt, host_id: null, code_hash: 'c'.repeat(12), period_from: '2024-01-02', period_to: '2026-11-02', start_equity: 10000000, settings_sha256: 'f'.repeat(64), virtual: true, mapping: { uptrend_strategy_keys: ['turtle-20d-breakout'], sideways_strategy_keys: [], correction_strategy_keys: [], downtrend_strategy_keys: [] }, drift_warning: true, cons_total: -0.1, cons_mdd: -0.2, cons_exposure: 0.05, cons_trades: 370, opt_total: 0.04, opt_mdd: -0.08, opt_exposure: 0.06, trip_days: 2, summary: undefined })
    assert.equal((JSON.stringify({ ...row, summary: undefined }).match(/"\d{6}"/g) ?? []).length, 0)
    assert.equal(duStore.rowFromSummary({ ...summary, run_id: 'x' }, null), null, '형식 오류 run_id 를 받았다')
    assert.equal(duStore.rowFromSummary({ ...summary, startEquity: '1억' }, null), null, '문자열 자금을 세탁했다')
    assert.equal(duStore.classifyPost(201, '').status, 'SENT')
    assert.equal(duStore.classifyPost(404, '{"code":"PGRST205"}').status, 'NO_TABLE')
    assert.equal(duStore.classifyPost(400, '{"code":"PGRST205","message":"Could not find the table"}').status, 'NO_TABLE')
    assert.equal(duStore.classifyPost(400, '{"code":"42P01"}').status, 'NO_TABLE')
    assert.equal(duStore.classifyPost(500, 'boom').status, 'FAILED')
    assert.equal(duStore.classifyPost(409, 'dup').status, 'FAILED')
    const la = duTmp()
    try {
      assert.equal(duStore.readHostId({ LOCALAPPDATA: la }), null)
      assert.ok(!existsSync(join(la, 'StockDaemonHost')), 'host-id 판독이 폴더·파일을 만들었다')
      mkdirSync(join(la, 'StockDaemonHost'))
      writeFileSync(join(la, 'StockDaemonHost', 'host-id'), '12345678-1234-4123-8123-123456789abc\n')
      assert.equal(duStore.readHostId({ LOCALAPPDATA: la }), '12345678-1234-4123-8123-123456789abc')
      writeFileSync(join(la, 'StockDaemonHost', 'host-id'), 'not-a-uuid')
      assert.equal(duStore.readHostId({ LOCALAPPDATA: la }), null)
      assert.equal(readFileSync(join(la, 'StockDaemonHost', 'host-id'), 'utf8'), 'not-a-uuid', '형식 오류 host-id 를 고쳤다')
    } finally {
      rmSync(la, { recursive: true, force: true })
    }
  })

  await check('G-DU10b ★ 스텁 PostgREST — 같은 run_id 2회 = 행 1 · NOT_CONFIGURED·NO_TABLE 에서 로컬 목록 폴백 · 미전송 보내기·상세', async () => {
    assert.ok(duBt && duStore, 'gui/dist/main 산출물 없음')
    const rows = new Map()
    let table = true
    const srv = createServer((req, res) => {
      let b = ''
      req.on('data', (c) => (b += c))
      req.on('end', () => {
        const u = new URL(req.url, 'http://x')
        if (!u.pathname.endsWith('/rest/v1/backtest_runs')) return res.writeHead(404).end()
        if (!table) return res.writeHead(404, { 'content-type': 'application/json' }).end('{"code":"PGRST205","message":"Could not find the table"}')
        if (req.method === 'POST') {
          assert.equal(u.searchParams.get('on_conflict'), 'run_id')
          assert.match(req.headers.prefer ?? '', /resolution=ignore-duplicates/)
          const r = JSON.parse(b)
          if (!rows.has(r.run_id)) rows.set(r.run_id, r) // ignore-duplicates
          return res.writeHead(201).end()
        }
        const sel = u.searchParams.get('select')
        const eq = u.searchParams.get('run_id')
        let out = [...rows.values()]
        if (eq) out = out.filter((r) => `eq.${r.run_id}` === eq)
        out = out.map((r) => Object.fromEntries(sel.split(',').map((k) => [k, r[k]])))
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(out))
      })
    })
    await new Promise((r) => srv.listen(0, '127.0.0.1', r))
    const data = duTmp()
    try {
      const roots = { repo: REPO_ROOT_PATH, data }
      mkdirSync(join(data, 'backtest-results'))
      const mk = (id) => ({ schema: 1, run_id: id, generatedAt: `2026-11-12T0${id.at(-1)}:00:00.000Z`, codeHash: 'c'.repeat(12), driftWarning: false, period: ['2024-01-02', '2026-11-02'], startEquity: 100000000, settings: { sha256: 'f'.repeat(64), virtual: false, mapping: {} }, runs: { 보수: { total: 0.1 }, 낙관: { total: 0.2 } } })
      const ids = ['20261112T000001Z-aaaaaaaa-0001', '20261112T000002Z-aaaaaaaa-0002']
      for (const id of ids) writeFileSync(join(data, 'backtest-results', `${id}.json`), JSON.stringify(mk(id)))
      writeFileSync(join(data, 'backtest-results', 'broken.json'), '{')
      // ① 미설정 — 로컬 목록 폴백 · pending 모름
      const l0 = await duBt.__test.listRuns(roots)
      assert.equal(l0.remote.status, 'NOT_CONFIGURED')
      assert.equal(l0.items.length, 2)
      assert.ok(l0.items.every((i) => i.source === 'local' && i.pending === null))
      assert.deepEqual(l0.unreadable, ['broken.json'], '판독 불가 파일이 1행으로 보이지 않는다')
      writeFileSync(join(data, '.env'), `SUPABASE_URL=http://127.0.0.1:${srv.address().port}\nSUPABASE_SERVICE_ROLE_KEY=service-role-key-xyz\n`)
      // ② 테이블 없음 — 로컬 폴백 · 보내기는 NO_TABLE 에서 멈춘다
      table = false
      const l1 = await duBt.__test.listRuns(roots)
      assert.equal(l1.remote.status, 'NO_TABLE')
      assert.equal(l1.items.length, 2)
      const s0 = await duBt.__test.sendPending(roots)
      assert.equal(s0.stoppedAt.status, 'NO_TABLE')
      assert.equal(rows.size, 0)
      // ③ 테이블 있음 — 미전송 2 → 보내기 → 다시 보내기 = 행 2(멱등)
      table = true
      const l2 = await duBt.__test.listRuns(roots)
      assert.equal(l2.pendingCount, 2)
      const s1 = await duBt.__test.sendPending(roots)
      assert.deepEqual([s1.sent, s1.total, s1.stoppedAt], [2, 2, null])
      const again = await duStore.postRow(data, duStore.rowFromSummary(mk(ids[0]), null))
      assert.equal(again.status, 'SENT')
      assert.equal(rows.size, 2, '같은 run_id 재전송이 행을 늘렸다')
      const l3 = await duBt.__test.listRuns(roots)
      assert.equal(l3.pendingCount, 0)
      assert.ok(l3.items.every((i) => i.source === 'remote' && i.pending === false))
      assert.equal(l3.items[0].runId, ids[1], '최신순이 아니다')
      assert.ok(!('summary' in l3.items[0].row), '목록이 summary 를 끌어왔다')
      const d1 = await duBt.__test.detail(roots, { runId: ids[0], source: 'remote' })
      assert.equal(d1.ok, true)
      assert.equal(d1.summary.run_id, ids[0])
      const d2 = await duBt.__test.detail(roots, { runId: ids[1], source: 'local' })
      assert.equal(d2.source, 'local')
      assert.equal((await duBt.__test.detail(roots, { runId: '../x', source: 'local' })).code, 'BAD_INPUT')
    } finally {
      srv.close()
      rmSync(data, { recursive: true, force: true })
    }
  })
}

console.log(`\n${passed}건 통과${process.exitCode ? ' — 실패 있음' : ''}`)
