/**
 * 하트비트 신선도 판정 — **§9 안 A 확정**(사용자 결정 2026-08-11).
 *
 * 단일 임계값 60초, 배지 + 배너. 판정은 **브라우저**에서 한다(§9.1) — 서버 뷰/함수를
 * 만들면 마이그레이션이 늘어난다. 브라우저 시계가 틀어지면 오탐이 나지만 그건 사용자
 * 환경 문제이고, 능동 경보(단계 5, 텔레그램)와는 별개 경로다.
 */

/**
 * 데몬 하트비트 주기는 30초(`MIRROR_HEARTBEAT_SEC` 기본값)다.
 * 60초 = 2주기 놓침 = 확실히 문제.
 */
export const HEARTBEAT_STALE_SEC = 60

/**
 * `stopped` — 낡았지만 데몬이 **정상 종료 경로에서 `running: false` 를 남긴** 행(후보 `CW`).
 * 15:40 자가 종료·원격 STOP 이 여기다(`engine/daemon.mjs` 루프 끝의 `stopMirror`). 응답 없음
 * 경보 대상이 아니다 — 클라우드 감시자 v7 도 `running` 인 행만 본다(`0007`).
 */
export type HeartbeatState = 'ok' | 'stale' | 'stopped' | 'unknown'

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
 * @param running `daemon_heartbeat.running`. **`false` 일 때만** 정상 종료로 본다 — 행이 없거나
 *   값을 모르면(`null`·`undefined`) 기존대로 응답 없음이다(fail-closed · 후보 `CW`).
 */
export function freshnessOf(
  lastSeenAt: string | null | undefined,
  now: number = Date.now(),
  running?: boolean | null,
): Freshness {
  if (!lastSeenAt) return { state: 'unknown', ageSec: null, label: '하트비트 없음' }

  const t = Date.parse(lastSeenAt)
  if (Number.isNaN(t)) return { state: 'unknown', ageSec: null, label: '하트비트 없음' }

  // 브라우저 시계가 뒤처져 age가 음수로 나오는 경우가 있다 — 0으로 접는다.
  // 음수를 그대로 두면 "정상"으로 보이므로 방향은 안전하다.
  const ageSec = Math.max(0, Math.floor((now - t) / 1000))
  const stale = ageSec > HEARTBEAT_STALE_SEC
  // ★ **정상일 때는 숫자를 보이지 않는다**(2026-08-12 사용자 결정).
  //
  //   정상 구간의 나이는 0~30초를 오가며 흐르기만 할 뿐 사용자가 할 일이 없는데, 흐르는
  //   숫자는 오해를 부른다 — 실제로 "21초 전에 정상이었다는 뜻인가", "다음 갱신까지 21초
  //   남았다는 뜻인가"가 연달아 나왔다. 살아 있으면 `정상` 하나로 충분하다.
  //
  //   **경과 시간은 고장일 때만 의미가 있다.** 그때는 "얼마나 됐는가"가 곧 위험의 크기다.
  //
  //   카운트다운("N초 후 갱신")은 채택하지 않았다. 웹은 하트비트 주기를 모르고
  //   (`MIRROR_HEARTBEAT_SEC`는 데몬 `.env` 값이라 미러 행에 실려 오지 않는다) 30초를
  //   가정해야 하는데, 무엇보다 **데몬이 죽으면 카운트다운이 0에서 멈춰 "곧 갱신됨"처럼
  //   보인다.** 경보가 되는 것은 늘어나는 쪽뿐이다.
  // ★ 후보 `CW` — 정상 종료(`running === false`)는 응답 없음이 아니다. 2026-08-12 원설계는
  //   *"데몬은 멈출 때 running:false 를 남기지 못한다"* 를 전제로 낡은 행을 전부 경보로 접었는데,
  //   지금은 정상 종료 경로가 남긴다(`stopMirror`) — 그래서 보유가 있는 날마다 15:41~다음 거래일
  //   08:55 빨간 배너가 상시로 떠 진짜 경보를 무디게 했다(2026-10-25 일요일 "45시간" 실관측).
  //   SIGINT·크래시·정전·hang 은 `running: true` 인 채 얼어붙으므로 여전히 `stale` 이다.
  //   ⛔ `!running` 으로 넓히지 마라 — 미상(`null`)이 정상 종료로 접혀 경보가 사라진다.
  //   ⚠️ 한계: 데몬이 **아예 안 뜬 날**(GUI 꺼짐·claim 전 기동 거부)도 직전 정상 종료 행 그대로라 중립이다.
  //   미기동 경보는 감시자 v8(09:25~15:30 텔레그램)이 소유한다 — `WATCHDOG_INVOKE_KEY` 미설정이거나 직전
  //   세션이 드라이런이면 v8 도 빠져 웹까지 침묵한다. ⛔ 그렇다고 렌더러에 장 시간 판정을 넣지 마라(`AH`).
  if (stale && running === false) {
    return { state: 'stopped', ageSec, label: `정상 종료 · ${ageLabel(ageSec)} 전` }
  }
  return {
    state: stale ? 'stale' : 'ok',
    ageSec,
    label: stale ? `응답 없음 · ${ageLabel(ageSec)}` : '정상',
  }
}

/**
 * 경과 시간을 읽히는 단위로 접는다.
 *
 * 데몬이 오래 죽어 있으면 초가 네 자리까지 간다 — `756초`는 사람이 다시 계산해야 하는 값이고,
 * 배너의 목적은 "얼마나 위험한가"를 즉시 알리는 것이다. 1분 미만만 초로 둔다.
 */
function ageLabel(sec: number): string {
  if (sec < 60) return `${sec}초`
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min}분`
  const hour = Math.floor(min / 60)
  const rest = min % 60
  return rest === 0 ? `${hour}시간` : `${hour}시간 ${rest}분`
}

/** 하트비트 배너 문구를 **변하지 않는 조각**과 **변하는 조각**으로 나눈 것(후보 `AO`). */
export interface HeartbeatBannerParts {
  /** 고정 문구. */
  lead: string
  /** 유일하게 변하는 조각 — 초가 흐르는 동안 매초 바뀐다. */
  age: string
  /** 고정 문구(보유 종목 수 구간에 따라 3갈래 중 하나로 고른다 · §9.4). */
  rest: string
}

/**
 * 최상단 배너 문구를 조각으로 나눈다 — **배너 문장을 만드는 유일한 곳**(§B-2 규정 2 · 문구 원천 1벌).
 *
 * **`lead`는 헤더 배지와 같은 형식으로 맞춘다**(2026-08-12 사용자 결정) — 같은 값을 두 곳에서 다른
 * 말("마지막 갱신 756초 전" vs "756초")로 쓰면 읽는 사람이 두 번 해석한다.
 * **`rest`는 §9.4 확정 문구다(선행 줄바꿈 포함). 임의로 바꾸지 않는다.**
 *
 * live region 재낭독을 막으려면(후보 `AO`) 스크린리더에 매초 다시 읽히면 안 되는 `age`를 화면
 * 컴포넌트가 assertive 영역 **밖**에 둘 수 있어야 하고, 그러려면 문구가 처음부터 조각으로
 * 갈라져 있어야 한다 — 화면에 보이는 문자열은 `lead + age + rest`로 조립한 결과와 항상 같다.
 *
 * @param positionCount 보유 종목 수. 0이면 `rest`가 빈 문자열이다(§9.4).
 *   **`null`은 "조회 실패"이지 0이 아니다** — 데몬이 죽은 시점에는 `positions` 조회도 함께
 *   실패하기 쉬운데, 그때 0으로 접으면 경고에서 손절 문장이 통째로 사라진다. 미상 전용
 *   문장을 따로 둔다(§9.4의 두 확정 케이스는 그대로 유지하고 세 번째만 추가).
 */
export function heartbeatBannerParts(ageSec: number, positionCount: number | null): HeartbeatBannerParts {
  const lead = '데몬 응답 없음 · '
  const age = ageLabel(ageSec)
  if (positionCount == null) {
    return {
      lead,
      age,
      rest: '\n보유 종목 수를 확인하지 못했습니다. 손절 감시가 멈춰 있을 수 있습니다 — PC 상태를 확인하세요.',
    }
  }
  if (positionCount <= 0) return { lead, age, rest: '' }
  return { lead, age, rest: `\n보유 ${positionCount}종목의 손절 감시가 멈춰 있을 수 있습니다. PC 상태를 확인하세요.` }
}
