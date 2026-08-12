/**
 * 하트비트 신선도 판정 — **§9 안 A 확정**(사용자 결정 2026-08-11).
 *
 * 단일 임계값 60초, 배지 + 배너. 판정은 **브라우저**에서 한다(§9.1) — 서버 뷰/함수를
 * 만들면 마이그레이션이 늘어난다. 브라우저 시계가 틀어지면 오탐이 나지만 그건 사용자
 * 환경 문제이고, 능동 경보(단계 5, 카톡)와는 별개 경로다.
 */

/**
 * 데몬 하트비트 주기는 30초(`MIRROR_HEARTBEAT_SEC` 기본값)다.
 * 60초 = 2주기 놓침 = 확실히 문제.
 */
export const HEARTBEAT_STALE_SEC = 60

export type HeartbeatState = 'ok' | 'stale' | 'unknown'

export interface Freshness {
  state: HeartbeatState
  /** 초. `unknown`이면 null. */
  ageSec: number | null
  /** 헤더 배지 문구(§9.2). */
  label: string
}

/**
 * @param lastSeenAt `daemon_heartbeat.last_seen_at` (ISO 8601). 행이 없으면 null.
 * @param now 테스트용 주입. 기본은 브라우저 시각.
 */
export function freshnessOf(lastSeenAt: string | null | undefined, now: number = Date.now()): Freshness {
  if (!lastSeenAt) return { state: 'unknown', ageSec: null, label: '하트비트 없음' }

  const t = Date.parse(lastSeenAt)
  if (Number.isNaN(t)) return { state: 'unknown', ageSec: null, label: '하트비트 없음' }

  // 브라우저 시계가 뒤처져 age가 음수로 나오는 경우가 있다 — 0으로 접는다.
  // 음수를 그대로 두면 "정상"으로 보이므로 방향은 안전하다.
  const ageSec = Math.max(0, Math.floor((now - t) / 1000))
  const stale = ageSec > HEARTBEAT_STALE_SEC
  // ★ "N초 전"을 쓰지 않는다(2026-08-12 실측 — 사용자가 두 번 오해했다).
  //   `정상 · 21초 전`은 "21초 전에 정상이었다"로 읽히고, `갱신 21초 전`도 "다음 갱신까지
  //   21초 남았다"는 **카운트다운**으로 읽힌다. 실제 동작은 반대다 — 마지막 수신 이후 흐른
  //   시간이라 0에서 올라가다 갱신 때 0으로 떨어지고, **데몬이 죽으면 리셋이 없어 계속 커진다.**
  //   그 증가 자체가 감시 신호이므로 문구가 경과임을 분명히 해야 한다.
  //   **미래형("N초 후 갱신")은 쓸 수 없다** — 데몬이 죽으면 "다음 갱신"이 존재하지 않고,
  //   카운트다운은 0에서 멈춰 아무것도 알려주지 못한다. 경보가 되는 것은 늘어나는 쪽뿐이다.
  return {
    state: stale ? 'stale' : 'ok',
    ageSec,
    label: stale ? `응답 없음 · ${ageSec}초 경과` : `정상 · ${ageSec}초 경과`,
  }
}

/**
 * 최상단 배너 문구 — **§9.4 확정 문구다. 임의로 바꾸지 마라.**
 *
 * @param positionCount 보유 종목 수. 0이면 후행 문장을 뺀다(§9.4).
 *   **`null`은 "조회 실패"이지 0이 아니다** — 데몬이 죽은 시점에는 `positions` 조회도 함께
 *   실패하기 쉬운데, 그때 0으로 접으면 경고에서 손절 문장이 통째로 사라진다. 미상 전용
 *   문장을 따로 둔다(§9.4의 두 확정 케이스는 그대로 유지하고 세 번째만 추가).
 */
export function heartbeatBannerText(ageSec: number, positionCount: number | null): string {
  const head = `데몬 응답 없음 · 마지막 갱신 ${ageSec}초 전`
  if (positionCount == null) {
    return `${head}\n보유 종목 수를 확인하지 못했습니다. 손절 감시가 멈춰 있을 수 있습니다 — PC 상태를 확인하세요.`
  }
  if (positionCount <= 0) return head
  return `${head}\n보유 ${positionCount}종목의 손절 감시가 멈춰 있을 수 있습니다. PC 상태를 확인하세요.`
}
