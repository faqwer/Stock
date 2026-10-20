#!/usr/bin/env node
/**
 * 상태 동기화 — 로컬 `state/` ↔ Supabase (스펙 `AU` · docs/WORK-2026-09-25-au-bidirectional-sync.md)
 *
 *   node --env-file=.env scripts/sync-state.mjs --check                 # 판독 전용 대조 (쓰기 0 · 알림 0 · KIS 0)
 *   node --env-file=.env scripts/sync-state.mjs --sync                  # 동기화 (settings·strategies·positions·regime·factor 양방향)
 *   node --env-file=.env scripts/sync-state.mjs --sync --adopt local    # 첫 대면·충돌 해소 — 사람이 고른 방향만
 *   node --env-file=.env scripts/sync-state.mjs --sync --adopt remote
 *   (인자 없음 = 사용 오류 · exit 1)
 *
 * **묶음은 넷이다(R0-3)** — {settings + strategies}(`AU-2` · 기준 파일 `state/sync-base.json` R0-9) ·
 * {positions}(`AU-3` · 실거래 파티션만 · KIS 잔고 1회 중재 · 재배치 락 안에서만 쓴다) · {regime}(`AU-3`) ·
 * {factor}(`AU-5` · 코어 팩터 스냅샷 + 소비 표식 · 원격 테이블 `factor_snapshot` 은 이 스크립트만 쓴다).
 * 충돌·동기화 불가는 **그 묶음만** 무변경(exit 2) · 실패는 **전 묶음** 무변경(exit 1). 유일한 예외는
 * {factor} 충돌에서도 소비 표식 overlay 를 로컬에 얹는 것(R5-5 · 안전 축).
 * `--adopt` 는 {settings + strategies} 에만 걸린다 — 포지션·국면·팩터는 병합 규칙이 해소한다(R2-8).
 *
 * 구조가 규칙이다: **판독 → 계획(`engine/sync/decide.mjs` · 순수) → 보고 → `--check` 면 여기서 끝 →
 * 커밋.** 쓰기 호출(로컬·원격·기준·알림)과 KIS 호출은 전부 맨 아래 `COMMIT` 구간에만 있다 —
 * `--check` 가 그 구간에 도달하지 못함을 `G-AU1 ⓐ`·`G-AU2` 가 잰다.
 *
 * ⛔ **채택 방향을 스크립트가 정하지 않는다 (R2-9).** 기준이 없는 첫 대면에서 로컬≠원격이면
 * 아무것도 쓰지 않고 차이를 보고한 뒤 exit 2 로 끝난다. `--adopt` 는 사람이 고를 때만 쓴다.
 *
 * 선행 가드 순서가 규칙이다(R0-2): 미설정 → 로컬 가동 중 → 원격 데몬 생존. 셋 다 exit 0 이고
 * 구분은 stdout 마커가 한다(⛔ exit code 하나로 미설정을 가르지 않는다 · `G-TG10` 승계).
 *
 * 종료 코드(R0-6): 0 = 완료(무변경·미설정·BUSY 포함) · 2 = 충돌·동기화 불가(그 묶음만 무변경) ·
 * 1 = 실패(전 묶음 무변경). `--check` 는 AU-1 의미 그대로다(0 같음 · 2 어긋남 · 1 판독 실패).
 * 드라이런 파티션은 읽지도 쓰지도 않는다(R0-7 · `--dry-run` 인자는 없다).
 *
 * `--sync` 는 결과를 `state/sync-last.json` 에 남긴다(R4-3 · GUI 배지 원천 · 관측 전용 — 판정 입력이 아니다).
 * 스키마·값의 뜻은 아래 `recordLast` 가 소유한다.
 */

import { unlinkSync } from 'node:fs'

import { acquireRolloverLock, livePid, runningBuildPlanPid, runningRolloverPid } from '../engine/daemonPid.mjs'
import { getBalance } from '../engine/kis/balance.mjs'
import { pushSettings } from '../engine/mirror/index.mjs'
import { positionRows, regimeRow, settingsRow, staleTickerFilter, strategyRows } from '../engine/mirror/map.mjs'
import { readConfig, remove, scrubKey, select, upsert } from '../engine/mirror/rest.mjs'
import { sendText } from '../engine/notify/telegram.mjs'
import { PROJECTION_VERSION, readSyncBase, SYNC_BASE_FILE, SYNC_COMMIT_BUDGET_MS, SYNC_PARENT_TIMEOUT_MS } from '../engine/sync/base.mjs'
import {
  canonicalHash,
  compareSets,
  configHashes,
  diffRow,
  pick,
  FACTOR_SYNC_SCHEMA,
  planConfig,
  planFactor,
  planPositions,
  planRegime,
  remoteDaemonLive,
  SYNC_DOC_SCHEMA,
  syncMessage,
} from '../engine/sync/decide.mjs'
import { loadSettings, loadStrategies, positionsPath, readJSON, statePath, writeJSON } from '../engine/state.mjs'
import { kstParts } from '../engine/calendar.mjs'
import { factorsLatestPath } from './core-monthly.mjs'
import { S6_REMOVED_STRATEGY_KEYS } from './seed-strategies.mjs'

/** 원격 데몬 생존 창. PC 간 시계 차 허용폭이다 — 틀려도 방향은 "동기화 안 함"(손실 0 · R0-2 ③). */
const REMOTE_LIVE_WINDOW_MS = 10 * 60 * 1000

/**
 * 첫 쓰기 전 시간 예산(ms). env `SYNC_COMMIT_BUDGET_MS` 는 **줄이는 방향만** 받는다(게이트의 예산 0 주입용) —
 * 늘리면 부모 kill 과의 관계(`engine/sync/base.mjs`)가 깨지므로 그 이상·비정수는 기본값이다.
 */
const COMMIT_BUDGET_MS = (() => {
  const raw = process.env.SYNC_COMMIT_BUDGET_MS
  const v = Number(raw)
  return raw !== undefined && raw.trim() !== '' && Number.isInteger(v) && v >= 0 && v <= SYNC_COMMIT_BUDGET_MS ? v : SYNC_COMMIT_BUDGET_MS
})()

/** GUI 배지 원천 파일 이름(R4-3). 쓰는 주체는 `recordLast` 하나다. */
const SYNC_LAST_FILE = 'sync-last.json'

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
      '   --check                       판독 전용 대조 (쓰기 0 · 알림 0 · KIS 0)\n' +
      '   --sync                        동기화 (settings·strategies·positions·regime·factor 양방향)\n' +
      '   --sync --adopt local|remote   첫 대면·충돌 해소 — 사람이 고른 방향만 (settings·strategies)',
  )
  process.exit(1)
}

// 보고 줄은 stdout 과 함께 `report` 에도 모은다 — sync-last.json 의 차이 보고(R4-5)는 **stdout 과 같은 줄**이다
// (보고를 두 번 만들면 화면이 보여 준 차이와 스크립트가 잰 차이가 갈라진다).
const report = []
const out = (s = '') => {
  console.log(s)
  report.push(...String(s).split('\n').filter((l) => l.trim() !== ''))
}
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
  recordLast('failed', msg)
  // 후보 BK — 텔레그램 원인은 분류 문구만 · 원문은 위 로그·sync-last 가 소유한다.
  await alert(syncMessage({ failure: 'Supabase 설정 오류 — 동기화 불가' }))
  process.exit(1)
}
if (!cfg) {
  console.log('SYNC_UNCONFIGURED — SUPABASE_URL·SUPABASE_SERVICE_ROLE_KEY 가 비어 있어 동기화하지 않는다 (실패 아님)')
  recordLast('unconfigured', 'Supabase 미설정 — 동기화하지 않는다 (실패 아님)')
  process.exit(0)
}

// ── R0-2 ② 로컬 가동 중 — 판독 소유자는 daemonPid.mjs 하나다 ─────────────────
// 데몬·재배치·편성이 파일을 움직이는 중이면 반쯤 갱신된 상태를 재고, 쓰면 서로 덮는다.
// 커밋 직전에 한 번 더 부른다(판독과 커밋 사이에 데몬이 뜰 수 있다). 그때는 이 프로세스가 쥔
// 재배치 락(R3-9)이 자기 자신으로 보이므로 자기 pid 는 빼고 본다.
const busyList = () =>
  [
    ['데몬', livePid('daemon.pid')],
    ['재배치', runningRolloverPid()],
    ['편성', runningBuildPlanPid()],
  ].filter(([, pid]) => pid > 0 && pid !== process.pid)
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

/**
 * 가드·판독 단계의 실패 — 아무것도 쓰지 않았다. `label` 은 텔레그램 원인(사람 말 분류 · 후보 BK §4.3) —
 * `msg` 원문(경로·URL·예외)은 콘솔·sync-last 로만 간다.
 */
async function failEarly(msg, label) {
  console.error(`❌ ${msg}`)
  recordLast('failed', msg)
  await alert(syncMessage({ failure: label }))
  process.exit(1)
}

// ── R0-2 ③ 원격 데몬 생존 ────────────────────────────────────────────────────
try {
  const [hb] = await remoteRows('daemon_heartbeat', 'select=running,last_seen_at&id=eq.1')
  // 판독 불가 시각 = 살아 있음(fail-closed) — 판정 소유자는 decide.mjs::remoteDaemonLive.
  if (remoteDaemonLive(hb, Date.now(), REMOTE_LIVE_WINDOW_MS)) {
    const msg = `SYNC_REMOTE_DAEMON_LIVE — 원격 하트비트 running · last_seen_at ${hb.last_seen_at} · 다른 PC 데몬이 상태를 움직이는 중`
    console.log(msg)
    recordLast('remote-live', msg)
    process.exit(0)
  }
} catch (e) {
  await failEarly(`원격 하트비트 판독 실패 — 동기화 불가: ${safe(e)}`, '원격 하트비트 판독 실패 — 동기화 불가')
}

let schemaVersion
try {
  const [row] = await remoteRows('schema_version', 'select=version&order=version.desc&limit=1')
  schemaVersion = row?.version
  // 투영(capital_bucket·배열 컬럼·doc)이 버전에 따라 갈린다 — 모르는 버전으로 투영하면 거짓 차이가 난다.
  if (!Number.isInteger(schemaVersion) || schemaVersion < 1) throw new Error(`스키마 버전이 정수가 아니다: ${show(schemaVersion)}`)
} catch (e) {
  await failEarly(`원격 스키마 버전 판독 실패 — 동기화 불가: ${safe(e)}`, '원격 스키마 버전 판독 실패 — 동기화 불가')
}

// ── 판독: 로컬 원문 전부 → 원격 전부 ─────────────────────────────────────────
// 실패는 여기 모은다 — 하나라도 있으면 전 묶음 무변경 · exit 1 (R0-3 ①).
const failures = []

// 원문을 **로더·원격 판독보다 먼저** 읽는다 — CAS(R0-4) 기준이다. 사이에 GUI·데몬이 저장하면
// 원문은 옛것, 계획은 새것이 되어 커밋의 CAS 가 반드시 불일치로 멈춘다(안전 방향).
// 부재는 null(= 빈 상태) · 손상은 undefined(= 실패).
const SETTINGS_FILE = statePath('settings.json')
const STRATEGIES_FILE = statePath('strategies.json')
const POSITIONS_FILE = positionsPath(false) // R0-7·R3-12 — 실거래 파티션만. 드라이런 파일은 열지 않는다.
const REGIME_FILE = statePath('regime.json')
// 경로 소유자는 core-monthly.mjs 하나다(R5-6 · ⛔ 사본 금지). 판독은 `readFactorSnapshot` 이 아니라 readRaw 다 —
// 그 함수는 손상을 null(= 없음)로 접어 원격 문서가 손상 파일을 조용히 덮게 만든다(R0-3 ① 손상 = 실패).
const FACTOR_FILE = factorsLatestPath()
function readRaw(path, label) {
  try {
    return readJSON(path)
  } catch (e) {
    failures.push(`로컬 ${label} 판독 불가(손상 JSON): ${e.message}`)
    return undefined
  }
}
const rawSettingsFile = readRaw(SETTINGS_FILE, 'settings.json')
const rawStrategiesFile = readRaw(STRATEGIES_FILE, 'strategies.json')
const rawPositionsFile = readRaw(POSITIONS_FILE, 'positions.json')
const rawRegimeFile = readRaw(REGIME_FILE, 'regime.json')
const rawFactorFile = readRaw(FACTOR_FILE, '팩터 스냅샷')
const localSettings = loadSettings()
const localStrategies = loadStrategies()
if (rawSettingsFile && !localSettings) failures.push('로컬 settings.json 판독 불가(모양 손상 또는 승계 불가)')
if (rawStrategiesFile && !localStrategies) failures.push('로컬 strategies.json 판독 불가(모양 손상)')
// 파일 부재 = 이 PC 가 추적 중인 보유가 없다(새 PC). 추가는 KIS·원격 증거가 모두 있을 때만 일어나고
// 제거할 대상도 없으니 부재를 빈 목록으로 읽어도 지어내는 것이 없다. ⛔ **손상은 빈 목록으로 접지 않는다** — 실패다.
let localPositions = []
if (rawPositionsFile) {
  if (Array.isArray(rawPositionsFile.positions)) localPositions = rawPositionsFile.positions
  else failures.push('로컬 positions.json 에 positions 배열이 없다(손상)')
}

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

let remotePositions = []
let remoteRegime = null
let stateReadError = null
try {
  remotePositions = await remoteRows('positions', 'select=*&dry_run=eq.false')
  // 파티션을 질의에만 맡기지 않는다 — 다른 파티션 행이 섞이면 드라이런 손절선을 실거래로 읽는다.
  const foreign = remotePositions.filter((r) => r?.dry_run !== false)
  if (foreign.length > 0) throw new Error(`원격 응답에 dry_run=false 가 아닌 행 ${foreign.length}건`)
  ;[remoteRegime = null] = await remoteRows('regime', 'select=*&order=trade_date.desc&limit=1')
} catch (e) {
  stateReadError = new Error(`원격 positions·regime 판독 실패: ${safe(e)}`)
  failures.push(stateReadError.message)
}

const { base, note: baseNote } = readSyncBase()
const project = { settingsRow, strategyRows }
let plan = null
let posPlan = null
// 0023 미적용 원격은 테이블이 없다 — 질의하면 404 가 **전 묶음 실패**로 번진다. 질의하지 않고 계획이
// {factor} 만 unsyncable 로 둔다(AU-3 의 0022 미적용과 같은 결 · 새 빌드 데몬이 한 번 떠 0023 을 적용하면 풀린다).
let remoteFactor = null
if (schemaVersion >= FACTOR_SYNC_SCHEMA) {
  try {
    ;[remoteFactor = null] = await remoteRows('factor_snapshot', 'select=month_key,doc&order=month_key.desc&limit=1')
  } catch (e) {
    failures.push(`원격 factor_snapshot 판독 실패: ${safe(e)}`)
  }
}

let regPlan = null
let facPlan = null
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
    // 포지션 1차 계획은 KIS 없이 — 중재(2차)는 `--sync` 의 COMMIT 구간에서만(--check 는 KIS 0 · R1-3).
    posPlan = planPositions({ schemaVersion, local: localPositions, remote: remotePositions, broker: null })
    regPlan = planRegime({ schemaVersion, local: rawRegimeFile, remote: remoteRegime }, { regimeRow })
    facPlan = planFactor({ schemaVersion, local: rawFactorFile, remote: remoteFactor })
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
const cfgReportFrom = report.length // {settings + strategies} 차이 보고의 시작(R4-5 · sync-last.json)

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
  const cmp = compareSets(strategyRows(localStrategies, schemaVersion), remoteStrategies, 'strategy_key')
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

const cfgReportTo = report.length

// ── positions (실거래 파티션만) ──────────────────────────────────────────────
// 투영이 행 컬럼으로 싣는 로컬 필드. 0022 미만이면 나머지는 원격에 없다(§1 #4) — "같음" 으로 접지 않고
// 비교 불가로 적는다. 0022 이상이면 `doc` 이 전부 싣는다.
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
  if (stateReadError) throw new Error('원격 판독 실패(아래 계획 참조)')
  if (!rawPositionsFile) out('  로컬 positions.json 없음')
  const byTicker = new Map(localPositions.filter((p) => p?.ticker).map((p) => [String(p.ticker), p]))
  out(`  로컬 ${localPositions.length}건 · 원격 ${remotePositions.length}건`)
  let cmp
  try {
    cmp = compareSets(positionRows({ positions: localPositions }, false, schemaVersion), remotePositions, 'ticker')
  } catch (e) {
    // 같은 티커 2건 등 — 티커 단위 보고만 못 할 뿐 판정은 계획(planPositions)이 한다.
    count('diff')
    out(`  ⚠️ 티커 단위 대조 불가 — ${e.message}`)
    return
  }
  for (const c of cmp) {
    count(c.status)
    // 손절선은 상태와 무관하게 늘 보인다(R1-2) — 다른 PC 가 아침에 받아 갈 값이 이것이다.
    const stop = `손절 로컬 ${show(c.local?.stop_loss)} · 원격 ${show(c.remote?.stop_loss)}`
    const label = { same: '같음', diff: '다름', localOnly: '로컬에만 있음', remoteOnly: '원격에만 있음' }[c.status]
    const fields = c.status === 'diff' ? ` [${[...c.row.diff, ...c.row.localOnly].join(', ')}]` : ''
    out(`  ${c.key}: ${label}${fields} · ${stop}`)
    if (c.row) printRow(c.row, c.local, c.remote)
    const p = byTicker.get(c.key)
    if (p && c.remote && schemaVersion < SYNC_DOC_SCHEMA) printRow(null, {}, {}, positionUncarried(p))
  }
})

// ── regime (원격 최신 1행) ───────────────────────────────────────────────────
await section('regime (최신 1행)', async () => {
  if (stateReadError) throw new Error('원격 판독 실패(아래 계획 참조)')
  const carried = new Set(['asOfDate', 'regime', 'confidence', 'params', 'evidence', ...(schemaVersion >= SYNC_DOC_SCHEMA ? ['hysteresisBase'] : [])])
  const local = rawRegimeFile
  const row = local ? regimeRow(local, schemaVersion) : null
  const remote = remoteRegime
  if (local && !row) {
    // 판정은 계획(planRegime)이 한다 — 여기서 던지면 다른 묶음까지 실패로 끌려간다.
    count('diff')
    out('  ⚠️ 로컬 regime.json 투영 불가(asOfDate·regime 누락)')
    return
  }
  if (!row || !remote) {
    count(row || remote ? 'diff' : 'same')
    out(`  ${!row && !remote ? '양쪽 없음' : row ? `로컬에만 있음 (${row.trade_date})` : `원격에만 있음 (${remote.trade_date})`}`)
    return
  }
  const r = diffRow(row, remote)
  count(r.same ? 'same' : 'diff')
  out(`  로컬 ${row.trade_date} ${row.regime} · 원격 ${remote.trade_date} ${remote.regime} · ${r.same ? '같음' : `다름 [${[...r.diff, ...r.localOnly].join(', ')}]`}`)
  printRow(r, row, remote, Object.keys(local).filter((k) => !carried.has(k)).map((k) => [k, local[k]]))
})

// ── factor_snapshot (코어 팩터 스냅샷 · 원격 최신 1행) ─────────────────────────
await section('factor_snapshot (최신 1행)', async () => {
  const gen = (d) => `${d.monthKey ?? '?'}·${d.coreScoring?.asOfDate ?? '?'} · 소비 ${show(d.consumedOnDate ?? null)}`
  const local = rawFactorFile
  const remote = remoteFactor?.doc ?? null
  if (!(schemaVersion >= FACTOR_SYNC_SCHEMA)) {
    count(local ? 'diff' : 'same')
    out(`  원격 테이블 없음(v${schemaVersion} < ${FACTOR_SYNC_SCHEMA})${local ? ` · 로컬 ${gen(local)}` : ' · 로컬 없음'}`)
    return
  }
  if (!local || !remote) {
    count(local || remote ? 'diff' : 'same')
    out(`  ${!local && !remote ? '양쪽 없음' : local ? `로컬에만 있음 (${gen(local)})` : `원격에만 있음 (${gen(remote)})`}`)
    return
  }
  const same = canonicalHash(local) === canonicalHash(remote)
  count(same ? 'same' : 'diff')
  out(`  로컬 ${gen(local)} · 원격 ${gen(remote)} · ${same ? '같음' : '다름'}`)
})

// ── 계획 요약 ────────────────────────────────────────────────────────────────
const cfgPlanFrom = report.length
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
const cfgPlanTo = report.length
out('\n■ 동기화 계획 {positions}')
if (posPlan) {
  out(`  상태 ${posPlan.status === 'need-broker' ? 'KIS 잔고 중재 대기 — --sync 에서 1회 조회한다(--check 는 KIS 0)' : posPlan.status}`)
  for (const u of posPlan.unsyncable) out(`  ⛔ 동기화 불가: ${u}`)
  for (const c of posPlan.conflicts) out(`  ⚠️ 충돌: ${c}`)
} else {
  out('  계획 없음 — 판독 실패')
}
out('\n■ 동기화 계획 {regime}')
if (regPlan) {
  out(`  상태 ${regPlan.status} · ${regPlan.action}${regPlan.line ? ` — ${regPlan.line}` : ''}`)
  for (const u of regPlan.reasons) out(`  ${regPlan.status === 'conflict' ? '⚠️ 충돌' : '⛔ 동기화 불가'}: ${u}`)
} else {
  out('  계획 없음 — 판독 실패')
}

out('\n■ 동기화 계획 {factor}')
if (facPlan) {
  out(`  상태 ${facPlan.status}${facPlan.line ? ` — ${facPlan.line}` : ''}`)
  if (facPlan.overlayLine) out(`  ${facPlan.overlayLine}`)
  for (const u of facPlan.reasons) out(`  ${facPlan.status === 'conflict' ? '⚠️ 충돌' : '⛔ 동기화 불가'}: ${u}`)
} else {
  out('  계획 없음 — 판독 실패')
}

if (CHECK) {
  out(`\nSYNC_CHECK_DONE — 같음 ${tally.same} · 다름·한쪽 ${tally.diff} · 판독 실패 ${failures.length} (쓰기 0)`)
  process.exit(failures.length > 0 ? 1 : tally.diff > 0 ? 2 : 0)
}

// ════════════════════════════════════════════════════════════════════════════
// ── COMMIT ── 쓰기(로컬 파일 · 원격 · 기준 파일 · 알림)와 KIS 호출은 **이 아래에만** 있다.
//    `--check` 는 바로 위에서 끝났다. 순서: KIS 중재 → 로컬 전부 → 원격 → 기준(R0-3). 실패는
//    기준을 쓰지 않으므로 다음 실행이 같은 결론을 다시 낸다(멱등).
// ════════════════════════════════════════════════════════════════════════════

/**
 * GUI 배지 원천 `state/sync-last.json` (R4-3). **관측 전용** — ⛔ 어떤 판정도 이 파일을 입력으로 읽지 마라.
 *
 *   { date: KST 'YYYY-MM-DD', at: ISO, result, summary: string, conflicts: string[], adoptable: boolean }
 *
 *   result          exit  뜻
 *   'synced'         0    전 묶음 처리 · 변경 1건 이상(원격→로컬 또는 로컬→원격)
 *   'unchanged'      0    전 묶음 처리 · 변경 0건
 *   'conflict'       2    충돌·동기화 불가·첫 대면이 1묶음 이상 — 그 묶음만 무변경(나머지는 적용됐을 수 있다)
 *   'unconfigured'   0    Supabase 미설정(`SYNC_UNCONFIGURED` · 실패 아님 · 불변식 8)
 *   'remote-live'    0    다른 PC 데몬이 살아 있어 건너뜀(`SYNC_REMOTE_DAEMON_LIVE`)
 *   'failed'         1    실패 — 전 묶음 무변경(설정 오류·원격 판독·KIS·CAS·원격 쓰기 등 · 사유는 summary)
 *
 * `conflicts` 는 'conflict' 일 때만 채운다 — 사유 줄 전부 + {settings + strategies} 가 막혔으면 stdout 과 같은
 * 필드 단위 차이 보고(R2-9 · R4-5). `adoptable` 은 `--sync --adopt local|remote` 가 풀 수 있는 충돌이 있을 때만 true.
 *
 * 쓰지 않는 경우: `--check`(R1-3 파일 0개) · 로컬 가동 중 `SYNC_BUSY`(§4-6 0바이트) · 사용 오류. 그날 파일이
 * 없으면 배지가 "오늘 동기화 없음" 으로 보인다(사실 그대로다).
 * 쓰기 실패는 동기화 결과·exit code 를 바꾸지 않는다 — 결과의 소유자는 exit code·stdout 이고 이 파일은 사본이다.
 * 가드 단계(COMMIT 구간 앞)에서도 불리므로 첫 문장이 CHECK 가드다(`G-AU4`).
 */
function recordLast(result, summary, { conflicts = [], adoptable = false } = {}) {
  if (CHECK) return
  try {
    const now = new Date()
    writeJSON(statePath(SYNC_LAST_FILE), { date: kstParts(now).isoDate, at: now.toISOString(), result, summary, conflicts, adoptable })
  } catch (e) {
    console.error(`⚠️ ${SYNC_LAST_FILE} 기록 실패(무시 · 동기화 결과와 무관): ${e.message}`)
  }
}

if (failures.length > 0) {
  out(`\nSYNC_FAILED — ${failures.join(' · ')}`)
  recordLast('failed', `판독 실패 ${failures.length}건 — 전 묶음 무변경: ${failures.join(' · ')}`)
  // 후보 BK — 실패 줄(failures)은 원 예외를 싣는다 — 본문은 건수만 · 상세는 위 로그·sync-last.
  await alert(syncMessage({ failure: `판독 실패 ${failures.length}건 — 전 묶음 무변경` }))
  process.exit(1)
}

// ── KIS 잔고 중재 (R3-7) — 1회. 실패·연속조회 미완은 **전 묶음 무변경**(R0-3 ① · G-AU3 ⓖ).
// ⛔ 조회 실패를 "보유 0건" 으로 접지 마라 — 그 순간 로컬 포지션이 "다른 PC 에서 청산됨" 으로 지워진다.
if (posPlan.status === 'need-broker') {
  try {
    // avgPrice(= KIS `pchs_avg_pric`)는 원격 문서 평단 대조의 원천이다(R3-6 · 같은 응답이라 KIS 호출 증가 0).
    const broker = (await getBalance()).positions.map((b) => ({ ticker: b.ticker, qty: b.qty, lastPrice: b.lastPrice, avgPrice: b.avgPrice }))
    posPlan = planPositions({ schemaVersion, local: localPositions, remote: remotePositions, broker })
  } catch (e) {
    const msg = `KIS 잔고 중재 실패 — 전 묶음 무변경: ${safe(e)}`
    out(`\nSYNC_FAILED — ${msg}`)
    recordLast('failed', msg)
    await alert(syncMessage({ failure: 'KIS 잔고 중재 실패 — 전 묶음 무변경' }))
    process.exit(1)
  }
}

// ── 묶음별 판정 — 충돌·동기화 불가는 그 묶음만 무변경(R0-3 ②)
const cfgOk = plan.status === 'ok'
const posOk = posPlan.status === 'ok'
const regOk = regPlan.status === 'ok'
const facOk = facPlan.status === 'ok'
const blockedLines = []
// 알림 머리의 "충돌 N" 은 사유 건수다 — 첫 대면 안내 줄은 사유가 아니다.
const blockedCount =
  (cfgOk ? 0 : plan.unsyncable.length + plan.conflicts.length) +
  (posOk ? 0 : posPlan.unsyncable.length + posPlan.conflicts.length) +
  (regOk ? 0 : regPlan.reasons.length) +
  (facOk ? 0 : facPlan.reasons.length)
// 포지션 사유가 맨 앞이다 — 즉시 청산 유도 차단(R3-6)이 알림에서 가장 먼저 보여야 한다(R0-5).
if (!posOk) {
  out(`\nSYNC_BLOCKED — {positions} 무변경 (${posPlan.status})`)
  blockedLines.push(...posPlan.unsyncable, ...posPlan.conflicts)
}
if (!cfgOk) {
  out(`\nSYNC_BLOCKED — {settings + strategies} 무변경 (${plan.status})`)
  blockedLines.push(...(plan.firstEncounter ? [FIRST_ENCOUNTER_LINE] : []), ...plan.unsyncable, ...plan.conflicts)
}
if (!regOk) {
  out(`\nSYNC_BLOCKED — {regime} 무변경 (${regPlan.status})`)
  blockedLines.push(...regPlan.reasons)
}
if (!facOk) {
  out(`\nSYNC_BLOCKED — {factor} 무변경 (${facPlan.status})${facPlan.localNext ? ' · 소비 표식 overlay 만 로컬 적용(R5-5)' : ''}`)
  blockedLines.push(...facPlan.reasons)
}
for (const l of blockedLines) out(`  ${l}`)

// 필드 단위 전→후 (R0-5 · §4-5 조용한 덮어쓰기 없음). 알림·stdout 이 같은 줄을 쓴다.
const changeLines = []
function describe(label, from, to, dir) {
  if (!from) return changeLines.push(`${label}: 새로 만듦 (${dir})`)
  const d = diffRow(to, pick(from, Object.keys(to)))
  for (const k of [...d.diff, ...d.localOnly]) changeLines.push(`${label}.${k}: ${show(from[k])} → ${show(to[k])} (${dir})`)
}
let pulls = 0
let pushes = 0
if (cfgOk) {
  const localSetRow = settingsRow(localSettings, schemaVersion, localStrategies)
  const localStratRows = Object.fromEntries(strategyRows(localStrategies, schemaVersion).map((r) => [r.strategy_key, r]))
  const remoteStratRows = new Map(remoteStrategies.map((r) => [r.strategy_key, r]))
  for (const i of plan.items) {
    if (i.kind === 'settings' && i.action === 'pull') describe('settings', localSetRow, remoteSettings, '원격→로컬')
    if (i.kind === 'settings' && i.action === 'push') describe('settings', remoteSettings, localSetRow, '로컬→원격')
    if (i.kind === 'strategy' && i.action === 'pull') describe(`전략 ${i.key}`, localStratRows[i.key] ?? null, pick(remoteStratRows.get(i.key), Object.keys(localStratRows[i.key] ?? remoteStratRows.get(i.key))), '원격→로컬')
    if (i.kind === 'strategy' && i.action === 'push') describe(`전략 ${i.key}`, remoteStratRows.get(i.key) ?? null, localStratRows[i.key], '로컬→원격')
  }
  pulls += plan.items.filter((i) => i.action === 'pull').length
  pushes += plan.items.filter((i) => i.action === 'push').length
}
// 맨 앞 줄 순서(R0-5): 원격 eodExit 예약(받는 순간 다음 정규장 첫 tick 에 전량 청산 · 2026-09-29 사용자 판정) →
// 손절선 상향. 둘 다 "무엇이 곧 팔리는가/덜 팔리는가" 라 필드 변경 줄보다 앞이다.
const stopLines = posOk ? [...posPlan.notices, ...posPlan.stopRaises] : []
// 코어 소비 표식이 바뀐 줄도 앞이다(R5-4) — "이번 달 코어를 다시 사는가" 가 그 값 하나로 갈린다.
// 충돌 묶음에서도 로컬에 얹히므로(R5-5) localNext 가 있으면 싣는다.
const factorFront = facPlan.overlayLine && (facOk || facPlan.localNext) ? [facPlan.overlayLine] : []
if (posOk) {
  changeLines.push(...posPlan.changes.map((l) => `포지션 ${l}`))
  pulls += posPlan.pulls
  pushes += posPlan.pushes
}
if (regOk && regPlan.action !== 'none') {
  changeLines.push(regPlan.line)
  if (regPlan.action === 'pull') pulls += 1
  else pushes += 1
}
// R5-5 — 충돌이어도 localNext(소비 overlay) 는 로컬 변경이다 · pushDoc 는 ok 에서만 나간다.
if (facPlan.localNext) pulls += 1
if (facOk && facPlan.pushDoc) pushes += 1
if (facOk && facPlan.line) changeLines.push(facPlan.line)

// ── 시간 예산 (AU-4 리뷰) — **첫 쓰기 직전**(KIS 중재 뒤 · 락·로컬 rename·원격 쓰기 앞). 부모가 90초에 죽이는데
//    그 kill 이 쓰기 도중에 떨어지면 로컬만 바뀌고 알림·배지가 없거나(§4-5) 두 rename 사이에서 끊긴다(§4-4).
//    넘었으면 아무것도 쓰지 않고 실패한다 — 기준 파일을 안 쓰므로 다음 실행이 같은 결론을 다시 낸다(R0-3).
//    `performance.now()` = 프로세스 시작부터의 경과(부모 타이머와 같은 기점 · 벽시계 조정 무관).
const elapsedMs = Math.round(performance.now())
if (elapsedMs > COMMIT_BUDGET_MS) {
  const msg = `시간 예산 초과 — 경과 ${elapsedMs}ms > ${COMMIT_BUDGET_MS}ms(부모 상한 ${SYNC_PARENT_TIMEOUT_MS}ms) · 쓰기 전에 멈춘다 · 전 묶음 무변경`
  out(`\nSYNC_FAILED — ${msg}`)
  recordLast('failed', msg)
  await alert(syncMessage({ failure: '시간 예산 초과 — 쓰기 전에 멈춤 · 전 묶음 무변경' }))
  process.exit(1)
}

const written = []
const rawOf = new Map([
  [SETTINGS_FILE, rawSettingsFile],
  [STRATEGIES_FILE, rawStrategiesFile],
  [POSITIONS_FILE, rawPositionsFile],
  [REGIME_FILE, rawRegimeFile],
  [FACTOR_FILE, rawFactorFile],
])
try {
  const at = new Date().toISOString()
  const writes = [] // [경로, 새 내용]
  if (cfgOk) {
    const cw = []
    if (plan.next.strategies) cw.push([STRATEGIES_FILE, { ...rawStrategiesFile, updatedAt: at, strategies: plan.next.strategies }])
    if (plan.next.settings) cw.push([SETTINGS_FILE, { ...rawSettingsFile, updatedAt: at, settings: plan.next.settings }])
    if (plan.order === 'settings-first') cw.reverse()
    writes.push(...cw)
  }
  const positionsWrite = posOk && posPlan.next !== null
  if (positionsWrite) writes.push([POSITIONS_FILE, { ...(rawPositionsFile ?? {}), updatedAt: at, positions: posPlan.next }])
  if (regOk && regPlan.action === 'pull') writes.push([REGIME_FILE, regPlan.pullDoc])
  // ok 면 채택 문서 전체 · conflict 면 로컬 원문 + consumedOnDate 만(R5-5). unsyncable 은 계획이 null 로 둔다.
  if (facPlan.localNext) writes.push([FACTOR_FILE, facPlan.localNext])

  // R3-9 — 포지션을 쓰는 실행은 재배치 락을 **먼저** 쥔다(write-then-check · 데몬은 이 락을 보고
  // 기동을 거부한다). ⛔ 새 락 파일을 만들지 마라 — 판독 소유자는 daemonPid.mjs 하나다.
  // 다른 재배치가 쥐고 있으면 던진다 → 실패 · 아무것도 안 썼다.
  const releaseLock = positionsWrite ? acquireRolloverLock() : null

  // R0-2 ② 재확인 — 판독과 커밋 사이에 데몬·재배치·편성이 떴으면 쓰지 않는다(락을 쥔 **뒤**에 본다).
  const nowBusy = busyList()
  if (nowBusy.length > 0) throw new Error(`커밋 직전 ${nowBusy.map(([n]) => n).join('·')} 가동 감지 — 쓰지 않는다`)

  // ── 로컬 (R2-6 순서 · R0-4 CAS)
  if (writes.length > 0) {
    // CAS 는 **네 파일 모두** 첫 rename 전에 본다 — 계획이 전부 읽었고, 두 번째 파일에서 불일치를
    // 알면 이미 첫 파일을 바꾼 뒤다.
    // ponytail: 검사와 rename 사이 수 ms 창은 남는다(OS 파일 락 없음). GUI 저장이 그 창에
    //   들어오면 한쪽이 덮인다 — 업그레이드 경로는 GUI 저장과 공유하는 락 파일.
    for (const [path, raw] of rawOf) {
      if (canonicalHash({ f: readJSON(path) }) !== canonicalHash({ f: raw })) {
        throw new Error(`CAS 불일치 — 계획 뒤 ${path.split(/[\\/]/).pop()} 이 바뀌었다(GUI 저장·데몬 등) · 전 묶음 무변경`)
      }
    }
    try {
      for (const [path, next] of writes) {
        writeJSON(path, next)
        written.push(path)
      }
    } catch (e) {
      // 중간 쓰기가 실패하면 앞의 파일을 원문으로 되돌린다 — 실패는 전 묶음 무변경이다(R0-3 ①).
      for (const path of [...written].reverse()) {
        try {
          const raw = rawOf.get(path)
          if (raw === null) unlinkSync(path) // 원래 없던 파일
          else writeJSON(path, raw)
          written.splice(written.indexOf(path), 1)
        } catch {
          /* 되돌리기 실패는 아래 메시지가 남은 파일 목록으로 알린다 */
        }
      }
      throw e
    }
  }
  // 로컬 포지션 쓰기가 끝났다 — 원격 쓰기(수 초)까지 데몬 기동을 막을 이유가 없다.
  releaseLock?.()

  // ── 원격 — strategies 먼저(settings 배열·positions.strategy_key 의 FK 대상) · settings 는 PATCH 하나로만(`Z-8`)
  if (cfgOk) {
    if (plan.push.strategies.length > 0) await upsert(cfg, 'strategies', plan.push.strategies, 'strategy_key')
    if (plan.push.settings && !(await pushSettings(cfg, plan.push.settings, schemaVersion))) {
      throw new Error('settings PATCH 가 반영되지 않았다(영구 오류 또는 0행) — 기준을 쓰지 않는다')
    }
  }
  if (posOk && posPlan.push) {
    // 데몬 드레인과 같은 순서 — upsert 먼저, 지우기는 뒤(지우기부터 하면 upsert 실패 시 원격이 빈다).
    // 필터는 staleTickerFilter 로만 만든다(빈 목록이어도 파티션 조건이 남는다).
    const rows = positionRows({ updatedAt: at, positions: posPlan.push }, false, schemaVersion)
    await upsert(cfg, 'positions', rows, 'ticker,dry_run')
    await remove(cfg, 'positions', staleTickerFilter(rows.map((r) => r.ticker), false))
  }
  if (regOk && regPlan.action === 'push') await upsert(cfg, 'regime', [regPlan.pushRow], 'trade_date')
  // R5-2 — 원격 factor_snapshot 을 쓰는 주체는 여기 하나다(데몬 미러 0건 · G-AU5 ⓖ). doc = 문서 원문 그대로.
  if (facOk && facPlan.pushDoc) {
    await upsert(cfg, 'factor_snapshot', [{ month_key: facPlan.pushDoc.monthKey, doc: facPlan.pushDoc, updated_at: at }], 'month_key')
  }

  // ── 기준 (R0-9) — {settings + strategies} 커밋 **뒤에만**. 다시 읽은 로컬로 계산한다(다음 실행의 L 과 같은 식).
  if (cfgOk) {
    // CN-4 R11-2ⓓ — 커밋 뒤에도 원격 하락장 매핑이 null 이면(이번에 그 컬럼을 올리지 않음) 제외 모양으로 잰다.
    const remoteDowntrendNull = remoteSettings?.downtrend_strategy_keys == null &&
      !Object.hasOwn(plan.push.settings ?? {}, 'downtrend_strategy_keys')
    const h = configHashes({ schemaVersion, settings: loadSettings(), strategies: loadStrategies(), remoteDowntrendNull }, project)
    writeJSON(statePath(SYNC_BASE_FILE), { projectionVersion: PROJECTION_VERSION, settings: h.settings, strategies: h.strategies })
  }
} catch (e) {
  const names = written.map((p) => p.split(/[\\/]/).pop())
  const reason = `${safe(e)}${names.length > 0 ? ` · 로컬 반영됨: ${names.join(', ')}` : ''}`
  out(`\nSYNC_FAILED — ${reason}`)
  for (const l of [...stopLines, ...factorFront, ...changeLines]) out(`  ${l}`)
  recordLast('failed', reason)
  await alert(syncMessage({ pulls, pushes, failure: `쓰기 도중 실패${names.length > 0 ? ` — 로컬 ${names.length}개 파일은 이미 반영됨` : ''}`, lines: [...stopLines, ...factorFront, ...changeLines] }))
  process.exit(1)
}

const blockedBundles = [!cfgOk, !posOk, !regOk, !facOk].filter(Boolean).length
const doneLine = `SYNC_DONE — 원격→로컬 ${pulls} · 로컬→원격 ${pushes}${cfgOk ? ' · 기준 갱신' : ''}${blockedBundles > 0 ? ` · 무변경 묶음 ${blockedBundles}` : ''}`
out(`\n${doneLine}`)
for (const l of [...stopLines, ...factorFront, ...changeLines]) out(`  ${l}`)
if (blockedBundles > 0) {
  // R4-5 — 버튼을 누르기 전에 보일 내용: 사유 전부 + {settings + strategies} 가 막혔으면 필드 단위 차이(R2-9 보고).
  const cfgDiff = cfgOk ? [] : ['— {settings + strategies} 로컬 vs 원격 차이 —', ...report.slice(cfgReportFrom, cfgReportTo), ...report.slice(cfgPlanFrom, cfgPlanTo)]
  // `--adopt` 가 푸는 것은 양쪽에 다 있고 다른 설정·전략 항목(decide3 conflict)뿐이다(R2-8) — 포지션·국면·팩터
  // 충돌이나 unsyncable 에 버튼을 보이면 눌러도 그대로라 사용자가 반복해서 누른다.
  const adoptable = !cfgOk && plan.status === 'conflict' && plan.items.some((i) => i.action === 'conflict')
  recordLast('conflict', doneLine, { conflicts: [...blockedLines, ...cfgDiff], adoptable })
} else {
  recordLast(pulls + pushes > 0 ? 'synced' : 'unchanged', doneLine)
}
await alert(syncMessage({ pulls, pushes, blocked: blockedCount, lines: [...stopLines, ...factorFront, ...blockedLines, ...changeLines] }))
process.exit(blockedBundles > 0 ? 2 : 0)
