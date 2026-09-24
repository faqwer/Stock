#!/usr/bin/env node
/**
 * 상태 대조 — 로컬 `state/` ↔ Supabase (스펙 `AU-1` · docs/WORK-2026-09-25-au-bidirectional-sync.md §3.1)
 *
 *   node --env-file=.env scripts/sync-state.mjs          # = --check
 *
 * **판독 전용이다.** 로컬 파일 0개 · 원격 쓰기 0건 · 텔레그램 0건 · KIS 0건(R1-3). 원격은 GET 만
 * 하고, 로컬은 **미러 매핑 함수로 투영**해 원격 행과 같은 모양끼리 비교한다 — 투영 사본을 두면
 * 미러가 실제로 올리는 것과 대조가 재는 것이 갈라진다(R1-1).
 *
 * 선행 가드 순서가 규칙이다(R0-2): 미설정 → 로컬 가동 중 → 원격 데몬 생존. 셋 다 exit 0 이고
 * 구분은 stdout 마커가 한다(⛔ exit code 하나로 미설정을 가르지 않는다 · `G-TG10` 승계).
 *
 * 종료 코드: 0 = 전 대상 같음(또는 가드로 종료) · 2 = 어긋남 1건 이상 · 1 = 판독 실패 1건 이상.
 * 드라이런 파티션은 읽지 않는다(R0-7 · `--dry-run` 인자는 없다).
 */

import { existsSync } from 'node:fs'

import { livePid, runningBuildPlanPid, runningRolloverPid } from '../engine/daemonPid.mjs'
import { positionRows, regimeRow, settingsRow, strategyRows } from '../engine/mirror/map.mjs'
import { readConfig, scrubKey, select } from '../engine/mirror/rest.mjs'
import { canonicalHash, compareSets, decide3, diffRow, pick } from '../engine/sync/decide.mjs'
import { loadSettings, loadStrategies, positionsPath, readJSON, statePath } from '../engine/state.mjs'

/** 원격 데몬 생존 창. PC 간 시계 차 허용폭이다 — 틀려도 방향은 "대조 안 함"(손실 0 · R0-2 ③). */
const REMOTE_LIVE_WINDOW_MS = 10 * 60 * 1000

const args = process.argv.slice(2)
if (!(args.length === 0 || (args.length === 1 && args[0] === '--check'))) {
  // `--adopt` 등은 AU-2 범위다. 모르는 인자를 무시하면 사용자가 쓰기가 됐다고 믿는다.
  console.error(`❌ 지원하지 않는 인자: ${args.join(' ')} — AU-1 은 --check(판독 전용)만 있다`)
  process.exit(1)
}

// ── R0-2 ① 미설정 / ④ 설정 오류 ─────────────────────────────────────────────
let cfg
try {
  cfg = readConfig()
} catch (e) {
  // ⛔ 이 사유에 '미설정' 을 넣지 마라 — 켰다고 믿는 사람의 오류를 미설정처럼 삼키는 소비자가 있다.
  console.error(`❌ Supabase 설정 오류 — 대조 불가: ${e.message}`)
  process.exit(1)
}
if (!cfg) {
  console.log('SYNC_UNCONFIGURED — SUPABASE_URL·SUPABASE_SERVICE_ROLE_KEY 가 비어 있어 대조하지 않는다 (실패 아님)')
  process.exit(0)
}

// ── R0-2 ② 로컬 가동 중 — 판독 소유자는 daemonPid.mjs 하나다 ─────────────────
// 데몬·재배치·편성이 파일을 움직이는 중이면 대조 결과가 반쯤 갱신된 상태를 잰다.
const busy = [
  ['데몬', livePid('daemon.pid')],
  ['재배치', runningRolloverPid()],
  ['편성', runningBuildPlanPid()],
].filter(([, pid]) => pid > 0)
if (busy.length > 0) {
  console.log(`SYNC_BUSY — ${busy.map(([n, pid]) => `${n}(pid ${pid})`).join(' · ')} 가동 중 · 끝난 뒤 다시 실행하라`)
  process.exit(0)
}

const safe = (e) => scrubKey(e?.message ?? String(e), cfg.key)
const show = (v) => (v === undefined ? '(없음)' : JSON.stringify(v))
const out = (s = '') => console.log(s)

/** 원격 응답은 신뢰 경계다 — 배열이 아니면 대조하지 않는다. */
async function remoteRows(table, query) {
  const rows = await select(cfg, table, query)
  if (!Array.isArray(rows)) throw new Error(`원격 ${table} 응답이 배열이 아니다: ${show(rows).slice(0, 120)}`)
  return rows
}

// ── R0-2 ③ 원격 데몬 생존 ────────────────────────────────────────────────────
try {
  const [hb] = await remoteRows('daemon_heartbeat', 'select=running,last_seen_at&id=eq.1')
  // 시각을 못 읽으면 살아 있는 쪽으로 본다 — 방향이 "대조 안 함" 이라 손실이 없다.
  if (hb?.running === true && !(Date.parse(hb.last_seen_at) <= Date.now() - REMOTE_LIVE_WINDOW_MS)) {
    console.log(`SYNC_REMOTE_DAEMON_LIVE — 원격 하트비트 running · last_seen_at ${hb.last_seen_at} · 다른 PC 데몬이 상태를 움직이는 중`)
    process.exit(0)
  }
} catch (e) {
  console.error(`❌ 원격 하트비트 판독 실패 — 대조 불가: ${safe(e)}`)
  process.exit(1)
}

let schemaVersion
try {
  const [row] = await remoteRows('schema_version', 'select=version&order=version.desc&limit=1')
  schemaVersion = row?.version
  // 투영(capital_bucket·배열 컬럼)이 버전에 따라 갈린다 — 모르는 버전으로 투영하면 거짓 차이가 난다.
  if (!Number.isInteger(schemaVersion) || schemaVersion < 1) throw new Error(`스키마 버전이 정수가 아니다: ${show(schemaVersion)}`)
} catch (e) {
  console.error(`❌ 원격 스키마 버전 판독 실패 — 대조 불가: ${safe(e)}`)
  process.exit(1)
}

out(`SYNC_CHECK — 판독 전용 대조 (원격 스키마 v${schemaVersion} · 실거래 파티션만 · 쓰기 0)`)
const tally = { same: 0, diff: 0, failed: 0 }

/** 대상 하나. 실패는 그 대상만 기록하고 다음 대상으로 간다 — 쓰기가 없으니 부분 보고가 안전하다. */
async function section(title, fn) {
  out(`\n■ ${title}`)
  try {
    await fn()
  } catch (e) {
    tally.failed += 1
    out(`  ❌ 판독 실패 — ${safe(e)}`)
  }
}

/** 필드 단위 차이 · 비교 불가 줄. `uncarried` 는 [이름, 로컬값, 원격값] 목록이다. */
function printRow(row, local, remote, uncarried = []) {
  for (const k of row?.diff ?? []) out(`    · ${k}: 로컬 ${show(local[k])} · 원격 ${show(remote[k])}`)
  for (const k of row?.localOnly ?? []) out(`    · ${k}: 로컬 ${show(local[k])} · 원격 컬럼 없음`)
  for (const [k, l, r] of uncarried) out(`    · ${k}: 비교 불가(원격에 없음) — 로컬 ${show(l)}${r === undefined ? '' : ` · 원격 ${show(r)}(로컬과 무관한 값)`}`)
}

const count = (status) => (status === 'same' ? (tally.same += 1) : (tally.diff += 1))

// ── settings ────────────────────────────────────────────────────────────────
await section('settings (id=1)', async () => {
  const strategies = loadStrategies()
  const local = loadSettings()
  if (!local) {
    if (existsSync(statePath('settings.json'))) throw new Error('로컬 settings.json 판독 불가(손상 또는 승계 불가)')
    out('  로컬 settings.json 없음')
  }
  const notes = []
  const row = local ? settingsRow(local, schemaVersion, strategies, (m) => notes.push(m)) : null
  for (const n of notes) out(`  ⚠️ 투영: ${n}`)
  const [remote] = await remoteRows('settings', 'select=*&id=eq.1')
  if (local && !row) {
    count('diff')
    out('  다름 — 로컬 투영 불가(미러가 이 행 push 를 건너뛰는 상태)')
    return
  }
  if (!row || !remote) {
    count(row || remote ? 'diff' : 'same')
    out(`  ${!row && !remote ? '양쪽 없음' : row ? '로컬에만 있음' : '원격에만 있음'}`)
    return
  }
  const r = diffRow(row, remote)
  const decision = decide3(canonicalHash(row), canonicalHash(pick(remote, Object.keys(row))), null)
  count(r.same ? 'same' : 'diff')
  out(`  ${r.same ? '같음' : `다름 [${[...r.diff, ...r.localOnly].join(', ')}]`} · 3-way ${decision}(기준 없음 · AU-1)`)
  // 로컬에는 있는데 투영이 싣지 않는 값(예: <regime>_exposure_pct)과 원격에만 있는 컬럼.
  const names = new Set([
    ...Object.keys(local).filter((k) => !Object.hasOwn(row, k)),
    ...r.remoteOnly,
  ])
  printRow(r, row, remote, [...names].sort().map((k) => [k, local[k], remote[k]]))
})

// ── strategies ──────────────────────────────────────────────────────────────
await section('strategies', async () => {
  const local = loadStrategies()
  if (!local && existsSync(statePath('strategies.json'))) throw new Error('로컬 strategies.json 판독 불가(손상)')
  if (!local) out('  로컬 strategies.json 없음')
  const rows = strategyRows(local)
  const cmp = compareSets(rows, await remoteRows('strategies', 'select=*'), 'strategy_key')
  for (const c of cmp) {
    count(c.status)
    if (c.status === 'same') {
      out(`  ${c.key}: 같음`)
      continue
    }
    if (c.status !== 'diff') {
      out(`  ${c.key}: ${c.status === 'localOnly' ? '로컬에만 있음' : '원격에만 있음'}`)
      continue
    }
    out(`  ${c.key}: 다름 [${[...c.row.diff, ...c.row.localOnly].join(', ')}] · 3-way ${c.decision}(기준 없음 · AU-1)`)
    const src = Object.values(local).find((s) => s?.strategy_key === c.key) ?? {}
    printRow(c.row, c.local, c.remote, Object.keys(src).filter((k) => !Object.hasOwn(c.local, k)).map((k) => [k, src[k]]))
  }
})

// ── positions (실거래 파티션만) ─────────────────────────────────────────────
// 투영이 싣는 로컬 필드. 나머지는 원격에 없다(§1 #4) — "같음" 으로 접지 않고 비교 불가로 적는다.
const POSITION_CARRIED = new Set([
  'ticker', 'name', 'market', 'capitalBucket', 'qty', 'avgPrice', 'lastPrice', 'entryDate', 'holdingDays',
  'stopLoss', 'takeProfit', 'trailingStop', 'pendingOrder', 'strategy_key', 'rationale',
])
function positionUncarried(p) {
  const list = Object.keys(p).filter((k) => !POSITION_CARRIED.has(k)).map((k) => [k, p[k]])
  if (p.stopLoss && typeof p.stopLoss === 'object') {
    for (const k of Object.keys(p.stopLoss)) if (k !== 'price') list.push([`stopLoss.${k}`, p.stopLoss[k]])
  }
  if (Array.isArray(p.takeProfit)) {
    p.takeProfit.forEach((t, i) => {
      if (i > 1) return list.push([`takeProfit[${i}]`, t])
      if (t && typeof t === 'object') for (const k of Object.keys(t)) if (k !== 'price') list.push([`takeProfit[${i}].${k}`, t[k]])
    })
  }
  // 원격 `pending` 은 boolean 으로 접힌 값이다 — 주문 객체는 원격에 없다.
  if (p.pendingOrder) list.push(['pendingOrder(객체)', p.pendingOrder])
  return list
}

await section('positions (dry_run=false)', async () => {
  const data = readJSON(positionsPath(false))
  if (data !== null && !Array.isArray(data?.positions)) throw new Error('로컬 positions.json 에 positions 배열이 없다(손상)')
  if (data === null) out('  로컬 positions.json 없음')
  const remote = await remoteRows('positions', 'select=*&dry_run=eq.false')
  // 파티션을 질의에만 맡기지 않는다 — 다른 파티션 행이 섞이면 드라이런 손절선을 실거래로 읽는다.
  const foreign = remote.filter((r) => r?.dry_run !== false)
  if (foreign.length > 0) throw new Error(`원격 응답에 dry_run=false 가 아닌 행 ${foreign.length}건`)
  const byTicker = new Map((data?.positions ?? []).filter((p) => p?.ticker).map((p) => [String(p.ticker), p]))
  const cmp = compareSets(positionRows(data, false, schemaVersion), remote, 'ticker')
  out(`  로컬 ${byTicker.size}종목 · 원격 ${remote.length}종목`)
  for (const c of cmp) {
    count(c.status)
    // 손절선은 상태와 무관하게 늘 보인다(R1-2) — 다른 PC 가 아침에 받아 갈 값이 이것이다.
    const stop = `손절 로컬 ${show(c.local?.stop_loss)} · 원격 ${show(c.remote?.stop_loss)}`
    const label = { same: '같음', diff: '다름', localOnly: '로컬에만 있음', remoteOnly: '원격에만 있음' }[c.status]
    const fields = c.status === 'diff' ? ` [${[...c.row.diff, ...c.row.localOnly].join(', ')}]` : ''
    out(`  ${c.key}: ${label}${fields} · ${stop}`)
    if (c.row) printRow(c.row, c.local, c.remote)
    const p = byTicker.get(c.key)
    if (p && c.remote) printRow(null, {}, {}, positionUncarried(p))
  }
})

// ── regime (원격 최신 1행) ──────────────────────────────────────────────────
const REGIME_CARRIED = new Set(['asOfDate', 'regime', 'confidence', 'params', 'evidence'])
await section('regime (최신 1행)', async () => {
  const local = readJSON(statePath('regime.json'))
  const row = local ? regimeRow(local) : null
  const [remote] = await remoteRows('regime', 'select=*&order=trade_date.desc&limit=1')
  if (local && !row) throw new Error('로컬 regime.json 투영 불가(asOfDate·regime 누락)')
  if (!row || !remote) {
    count(row || remote ? 'diff' : 'same')
    out(`  ${!row && !remote ? '양쪽 없음' : row ? `로컬에만 있음 (${row.trade_date})` : `원격에만 있음 (${remote.trade_date})`}`)
    return
  }
  const r = diffRow(row, remote)
  count(r.same ? 'same' : 'diff')
  out(`  로컬 ${row.trade_date} ${row.regime} · 원격 ${remote.trade_date} ${remote.regime} · ${r.same ? '같음' : `다름 [${[...r.diff, ...r.localOnly].join(', ')}]`}`)
  printRow(r, row, remote, Object.keys(local).filter((k) => !REGIME_CARRIED.has(k)).map((k) => [k, local[k]]))
})

out(`\nSYNC_CHECK_DONE — 같음 ${tally.same} · 다름·한쪽 ${tally.diff} · 판독 실패 ${tally.failed} (쓰기 0)`)
process.exitCode = tally.failed > 0 ? 1 : tally.diff > 0 ? 2 : 0
