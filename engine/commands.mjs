/**
 * 명령 큐 소비 루프 (docs/SystemDesign.md §5.3 · docs/archive/WORK-2026-08-16-stage-3-command-queue.md ②·③·④ S2)
 *
 * **왜 미러(engine/mirror/)와 별도인가.**
 *   미러는 push 채널이고 여기는 pull 채널이다. 관심사·실패 처리·데이터 흐름 방향이 다르다.
 *   또 미러는 "실패해도 매매를 안 막는" 데서 끝나지만, 이 모듈은 **원격 STOP 이 안전에 직결**
 *   되므로 로그·경보 정책이 별도다(스펙 §③-9). 그러나 rest.mjs 의 HTTP 계층·시크릿 마스킹·
 *   MirrorError 는 그대로 재사용한다.
 *
 * **원자성 지점(경쟁 조건).**
 *   두 데몬이 동시에 같은 행을 집을 수 있다(다른 데이터 루트 · 다른 계좌라 accountLock 이
 *   못 잡는 경우). claim UPDATE 에 `claimed_at=is.null` 필터를 걸어 PostgREST 가
 *   `return=representation` 으로 반환하는 **행 수** 로 승자를 가른다. 0행이면 이미 다른
 *   데몬이 가져간 상태 — 조용히 다음 명령으로 넘어간다.
 *
 * **매매 인질 금지(스펙 불변식 4).**
 *   폴링 실패는 다음 주기 재시도. 어떤 예외도 데몬 tick 을 막지 않는다.
 *
 * **`start` 방어적 no-op.**
 *   웹 경로는 RLS 로 START INSERT 가 막혀 있지만, service_role 이 INSERT 한 START 는
 *   여기 도달할 수 있다. §4.2 비대칭이 무너지지 않게 무조건 no-op + done 처리한다.
 *
 * **기동 전 명령은 실행하지 않는다 (후보 AZ · docs/archive/WORK-2026-10-08-az-stale-stop-expiry.md).**
 *   0005 의 "재기동 시 backlog 를 첫 tick 에 흡수" 를 뒤집는다. 데몬이 없을 때 남은 STOP 은 이미
 *   사라진 데몬을 향한 요청이고, 그것을 다음 데몬(08:55 자동 START)에 적용하면 그날 손절 감시가 0
 *   이 된다. 기준은 가드 SELECT 응답의 서버 `Date` — `requested_at`(DB now()) 과 서버 시계끼리 잰다.
 *   실행 차단은 정규 SELECT 필터(`gte`)가 소유하고, 만료 패스(`lt`)는 기록·알림만 맡는다.
 *   기준을 모르면 현행대로 실행한다(잘못 버리면 사용자의 정지 의사가 무시된다).
 */

import { readConfig, patch, select, MirrorError, scrubKey } from './mirror/rest.mjs'

const POLL_SEC = 10
const CLAIM_LIMIT = 5 // 한 폴에 최대 몇 건까지 집는지 — backlog 폭주 시 tick 도 굶지 않게 상한

const state = {
  cfg: null,
  enabled: false,
  timer: null,
  polling: false, // 재귀 setTimeout 이라 겹침은 원리적으로 없지만, 방어적으로 guard
  stopped: false,
  onStop: null,
  log: () => {},
  notify: () => Promise.resolve({ ok: false }),
  bootIso: null, // 기동 기준 시각(서버 · Z ISO). null = 기준 없음 → 현행 동작
  expireDone: false, // 만료 패스 래치 — 기동당 1회(텔레그램 최대 1건). 프로세스 메모리라 재기동 시 초기화
}

/**
 * 폴러의 기동 기준 시각 (후보 `CB` R10 · 2026-10-12 사용자 판정 Q1 ⓐ). 순수 · **던지지 않는다.**
 *
 * 1. 가드 SELECT 의 서버 시각이 있으면 그대로(AZ 현행 — 가드가 읽힌 날은 동작 변화 0).
 * 2. 없으면(가드 `READ_FAILED` — 10/12 장애일) 미러가 붙은 순간의 **서버 시각**에서 부팅 이후의
 *    **단조 경과**(`performance.now` 차)를 빼서 유도한다. 벽시계 비교도 고정 시간 창도 아니다(AZ 조항).
 *    오차는 전부 **이른 쪽**이다 — 응답 수신 시각 기준 경과 · 초 내림 · `bootPerfMs` 가 가드 SELECT 앞.
 *    그래서 기동 직후 눌린 STOP 을 잘못 버리지 않는다. ⛔ `Math.ceil` 금지(늦은 쪽으로 기운다).
 * 3. 그 밖 → null(기준 없음 → 실행 · AZ 현행).
 */
export function deriveBootServerMs(args) {
  const { guardServerMs, activatedServerMs, activatedPerfMs, bootPerfMs } = args ?? {}
  if (Number.isFinite(guardServerMs)) return guardServerMs
  if ([activatedServerMs, activatedPerfMs, bootPerfMs].every(Number.isFinite) && activatedPerfMs >= bootPerfMs) {
    return Math.floor((activatedServerMs - (activatedPerfMs - bootPerfMs)) / 1000) * 1000
  }
  return null
}

/** 미러와 같은 접두어로 로그를 낸다 — daemon.mjs 의 markLog 게이트가 이 접두어를 걸러낸다. */
function plog(msg) {
  state.log(`[commands] ${msg}`)
}

/**
 * 폴러 기동. **미러가 활성일 때만 부른다** — 미설정이면 원격 STOP 자체가 없어 정합.
 *
 * @param {{ onStop: () => void, log?: (m: string) => void, notify?: (m: string) => Promise<any>, bootServerMs?: number|null }} opts
 * @returns {{ enabled: boolean, reason?: string }}
 */
export function startCommandPoller({ onStop, log = () => {}, notify, bootServerMs = null } = {}) {
  if (typeof onStop !== 'function') throw new Error('startCommandPoller: onStop 콜백이 필요합니다')
  state.log = log
  state.onStop = onStop
  state.notify = typeof notify === 'function' ? notify : () => Promise.resolve({ ok: false })
  state.stopped = false
  state.bootIso = Number.isFinite(bootServerMs) ? new Date(bootServerMs).toISOString() : null
  state.expireDone = false

  let cfg
  try {
    cfg = readConfig()
  } catch (e) {
    plog(`설정 오류 — 폴러 비활성: ${e.message}`)
    return { enabled: false, reason: e.message }
  }
  if (!cfg) {
    plog('SUPABASE_URL·SUPABASE_SERVICE_ROLE_KEY 미설정 — 폴러 비활성 (원격 STOP 없음)')
    return { enabled: false, reason: '미설정' }
  }
  state.cfg = cfg
  state.enabled = true
  plog(`활성화 — ${POLL_SEC}초 폴링`)
  plog(
    state.bootIso
      ? `기동 기준 시각 ${state.bootIso} — 이보다 먼저 요청된 명령은 실행하지 않는다`
      : '기동 기준 시각 없음 — 기동 전 명령 필터 비활성(현행 동작)',
  )
  schedule()
  return { enabled: true }
}

/** 정상 종료 경로에서 호출. 재귀 타이머를 끊는다. */
export function stopCommandPoller() {
  state.stopped = true
  if (state.timer) clearTimeout(state.timer)
  state.timer = null
}

function schedule() {
  if (state.stopped || !state.enabled) return
  // 재귀 setTimeout — setInterval 로 하면 이전 폴링이 안 끝난 채 다음이 시작될 수 있다.
  state.timer = setTimeout(run, POLL_SEC * 1000)
  // unref: 폴러 타이머가 데몬 종료를 붙잡지 않게. 정상 종료 경로에서는 stopCommandPoller 가
  // 명시적으로 clear 하지만, 크래시 경로에서도 이벤트 루프가 대기하지 않게 보장한다.
  state.timer.unref?.()
}

async function run() {
  if (state.polling || state.stopped) return schedule()
  state.polling = true
  try {
    await pollOnce()
  } catch (e) {
    // 폴링 실패는 로그만 남기고 다음 주기 재시도(미러 정책 확장). tick 은 이 예외를 못 본다.
    plog(`폴링 실패(무시): ${scrubKey(String(e?.message ?? e), state.cfg?.key)}`)
  } finally {
    state.polling = false
    schedule()
  }
}

/**
 * 미소비 명령 1건 이상을 집어 실행한다.
 *
 * 순서:
 *   1) SELECT 로 pending 목록 조회 (claimed_at is null, 오래된 순, limit)
 *   2) 각 행에 대해 claim UPDATE (원자성 필터 = `claimed_at=is.null`)
 *   3) 성공적으로 claim 한 행만 실행 — 실패(0행)는 다른 데몬이 이미 가져간 것
 *   4) 실행 결과를 UPDATE (status = 'done' | 'failed', done_at, result)
 */
export async function pollOnce() {
  const cfg = state.cfg
  if (!cfg) return

  // 만료 패스는 SELECT 앞에서 1회 — 던지지 않으므로 아래 SELECT·실행을 막지 않는다.
  if (state.bootIso !== null && !state.expireDone) await expireStale(cfg)

  let pending
  try {
    pending = await select(cfg, 'daemon_commands', pendingQuery(state.bootIso))
  } catch (e) {
    if (e instanceof MirrorError && e.isMissingSchema) {
      // v5 미적용 — 데몬이 스키마를 뒤에서 올리고 있거나(schema.mjs), 사용자가 아직 selftest
      // 를 안 돌린 상태. 재시도해도 곧 사라질 오류라 시끄럽게 만들지 않는다.
      plog('daemon_commands 테이블 없음 — 스키마 v5 대기 중. 다음 폴링 때 재시도.')
      return
    }
    throw e
  }
  if (!Array.isArray(pending) || pending.length === 0) return

  for (const row of pending) {
    await claimAndExecute(cfg, row)
  }
}

/**
 * 정규 SELECT 문자열 — 기동 전 명령의 **실행 차단은 이 필터가 소유한다** (후보 AZ R4).
 * 코드에서 건너뛰지 않고 필터로 거르는 이유: `order=requested_at.asc&limit=5` 라 묵은 행이 5건
 * 이상이면 결과 5칸을 묵은 행이 다 차지해 **새 STOP 이 굶는다**. 그래서 만료 기록의 성패와 무관하게
 * 기준 이전 행은 이 데몬의 SELECT 에 나타나지 않는다.
 * @param {string|null} bootIso
 */
export function pendingQuery(bootIso) {
  const base = `select=id,command,idempotency_key,requested_from&claimed_at=is.null&status=eq.pending&order=requested_at.asc&limit=${CLAIM_LIMIT}`
  return bootIso === null ? base : `${base}&requested_at=gte.${encodeURIComponent(bootIso)}`
}

/**
 * 만료 패스 필터 — `pendingQuery` 의 `gte` 와 **같은 bootIso** 의 `lt` 라 pending 행을 빈틈·겹침
 * 없이 가른다. encodeURIComponent: Z ISO 에는 없지만 `+` 가 실리면 PostgREST 가 공백으로 푼다.
 * @param {string} bootIso
 */
export function staleFilter(bootIso) {
  return `claimed_at=is.null&status=eq.pending&requested_at=lt.${encodeURIComponent(bootIso)}`
}

/** 서버 시각 → KST `MM-DD HH:MM:SS`. 판독 불가 값(외부 입력)은 '?' — 던지지 않는다. */
function kst(v) {
  const ms = typeof v === 'number' ? v : Date.parse(String(v ?? ''))
  if (!Number.isFinite(ms)) return '?'
  return new Date(ms + 9 * 3600_000).toISOString().slice(5, 19).replace('T', ' ')
}

const MAX_LISTED = 5

/** 만료 성공 텔레그램 (R7). ⛔ URL·필터·키를 싣지 않는다 · 서식 모드 없는 평문. */
export function expiredCommandsMessage({ rows, bootIso }) {
  const list = (Array.isArray(rows) ? rows : [])
    .slice()
    .sort((a, b) => (Date.parse(a?.requested_at) || 0) - (Date.parse(b?.requested_at) || 0))
  const stops = list.filter((r) => String(r?.command ?? '').toUpperCase() === 'STOP').length
  // 후보 BK §4.2 — 첫 줄은 무엇 · 2줄은 감시 영향 · 3줄은 행동. 기준 시각·목록은 상세로 뒤에 둔다.
  const lines = [
    `⚠️ 기동 전 원격 명령 ${list.length}건 무시 — STOP ${stops}건`,
    '이전 데몬을 향한 요청이라 실행하지 않았습니다 — 데몬은 계속 가동합니다(손절 감시 유지).',
    '→ 지금 멈추려면 STOP 을 다시 누르세요',
    `데몬 기동 기준(서버 시각): ${kst(bootIso)}`,
    ...list
      .slice(0, MAX_LISTED)
      .map((r) => `· ${String(r?.command ?? '?').toUpperCase()} · 요청 ${kst(r?.requested_at)} · ${r?.requested_from || '?'}`),
  ]
  if (list.length > MAX_LISTED) lines.push(`(… 외 ${list.length - MAX_LISTED}건)`)
  return lines.join('\n')
}

/** 만료 기록 4xx 실패 텔레그램 (R7). */
export function expireFailedMessage({ status, bootIso }) {
  return [
    '⚠️ 기동 전 원격 명령 무시 — 폐기 기록 실패',
    '실행하지 않았고 데몬은 계속 가동합니다. 원격 기록은 대기 상태로 남아 다음 기동에서 다시 폐기합니다.',
    `데몬 기동 기준(서버 시각): ${kst(bootIso)}`,
    `원격 스키마가 최신이 아닐 수 있습니다 · 코드 HTTP ${status}`,
  ].join('\n')
}

/** 알림은 best-effort — 동기 예외·거절 어느 쪽도 폴링을 멈추지 않는다. 기다리지도 않는다(STOP SELECT 지연 방지). */
function notifyBestEffort(msg) {
  try {
    Promise.resolve(state.notify(msg)).catch(() => {})
  } catch {}
}

/**
 * 기동 전 명령을 `expired` 로 기록한다 (R5). **어떤 경우에도 던지지 않는다.**
 * 래치(`expireDone=true`)는 성공·0행·스키마 부재·4xx 에서 선다 — 알림을 내는 두 갈래가 모두
 * 래치하므로 텔레그램은 기동당 최대 1건이다. 4xx 를 재시도하지 않는 이유: 0행 PATCH 는 CHECK 를
 * 평가하지 않으니 4xx 는 "묵은 행이 있는데 DB 가 expired 를 거부"(0025 미적용) 같은 영구 사유다.
 * 네트워크·타임아웃·5xx·비배열은 래치하지 않고 다음 폴링에 재시도한다.
 * ⛔ 본문에 claimed_at 금지(웹이 "데몬 수신" 이라는 거짓을 띄운다) · ⛔ 행 삭제 금지(조용한 삭제).
 */
async function expireStale(cfg) {
  const bootIso = state.bootIso
  try {
    const rows = await patch(cfg, 'daemon_commands', staleFilter(bootIso), {
      status: 'expired',
      done_at: new Date().toISOString(),
      result: `데몬 기동(서버 ${bootIso}) 전에 요청된 명령 — 실행하지 않고 폐기 (AZ)`,
    })
    if (!Array.isArray(rows)) {
      plog('기동 전 명령 폐기 기록 재시도 예정: 응답이 배열이 아님')
      return
    }
    state.expireDone = true
    if (rows.length === 0) return
    plog(`기동 전 명령 ${rows.length}건 폐기(expired)`)
    notifyBestEffort(expiredCommandsMessage({ rows, bootIso }))
  } catch (e) {
    if (e instanceof MirrorError && e.isMissingSchema) {
      state.expireDone = true
      plog('daemon_commands 테이블 없음 — 스키마 v5 대기 중. 기동 전 명령 폐기 기록 생략.')
      return
    }
    if (e instanceof MirrorError && e.status >= 400 && e.status <= 499) {
      state.expireDone = true
      plog(`기동 전 명령 폐기 기록 실패(HTTP ${e.status}) — 실행하지 않음`)
      notifyBestEffort(expireFailedMessage({ status: e.status, bootIso }))
      return
    }
    plog(`기동 전 명령 폐기 기록 재시도 예정: ${scrubKey(String(e?.message ?? e), cfg.key)}`)
  }
}

/**
 * 1건 claim → 실행 → 결과 기록.
 *
 * **claim UPDATE 는 원자적이다.** `claimed_at=is.null` 필터가 통과하는 행이 0행이면 이미
 * 다른 데몬(또는 같은 데몬의 이전 폴에 대한 뒷북)이 집어간 상태다. 성공한 쪽만 실행한다.
 *
 * `return=representation` 은 rest.js:patch 의 기본값을 그대로 쓴다 — 반환 배열 길이가
 * 승자 판별의 유일한 지점이다.
 */
async function claimAndExecute(cfg, row) {
  const nowIso = new Date().toISOString()
  let claimed
  try {
    claimed = await patch(
      cfg,
      'daemon_commands',
      `id=eq.${row.id}&claimed_at=is.null`,
      { claimed_at: nowIso, status: 'claimed' },
    )
  } catch (e) {
    plog(`claim 실패 (id=${row.id}): ${scrubKey(String(e?.message ?? e), cfg.key)}`)
    return
  }
  if (!Array.isArray(claimed) || claimed.length === 0) {
    // 다른 데몬이 이미 집어감. 정상 흐름.
    return
  }

  await execute(cfg, row)
}

/**
 * 실행 본체. STOP 은 `onStop()` 콜백만 부르고 결과 UPDATE 로 마감한다.
 * shutdown 자체는 daemon.mjs 의 while 루프가 tick 경계에서 결정한다(스펙 §③-4).
 */
async function execute(cfg, row) {
  const cmd = String(row.command ?? '').toUpperCase()
  let status = 'done'
  let result

  try {
    if (cmd === 'STOP') {
      state.onStop()
      result = '수신 · 종료 예약'
    } else if (cmd === 'START') {
      // §4.2 비대칭 방어 — 여기 도달했다는 것은 service_role 이 넣었다는 뜻이다.
      // 명세상 자동 START 폴백은 없다(스펙 §③-3). 무조건 no-op + done 마킹으로 큐에서 뺀다.
      result = 'START는 로컬 GUI에서만 처리됩니다 — 이 명령은 폐기됩니다'
      plog(`START 명령 무시 (id=${row.id}, from=${row.requested_from ?? '?'})`)
    } else {
      status = 'failed'
      result = `알 수 없는 명령: ${cmd}`
      plog(`알 수 없는 명령 (id=${row.id}, command=${cmd})`)
    }
  } catch (e) {
    status = 'failed'
    result = `실행 예외: ${e?.message ?? e}`.slice(0, 500)
    plog(`실행 예외 (id=${row.id}): ${result}`)
  }

  // 결과 UPDATE. 실패해도 tick 을 막지 않고 다음 폴링에서 이 행은 status='claimed' 라
  // 다시 잡히지 않는다(SELECT 필터가 status=eq.pending). result 기록만 유실될 뿐이다.
  try {
    await patch(
      cfg,
      'daemon_commands',
      `id=eq.${row.id}`,
      { status, done_at: new Date().toISOString(), result },
      'return=minimal',
    )
  } catch (e) {
    plog(`결과 기록 실패 (id=${row.id}, status=${status}): ${scrubKey(String(e?.message ?? e), cfg.key)}`)
  }
}
