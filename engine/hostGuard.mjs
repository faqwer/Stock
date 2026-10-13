/**
 * 다른 PC 의 데몬 기동 차단 (후보 `BB` · docs/archive/WORK-2026-09-25-bb-cross-pc-daemon-guard.md)
 *
 * 계좌 잠금(`accountLock.mjs`)은 OS 임시 폴더에 있어 **같은 PC** 의 두 데이터 루트만 막는다.
 * 이 모듈은 그것이 못 보는 축 — **다른 PC 가 같은 Supabase·같은 계좌로 데몬을 띄운 경우** — 만
 * 덮는다(대체가 아니라 덧셈). 데몬 부팅 초입에서 원격 `daemon_heartbeat` 행을 읽고, 다른 PC 의
 * 데몬이 살아 있으면 주문·KIS·로컬 상태 파일에 닿기 전에 거부한다.
 *
 * ★ **기동을 막는 사유는 둘뿐이다 — `OTHER_HOST_LIVE`·`LOST_RACE`.** 미설정·판독 실패·가드 버그·
 *   호스트 ID 실패는 전부 **통과**다. 막으면 Supabase 장애 하나가 그날 손절 감시를 0 으로 만든다
 *   (이 시스템에서 멈춤은 안전이 아니다 · 스펙 판정 3). ⛔ 판독 실패를 거부로 바꾸지 마라.
 * ★ **GET 만으로 끝내지 않는다 — 조건부 PATCH claim 이 본체다**(스펙 판정 4). 두 PC 의 GUI 가
 *   같은 분에 08:55 자동 START 를 쏘면 둘 다 "원격 없음" 을 본다. PATCH 는 단일 `UPDATE … WHERE`
 *   이고 Postgres 가 같은 행의 동시 UPDATE 를 직렬화하며 WHERE 를 새 행 버전에 재평가하므로
 *   정확히 한 쪽만 1행을 받는다(`commands.mjs` claim 선례).
 */

import { randomUUID } from 'node:crypto'
import { linkSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

import { patch, readConfig, scrubKey, select } from './mirror/rest.mjs'

/**
 * 원격 데몬 생존 창. 감시자 v7 의 단절 임계와 **같은 값**이다(`0007_daemon_watchdog.sql:67-68`).
 * ⛔ `sync-state` 의 `REMOTE_LIVE_WINDOW_MS`(10분)와 합치지 마라 — 방향이 반대다. 그쪽은 넓을수록
 * 안전하고(동기화 안 함), 이쪽은 넓을수록 **기동 거부 = 이 PC 감시 공백**이다.
 */
export const HOST_LIVE_WINDOW_MS = 300_000

/**
 * ⛔ `host_id` 를 여기 명시하지 마라 — 컬럼 미적용 DB 에서 400 → 판독 실패로 흘러 업그레이드 날
 * 거짓 경고가 나고 `SCHEMA_PENDING` 판정이 죽는다.
 */
export const HEARTBEAT_QUERY = 'select=*&id=eq.1'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

// ---------- 호스트 ID ----------

/**
 * `%LOCALAPPDATA%\StockDaemonHost\host-id`. 로밍되지 않고, 설치본·리포가 같은 Windows 사용자라
 * **같은 PC = 같은 호스트**다(그 둘의 중복은 계좌 잠금 소유). ⛔ 데이터 루트·`STOCK_ROOT`·임시
 * 폴더·호스트 이름에서 파생하지 마라(스펙 판정 1).
 */
export function hostIdPath(env = process.env) {
  return join(env.LOCALAPPDATA || homedir(), 'StockDaemonHost', 'host-id')
}

/**
 * 반환은 `{ id }` 또는 `{ error }`. **던지지 않는다.**
 * ⛔ 형식이 어긋난 파일을 덮어쓰지 마라 — 손상은 고치지 않는다(조용히 신원이 바뀐다).
 */
export function readOrCreateHostId(path) {
  const readValid = () => {
    const v = readFileSync(path, 'utf8').trim()
    return UUID_RE.test(v) ? { id: v } : { error: `host-id 형식 오류 (${path})` }
  }
  try {
    return readValid()
  } catch (e) {
    if (e?.code !== 'ENOENT') return { error: `host-id 판독 실패: ${e?.message ?? e}` }
  }
  // 임시 파일에 다 쓴 뒤 link 로 붙인다 — `wx` 직접 쓰기는 생성과 쓰기 사이에 크래시하면 빈 파일이
  // 남고, 덮어쓰기 금지 때문에 이후 매 부팅이 HOSTID_UNREADABLE 이 된다. link 는 EEXIST 의미를 유지한다.
  const tmp = `${path}.${process.pid}.tmp`
  try {
    mkdirSync(dirname(path), { recursive: true })
    const id = randomUUID()
    writeFileSync(tmp, `${id}\n`)
    linkSync(tmp, path)
    return { id }
  } catch (e) {
    // 같은 PC 의 두 프로세스가 동시에 만든 경우 — 먼저 쓴 쪽의 값을 따른다.
    if (e?.code === 'EEXIST') {
      try {
        return readValid()
      } catch (e2) {
        return { error: `host-id 판독 실패: ${e2?.message ?? e2}` }
      }
    }
    return { error: `host-id 생성 실패: ${e?.message ?? e}` }
  } finally {
    try {
      unlinkSync(tmp)
    } catch {
      // 없으면 그만이다(mkdir 단계 실패 등).
    }
  }
}

// ---------- 판정 (순수) ----------

/**
 * 원격 하트비트 행 → `{ code, action: 'PASS' | 'CLAIM' | 'REFUSE' }`.
 * **위에서부터 처음 참인 행이 결정이다 — 순서가 규칙이다**(스펙 R3).
 * ⛔ `mode`·`dry_run` 으로 가르지 마라(한 Supabase 에 하트비트 행은 하나 · 드라이런도 같은 계좌).
 * ⛔ 여기서 현재 시각을 읽지 마라 — `nowMs` 주입(게이트가 값을 잰다).
 */
export function decideRemoteDaemon({ row, myHostId, nowMs }) {
  if (row === null || row === undefined) return { code: 'NO_ROW', action: 'PASS' }
  if (!Object.hasOwn(row, 'host_id')) return { code: 'SCHEMA_PENDING', action: 'PASS' }
  if (row.running !== true) return { code: 'NOT_RUNNING', action: 'CLAIM' }
  const t = Date.parse(row.last_seen_at)
  if (!Number.isFinite(t)) return { code: 'UNREADABLE', action: 'PASS' }
  // 원격 시계가 앞서면(음수) 여기 걸리지 않고 살아 있음으로 흐른다 — 안전 방향.
  if (nowMs - t > HOST_LIVE_WINDOW_MS) return { code: 'STALE', action: 'CLAIM' }
  if (row.host_id === myHostId) return { code: 'SELF', action: 'CLAIM' }
  if (row.host_id == null) return { code: 'LEGACY_LIVE', action: 'CLAIM' }
  return { code: 'OTHER_HOST_LIVE', action: 'REFUSE' }
}

// ---------- 문구 ----------

// ⛔ 이 문구들에 "미설정" 을 넣지 마라 — `initMirror` 류의 결과 분기가 원격 경고를 삼킨다.
const WARN_HEAD = '⚠️ 다른 PC 데몬 확인 불가 — 기동은 계속'
const LEGACY_HEAD = '⚠️ 구버전 데몬 신호 감지 — 기동은 계속'
const WARN_TAIL = '→ 두 PC 에서 데몬이 동시에 떠 있지 않은지 확인하세요'

/**
 * 경고 2줄 — **사유 코드별 고정 문구**(후보 BK §6 ⑩). 원 예외 문자열·요청 줄·로컬 경로는 본문에 싣지 않고
 * 반환의 `detail` 로 데몬 로그에만 남긴다(§4.3). 표에 없는 코드는 일반 문구로 접는다(던지지 않는다).
 */
const WARN_WHY = {
  READ_FAILED: '원격 하트비트를 읽지 못했습니다.',
  HOSTID_UNREADABLE: '이 PC 의 식별 파일을 읽지 못했습니다.',
  UNREADABLE: '원격 신호 시각을 판독하지 못했습니다.',
  CONFIG_ERROR: 'Supabase 주소 형식이 올바르지 않습니다.',
  CLAIM_FAILED: '원격 하트비트에 이 PC 의 기동을 기록하지 못했습니다.',
  GUARD_ERROR: '확인 중 예기치 못한 오류가 났습니다.',
  'CLAIMED:LEGACY_LIVE': '5분 안에 PC 식별자 없는 신호가 있었습니다.',
}

function summarize(err, cfg) {
  let s = String(err?.message ?? err ?? '')
  if (cfg?.url) s = s.split(cfg.url).join('<supabase>')
  s = scrubKey(s, cfg?.key)
  return s.length > 120 ? `${s.slice(0, 119)}…` : s
}

function warnText(code, head = WARN_HEAD) {
  return [head, WARN_WHY[code] ?? '원격 상태를 확인하지 못했습니다.', WARN_TAIL, `코드 ${code}`].join('\n')
}

/** 로그 전용 진단값 — 사유 코드 + 마스킹된 원문(`summarize`). ⛔ 텔레그램 본문에 싣지 마라. */
const detailOf = (code, raw) => `${code}${raw ? ` · ${raw}` : ''}`

function kstTime(iso) {
  const d = new Date(iso)
  if (typeof iso !== 'string' || !Number.isFinite(d.getTime())) return '?'
  return d.toLocaleTimeString('en-GB', { timeZone: 'Asia/Seoul', hour12: false })
}

const tail4 = (id) => (typeof id === 'string' && id ? `…${id.slice(-4)}` : '?')

function refuseText(code, row, myHostId) {
  const head = code === 'LOST_RACE' ? '🚫 데몬 기동 거부 — 다른 PC 가 먼저 기동' : '🚫 데몬 기동 거부 — 다른 PC 가 가동 중'
  // pid 는 본문에 싣지 않는다(사람이 쓸 일이 없다 · 후보 BK §4.3) — `detail` 로 데몬 로그에 남는다.
  return [
    head,
    '손절 감시는 다른 PC 데몬이 맡고 있습니다(같은 계좌 이중 주문 방지).',
    '→ 이 PC 로 옮기려면 다른 PC 를 STOP 한 뒤 START 하세요',
    `원격 시작 ${kstTime(row?.started_at)} · 마지막 신호 ${kstTime(row?.last_seen_at)} · PC 식별 ${tail4(row?.host_id)} (이 PC ${tail4(myHostId)})`,
    `코드 ${code}`,
  ].join('\n')
}

// ---------- I/O ----------

/** claim 필터. `Z` 형식 ISO 만 쓴다(⛔ `+09:00` — `+` 가 공백으로 풀린다). */
export function claimFilter(myHostId, nowMs) {
  const cutoff = new Date(nowMs - HOST_LIVE_WINDOW_MS).toISOString()
  return (
    `id=eq.1&or=(running.is.false,last_seen_at.lt.${encodeURIComponent(cutoff)},` +
    `host_id.eq.${encodeURIComponent(myHostId)},host_id.is.null)`
  )
}

/**
 * 반환 `{ action: 'START' | 'REFUSE', code, warn, detail, refuse, serverDateMs }` — `detail` 은 로그 전용 진단값(후보 BK). **던지지 않는다** — 가드 자체의
 * 예기치 못한 예외는 `GUARD_ERROR`(통과)로 접는다. ⛔ 거부로 접지 마라: 가드의 결함이 매일
 * 아침 자동 START 데몬을 죽이는 것이 이 스펙이 만들 수 있는 최악의 회귀다.
 * 거부 경로는 원격에 쓰지 않는다(`OTHER_HOST_LIVE` 는 PATCH 0 · `LOST_RACE` 는 0행 PATCH 뒤 추가 요청 0).
 */
export async function guardRemoteDaemon({
  hostIdResult,
  mode,
  dryRun,
  env = process.env,
  nowMs = Date.now(),
  pid = process.pid,
  deps = {},
} = {}) {
  const d = { readConfig, select, patch, ...deps }
  // 가드 하트비트 SELECT 응답의 서버 시각 (후보 AZ) — 명령 폴러의 기동 기준 시각이 된다.
  // 반환 필드 하나일 뿐 판정·코드·경고·요청 수는 바꾸지 않는다. 미수집(null)은 경고·거부가 아니다.
  let serverDateMs = null
  const start = (code) => ({ action: 'START', code, warn: null, detail: null, refuse: null, serverDateMs })
  // 후보 BK §4.3 — 본문(warn)은 코드별 고정 문구 · 원문은 detail(데몬 로그 전용). 판정·코드·형태 무변경.
  const warned = (code, raw, head) => ({ ...start(code), warn: warnText(code, head), detail: detailOf(code, raw) })
  const refused = (code, row, myHostId) => ({
    action: 'REFUSE',
    code,
    warn: null,
    detail: detailOf(code, `원격 pid ${row?.pid ?? '?'}`),
    refuse: refuseText(code, row, myHostId),
    serverDateMs,
  })
  try {
    const myHostId = hostIdResult?.id
    if (typeof myHostId !== 'string' || !myHostId) {
      return warned('HOSTID_UNREADABLE', summarize(hostIdResult?.error))
    }

    let cfg
    try {
      cfg = d.readConfig(env)
    } catch {
      // readConfig 의 오류 문구는 URL 조각을 싣는다 — 원문을 옮기지 않는다.
      return warned('CONFIG_ERROR', 'SUPABASE_URL 형식 오류')
    }
    if (!cfg) return start('UNCONFIGURED')

    let rows
    try {
      rows = await d.select(cfg, 'daemon_heartbeat', HEARTBEAT_QUERY, { onDate: (ms) => { serverDateMs = ms } })
    } catch (e) {
      return warned('READ_FAILED', summarize(e, cfg))
    }
    if (!Array.isArray(rows)) return warned('READ_FAILED', '응답이 배열이 아님')

    const row = rows[0] ?? null
    const decision = decideRemoteDaemon({ row, myHostId, nowMs })
    if (decision.action === 'REFUSE') {
      return refused(decision.code, row, myHostId)
    }
    if (decision.action === 'PASS') {
      return decision.code === 'UNREADABLE' ? warned('UNREADABLE', 'last_seen_at 판독 불가') : start(decision.code)
    }

    const nowIso = new Date(nowMs).toISOString()
    let claimed
    try {
      claimed = await d.patch(cfg, 'daemon_heartbeat', claimFilter(myHostId, nowMs), {
        host_id: myHostId,
        running: true,
        last_seen_at: nowIso,
        started_at: nowIso,
        pid,
        // 이 부팅의 모드를 함께 쓴다(스펙 §12 Q4). 빠지면 이전 세션의 dry_run=true 가 남아, 이 부팅이
        // initMirror 전에 죽을 때 v7(running·not dry_run)도 v8(not running)도 **둘 다 침묵**한다.
        mode: String(mode ?? 'paper'),
        dry_run: !!dryRun,
      })
    } catch (e) {
      return warned('CLAIM_FAILED', summarize(e, cfg))
    }
    if (!Array.isArray(claimed)) return warned('CLAIM_FAILED', '응답이 배열이 아님')
    if (claimed.length === 0) {
      return refused('LOST_RACE', row, myHostId)
    }
    const code = `CLAIMED:${decision.code}`
    return decision.code === 'LEGACY_LIVE' ? warned(code, null, LEGACY_HEAD) : start(code)
  } catch (e) {
    return warned('GUARD_ERROR', summarize(e))
  }
}
