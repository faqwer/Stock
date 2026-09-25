#!/usr/bin/env node
/**
 * 상태 동기화 — 로컬 `state/` ↔ Supabase (스펙 `AU` · docs/WORK-2026-09-25-au-bidirectional-sync.md)
 *
 *   node --env-file=.env scripts/sync-state.mjs --check                 # 판독 전용 대조 (쓰기 0 · 알림 0)
 *   node --env-file=.env scripts/sync-state.mjs --sync                  # 동기화 (AU-2: settings·strategies 양방향)
 *   node --env-file=.env scripts/sync-state.mjs --sync --adopt local    # 첫 대면·충돌 해소 — 사람이 고른 방향만
 *   node --env-file=.env scripts/sync-state.mjs --sync --adopt remote
 *   (인자 없음 = 사용 오류 · exit 1)
 *
 * **쓰는 대상은 `AU-2` 범위뿐이다** — {settings + strategies} 한 묶음(R0-3)과 기준 파일
 * `state/sync-base.json`(R0-9). positions·regime 은 `AU-3` 전까지 **보고만** 한다.
 *
 * 구조가 규칙이다: **판독 → 계획(`engine/sync/decide.mjs::planConfig` · 순수) → 보고 →
 * `--check` 면 여기서 끝 → 커밋.** 쓰기 호출(로컬·원격·기준·알림)은 전부 맨 아래 `COMMIT`
 * 구간에만 있다 — `--check` 가 그 구간에 도달하지 못함을 `G-AU1 ⓐ`·`G-AU2` 가 잰다.
 *
 * ⛔ **채택 방향을 스크립트가 정하지 않는다 (R2-9).** 기준이 없는 첫 대면에서 로컬≠원격이면
 * 아무것도 쓰지 않고 차이를 보고한 뒤 exit 2 로 끝난다. `--adopt` 는 사람이 고를 때만 쓴다.
 *
 * 선행 가드 순서가 규칙이다(R0-2): 미설정 → 로컬 가동 중 → 원격 데몬 생존. 셋 다 exit 0 이고
 * 구분은 stdout 마커가 한다(⛔ exit code 하나로 미설정을 가르지 않는다 · `G-TG10` 승계).
 *
 * 종료 코드(R0-6): 0 = 완료(무변경·미설정·BUSY 포함) · 2 = 충돌·동기화 불가(묶음 무변경) ·
 * 1 = 실패(전 묶음 무변경). `--check` 는 AU-1 의미 그대로다(0 같음 · 2 어긋남 · 1 판독 실패).
 * 드라이런 파티션은 읽지도 쓰지도 않는다(R0-7 · `--dry-run` 인자는 없다).
 */

import { livePid, runningBuildPlanPid, runningRolloverPid } from '../engine/daemonPid.mjs'
import { pushSettings } from '../engine/mirror/index.mjs'
import { positionRows, regimeRow, settingsRow, strategyRows } from '../engine/mirror/map.mjs'
import { readConfig, scrubKey, select, upsert } from '../engine/mirror/rest.mjs'
import { sendText } from '../engine/notify/telegram.mjs'
import { PROJECTION_VERSION, readSyncBase, SYNC_BASE_FILE } from '../engine/sync/base.mjs'
import { canonicalHash, compareSets, configHashes, diffRow, pick, planConfig, remoteDaemonLive, syncMessage } from '../engine/sync/decide.mjs'
import { loadSettings, loadStrategies, positionsPath, readJSON, statePath, writeJSON } from '../engine/state.mjs'
import { S6_REMOVED_STRATEGY_KEYS } from './seed-strategies.mjs'

/** 원격 데몬 생존 창. PC 간 시계 차 허용폭이다 — 틀려도 방향은 "동기화 안 함"(손실 0 · R0-2 ③). */
const REMOTE_LIVE_WINDOW_MS = 10 * 60 * 1000

// ★ 모드는 **명시해야만** 한다. 인자 없는 실행은 사용 오류다 — 쓰기로 해석하면 판독만 원한 사람이
//   파일을 바꾸고, `--check` 로 조용히 접으면 동기화를 원한 사람이 됐다고 믿는다(AU-2 리뷰 `bug:`).
//   `--adopt` 는 `--sync` 뒤에만 온다(단독은 오류 · ⛔ 기본 채택 방향 없음 · R2-9).
const args = process.argv.slice(2)
const CHECK = args.length === 1 && args[0] === '--check'
const SYNC = args[0] === '--sync' && (args.length === 1 || (args.length === 3 && args[1] === '--adopt' && ['local', 'remote'].includes(args[2])))
const ADOPT = SYNC && args.length === 3 ? args[2] : null
if (!CHECK && !SYNC) {
  console.error(
    `❌ ${args.length === 0 ? '모드가 없다' : `지원하지 않는 인자: ${args.join(' ')}`} — 사용법:\n` +
      '   --check                       판독 전용 대조 (쓰기 0 · 알림 0)\n' +
      '   --sync                        동기화 (settings·strategies 양방향)\n' +
      '   --sync --adopt local|remote   첫 대면·충돌 해소 — 사람이 고른 방향만',
  )
  process.exit(1)
}

const out = (s = '') => console.log(s)
const show = (v) => (v === undefined ? '(없음)' : JSON.stringify(v))

/**
 * 텔레그램은 **이 함수로만** 나간다. `--check` 는 알림 0(R1-3). 발송 실패는 동기화 결과를 바꾸지
 * 않는다(best-effort · `sendText` 는 던지지 않는다 · 4096 절단·평문은 그쪽이 소유한다).
 */
async function alert(text) {
  if (CHECK || !text) return
  const r = await sendText(text)
  if (!r.ok && !r.skipped) console.error('⚠️ 텔레그램 발송 실패(무시 · logs/telegram.log)')
}

// ── R0-2 ① 미설정 / ④ 설정 오류 ─────────────────────────────────────────────
let cfg
try {
  cfg = readConfig()
} catch (e) {
  // ⛔ 이 사유에 '미설정' 을 넣지 마라 — 켰다고 믿는 사람의 오류를 미설정처럼 삼키는 소비자가 있다.
  const msg = `Supabase 설정 오류 — 동기화 불가: ${e.message}`
  console.error(`❌ ${msg}`)
  await alert(syncMessage({ failure: msg }))
  process.exit(1)
}
if (!cfg) {
  console.log('SYNC_UNCONFIGURED — SUPABASE_URL·SUPABASE_SERVICE_ROLE_KEY 가 비어 있어 동기화하지 않는다 (실패 아님)')
  process.exit(0)
}

// ── R0-2 ② 로컬 가동 중 — 판독 소유자는 daemonPid.mjs 하나다 ─────────────────
// 데몬·재배치·편성이 파일을 움직이는 중이면 반쯤 갱신된 상태를 재고, 쓰면 서로 덮는다.
// 커밋 직전에 한 번 더 부른다(판독과 커밋 사이에 데몬이 뜰 수 있다).
const busyList = () =>
  [
    ['데몬', livePid('daemon.pid')],
    ['재배치', runningRolloverPid()],
    ['편성', runningBuildPlanPid()],
  ].filter(([, pid]) => pid > 0)
const busy = busyList()
if (busy.length > 0) {
  console.log(`SYNC_BUSY — ${busy.map(([n, pid]) => `${n}(pid ${pid})`).join(' · ')} 가동 중 · 끝난 뒤 다시 실행하라`)
  process.exit(0)
}

const safe = (e) => scrubKey(e?.message ?? String(e), cfg.key)

/** 원격 응답은 신뢰 경계다 — 배열이 아니면 대조하지 않는다. */
async function remoteRows(table, query) {
  const rows = await select(cfg, table, query)
  if (!Array.isArray(rows)) throw new Error(`원격 ${table} 응답이 배열이 아니다: ${show(rows).slice(0, 120)}`)
  return rows
}

/** 가드·판독 단계의 실패 — 아무것도 쓰지 않았다. */
async function failEarly(msg) {
  console.error(`❌ ${msg}`)
  await alert(syncMessage({ failure: msg }))
  process.exit(1)
}

// ── R0-2 ③ 원격 데몬 생존 ────────────────────────────────────────────────────
try {
  const [hb] = await remoteRows('daemon_heartbeat', 'select=running,last_seen_at&id=eq.1')
  // 판독 불가 시각 = 살아 있음(fail-closed) — 판정 소유자는 decide.mjs::remoteDaemonLive.
  if (remoteDaemonLive(hb, Date.now(), REMOTE_LIVE_WINDOW_MS)) {
    console.log(`SYNC_REMOTE_DAEMON_LIVE — 원격 하트비트 running · last_seen_at ${hb.last_seen_at} · 다른 PC 데몬이 상태를 움직이는 중`)
    process.exit(0)
  }
} catch (e) {
  await failEarly(`원격 하트비트 판독 실패 — 동기화 불가: ${safe(e)}`)
}

let schemaVersion
try {
  const [row] = await remoteRows('schema_version', 'select=version&order=version.desc&limit=1')
  schemaVersion = row?.version
  // 투영(capital_bucket·배열 컬럼)이 버전에 따라 갈린다 — 모르는 버전으로 투영하면 거짓 차이가 난다.
  if (!Number.isInteger(schemaVersion) || schemaVersion < 1) throw new Error(`스키마 버전이 정수가 아니다: ${show(schemaVersion)}`)
} catch (e) {
  await failEarly(`원격 스키마 버전 판독 실패 — 동기화 불가: ${safe(e)}`)
}

// ── 판독: {settings + strategies} 묶음 ───────────────────────────────────────
// 실패는 여기 모은다 — 하나라도 있으면 전 묶음 무변경 · exit 1 (R0-3 ①).
const failures = []

// 원문을 **로더보다 먼저** 읽는다 — CAS(R0-4) 기준이다. 사이에 GUI 가 저장하면 원문은 옛것,
// 계획은 새것이 되어 커밋의 CAS 가 반드시 불일치로 멈춘다(안전 방향).
function readRaw(name) {
  try {
    return readJSON(statePath(name))
  } catch (e) {
    failures.push(`로컬 ${name} 판독 불가(손상 JSON): ${e.message}`)
    return undefined
  }
}
const rawSettingsFile = readRaw('settings.json')
const rawStrategiesFile = readRaw('strategies.json')
const localSettings = loadSettings()
const localStrategies = loadStrategies()
if (rawSettingsFile && !localSettings) failures.push('로컬 settings.json 판독 불가(모양 손상 또는 승계 불가)')
if (rawStrategiesFile && !localStrategies) failures.push('로컬 strategies.json 판독 불가(모양 손상)')

let remoteSettings = null
let remoteStrategies = []
let configReadError = null
try {
  const [row] = await remoteRows('settings', 'select=*&id=eq.1')
  remoteSettings = row ?? null
  remoteStrategies = await remoteRows('strategies', 'select=*')
} catch (e) {
  configReadError = new Error(`원격 settings·strategies 판독 실패: ${safe(e)}`)
  failures.push(configReadError.message)
}

const { base, note: baseNote } = readSyncBase()
const project = { settingsRow, strategyRows }
let plan = null
if (failures.length === 0) {
  try {
    plan = planConfig(
      {
        schemaVersion,
        local: { settings: localSettings, strategies: localStrategies },
        remote: { settings: remoteSettings, strategies: remoteStrategies },
        base,
        adopt: ADOPT,
        removedKeys: S6_REMOVED_STRATEGY_KEYS,
      },
      project,
    )
  } catch (e) {
    failures.push(`계획 실패: ${e.message}`)
  }
}
const actionOf = (kind, key) => plan?.items.find((i) => i.kind === kind && i.key === key)?.action ?? '-'

// ── 보고 ────────────────────────────────────────────────────────────────────
// R2-9 — 첫 대면은 **보고의 첫 줄**이 사람에게 묻는다. ⛔ 기본 채택 방향을 두지 마라.
const FIRST_ENCOUNTER_LINE = '첫 대면 — 어느 쪽을 기준으로 삼을지 정하세요: `--sync --adopt local`(이 PC) 또는 `--sync --adopt remote`(원격)'
if (plan?.firstEncounter) out(FIRST_ENCOUNTER_LINE)
out(`${CHECK ? 'SYNC_CHECK — 판독 전용 대조' : ADOPT ? `SYNC_ADOPT — ${ADOPT} 채택` : 'SYNC_RUN — 동기화'} (원격 스키마 v${schemaVersion} · 실거래 파티션만${CHECK ? ' · 쓰기 0' : ''})`)
const tally = { same: 0, diff: 0 }

/** 대상 하나. 실패는 기록하고 다음 대상으로 간다 — 보고는 계속하되 커밋은 막힌다(R0-3 ①). */
async function section(title, fn) {
  out(`\n■ ${title}`)
  try {
    await fn()
  } catch (e) {
    failures.push(`${title}: ${safe(e)}`)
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
  if (configReadError) throw configReadError
  if (!localSettings) out('  로컬 settings.json 없음')
  const notes = []
  const row = localSettings ? settingsRow(localSettings, schemaVersion, localStrategies, (m) => notes.push(m)) : null
  for (const n of notes) out(`  ⚠️ 투영: ${n}`)
  const remote = remoteSettings
  if (localSettings && !row) {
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
  count(r.same ? 'same' : 'diff')
  out(`  ${r.same ? '같음' : `다름 [${[...r.diff, ...r.localOnly].join(', ')}]`} · 결정 ${actionOf('settings', 'settings')}`)
  // 로컬에는 있는데 투영이 싣지 않는 값과 원격에만 있는 컬럼.
  const names = new Set([...Object.keys(localSettings).filter((k) => !Object.hasOwn(row, k)), ...r.remoteOnly])
  printRow(r, row, remote, [...names].sort().map((k) => [k, localSettings[k], remote[k]]))
})

// ── strategies ──────────────────────────────────────────────────────────────
await section('strategies', async () => {
  if (configReadError) throw new Error('원격 판독 실패(위와 같음)')
  if (!localStrategies) out('  로컬 strategies.json 없음')
  const cmp = compareSets(strategyRows(localStrategies), remoteStrategies, 'strategy_key')
  for (const c of cmp) {
    count(c.status)
    const act = actionOf('strategy', c.key)
    if (c.status === 'same') {
      out(`  ${c.key}: 같음`)
      continue
    }
    if (c.status !== 'diff') {
      out(`  ${c.key}: ${c.status === 'localOnly' ? '로컬에만 있음' : '원격에만 있음'} · 결정 ${act}`)
      continue
    }
    out(`  ${c.key}: 다름 [${[...c.row.diff, ...c.row.localOnly].join(', ')}] · 결정 ${act}`)
    const src = Object.values(localStrategies).find((s) => s?.strategy_key === c.key) ?? {}
    printRow(c.row, c.local, c.remote, Object.keys(src).filter((k) => !Object.hasOwn(c.local, k)).map((k) => [k, src[k]]))
  }
})

// ── positions (실거래 파티션만 · AU-3 전까지 보고만) ────────────────────────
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

await section('positions (dry_run=false · 보고만)', async () => {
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

// ── regime (원격 최신 1행 · AU-3 전까지 보고만) ─────────────────────────────
const REGIME_CARRIED = new Set(['asOfDate', 'regime', 'confidence', 'params', 'evidence'])
await section('regime (최신 1행 · 보고만)', async () => {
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

// ── 계획 요약 {settings + strategies} ────────────────────────────────────────
out('\n■ 동기화 계획 {settings + strategies}')
if (baseNote) out(`  ⚠️ ${baseNote}`)
out(`  기준 ${base ? '있음' : '없음'} · 채택 ${ADOPT ?? '없음(자동 채택 안 함)'}`)
if (plan) {
  out(`  상태 ${plan.status}`)
  // 원격 exposure 는 AU-2 push 전까지 0017 기본값(100)이다 — 로컬과 무관한 값이라 채택 판단에 쓰지 마라.
  if (plan.items.find((i) => i.kind === 'settings')?.action !== 'agree') {
    out('  ⚠️ 원격 <regime>_exposure_pct 는 AU-2 빌드가 한 번 push 하기 전까지 0017 기본값 100 이다 — 원격 쪽 값은 신뢰하지 마라')
  }
  for (const i of plan.items) if (i.action !== 'agree') out(`  · ${i.kind === 'settings' ? 'settings' : `전략 ${i.key}`}: ${i.action}`)
  for (const u of plan.unsyncable) out(`  ⛔ 동기화 불가: ${u}`)
  for (const c of plan.conflicts) out(`  ⚠️ 충돌: ${c}`)
} else {
  out('  계획 없음 — 판독 실패')
}

if (CHECK) {
  out(`\nSYNC_CHECK_DONE — 같음 ${tally.same} · 다름·한쪽 ${tally.diff} · 판독 실패 ${failures.length} (쓰기 0)`)
  process.exit(failures.length > 0 ? 1 : tally.diff > 0 ? 2 : 0)
}

// ════════════════════════════════════════════════════════════════════════════
// ── COMMIT ── 쓰기(로컬 파일 · 원격 · 기준 파일 · 알림)는 **이 아래에만** 있다.
//    `--check` 는 바로 위에서 끝났다. 순서: 로컬 전부 → 원격 → 기준(R0-3). 실패는 기준을
//    쓰지 않으므로 다음 실행이 같은 결론을 다시 낸다(멱등).
// ════════════════════════════════════════════════════════════════════════════

if (failures.length > 0) {
  out(`\nSYNC_FAILED — ${failures.join(' · ')}`)
  await alert(syncMessage({ failure: `판독 실패 ${failures.length}건 — 전 묶음 무변경`, lines: failures }))
  process.exit(1)
}

if (plan.status !== 'ok') {
  const lines = [...(plan.firstEncounter ? [FIRST_ENCOUNTER_LINE] : []), ...plan.unsyncable, ...plan.conflicts]
  out(`\nSYNC_BLOCKED — {settings + strategies} 무변경 (${plan.status})`)
  await alert(syncMessage({ blocked: plan.unsyncable.length + plan.conflicts.length, lines }))
  process.exit(2)
}

// 필드 단위 전→후 (R0-5 · §4-5 조용한 덮어쓰기 없음). 알림·stdout 이 같은 줄을 쓴다.
const localSetRow = settingsRow(localSettings, schemaVersion, localStrategies)
const localStratRows = Object.fromEntries(strategyRows(localStrategies).map((r) => [r.strategy_key, r]))
const remoteStratRows = new Map(remoteStrategies.map((r) => [r.strategy_key, r]))
const changeLines = []
function describe(label, from, to, dir) {
  if (!from) return changeLines.push(`${label}: 새로 만듦 (${dir})`)
  const d = diffRow(to, pick(from, Object.keys(to)))
  for (const k of [...d.diff, ...d.localOnly]) changeLines.push(`${label}.${k}: ${show(from[k])} → ${show(to[k])} (${dir})`)
}
for (const i of plan.items) {
  if (i.kind === 'settings' && i.action === 'pull') describe('settings', localSetRow, remoteSettings, '원격→로컬')
  if (i.kind === 'settings' && i.action === 'push') describe('settings', remoteSettings, localSetRow, '로컬→원격')
  if (i.kind === 'strategy' && i.action === 'pull') describe(`전략 ${i.key}`, localStratRows[i.key] ?? null, pick(remoteStratRows.get(i.key), Object.keys(localStratRows[i.key] ?? remoteStratRows.get(i.key))), '원격→로컬')
  if (i.kind === 'strategy' && i.action === 'push') describe(`전략 ${i.key}`, remoteStratRows.get(i.key) ?? null, localStratRows[i.key], '로컬→원격')
}
const pulls = plan.items.filter((i) => i.action === 'pull').length
const pushes = plan.items.filter((i) => i.action === 'push').length

const written = []
try {
  // R0-2 ② 재확인 — 판독과 커밋 사이에 데몬·재배치·편성이 떴으면 쓰지 않는다.
  const nowBusy = busyList()
  if (nowBusy.length > 0) throw new Error(`커밋 직전 ${nowBusy.map(([n]) => n).join('·')} 가동 감지 — 쓰지 않는다`)

  // ── 로컬 (R2-6 순서 · R0-4 CAS) ──
  const at = new Date().toISOString()
  const writes = []
  if (plan.next.strategies) writes.push(['strategies.json', rawStrategiesFile, { ...rawStrategiesFile, updatedAt: at, strategies: plan.next.strategies }])
  if (plan.next.settings) writes.push(['settings.json', rawSettingsFile, { ...rawSettingsFile, updatedAt: at, settings: plan.next.settings }])
  if (plan.order === 'settings-first') writes.reverse()
  if (writes.length > 0) {
    // CAS 는 **두 파일 모두** 첫 rename 전에 본다 — 계획이 둘 다 읽었고(닫힘 검사), 두 번째
    // 파일에서 불일치를 알면 이미 첫 파일을 바꾼 뒤다.
    // ponytail: 검사와 rename 사이 수 ms 창은 남는다(OS 파일 락 없음). GUI 저장이 그 창에
    //   들어오면 한쪽이 덮인다 — 업그레이드 경로는 GUI 저장과 공유하는 락 파일.
    for (const [name, raw] of [['settings.json', rawSettingsFile], ['strategies.json', rawStrategiesFile]]) {
      if (canonicalHash({ f: readJSON(statePath(name)) }) !== canonicalHash({ f: raw })) {
        throw new Error(`CAS 불일치 — 계획 뒤 ${name} 이 바뀌었다(GUI 저장 등) · 전 묶음 무변경`)
      }
    }
    try {
      for (const [name, , next] of writes) {
        writeJSON(statePath(name), next)
        written.push(name)
      }
    } catch (e) {
      // 두 번째 쓰기가 실패하면 첫 파일을 원문으로 되돌린다 — 묶음은 전부 아니면 무변경이다.
      for (const name of [...written].reverse()) {
        try {
          writeJSON(statePath(name), name === 'settings.json' ? rawSettingsFile : rawStrategiesFile)
          written.splice(written.indexOf(name), 1)
        } catch {
          /* 되돌리기 실패는 아래 메시지가 남은 파일 목록으로 알린다 */
        }
      }
      throw e
    }
  }

  // ── 원격 — strategies 먼저(settings 배열의 FK 대상) · settings 는 PATCH 하나로만(`Z-8`) ──
  if (plan.push.strategies.length > 0) await upsert(cfg, 'strategies', plan.push.strategies, 'strategy_key')
  if (plan.push.settings && !(await pushSettings(cfg, plan.push.settings, schemaVersion))) {
    throw new Error('settings PATCH 가 반영되지 않았다(영구 오류 또는 0행) — 기준을 쓰지 않는다')
  }

  // ── 기준 (R0-9) — 커밋 **뒤에만**. 다시 읽은 로컬로 계산한다(다음 실행의 L 과 같은 식).
  const h = configHashes({ schemaVersion, settings: loadSettings(), strategies: loadStrategies() }, project)
  writeJSON(statePath(SYNC_BASE_FILE), { projectionVersion: PROJECTION_VERSION, settings: h.settings, strategies: h.strategies })
} catch (e) {
  const reason = `${safe(e)}${written.length > 0 ? ` · 로컬 반영됨: ${written.join(', ')}` : ''}`
  out(`\nSYNC_FAILED — ${reason}`)
  for (const l of changeLines) out(`  ${l}`)
  await alert(syncMessage({ pulls, pushes, failure: reason, lines: changeLines }))
  process.exit(1)
}

out(`\nSYNC_DONE — 원격→로컬 ${pulls} · 로컬→원격 ${pushes} · 기준 갱신`)
for (const l of changeLines) out(`  ${l}`)
await alert(syncMessage({ pulls, pushes, lines: changeLines }))
process.exit(0)
