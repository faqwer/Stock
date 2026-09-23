import { heartbeatBannerParts, type Freshness } from '../lib/freshness'
import styles from './panels.module.css'

interface Props {
  freshness: Freshness
  /** 보유 종목 수. 배너 문구가 위험의 크기를 말하는 데 쓴다(§9.4). **`null`은 미상이지 0이 아니다.** */
  positionCount: number | null
}

/**
 * 데몬 단절 배너 — **§9 안 A 확정**(60초 단일 임계, 화면 최상단 빨강 배너).
 *
 * 문구는 `lib/freshness.ts`가 소유한다. **§9.4의 확정 문구라 임의로 바꾸지 않는다.**
 * 화면에 보이는 문자열은 `lead + age + rest`로 이전과 100% 같다.
 *
 * `unknown`(하트비트 행 자체가 없음)은 빨강 배너를 띄우지 않는다 — 데몬을 한 번도 안 돌린
 * 신규 설치와 "돌다가 죽었다"는 다른 상황이고, 전자에 손절 경고를 띄우면 경고가 값싸진다.
 * 그 상태는 헤더 배지가 조용히 말한다.
 *
 * **assertive live region 은 나이를 담지 않는다(후보 `AO`).** `age`(매초 변하는 조각)는
 * 두 `role="alert"` 스팬 **밖**에 둔다 — 안에 있으면 스크린리더가 1분마다 배너 전체를
 * 재낭독해 정작 위험할 때(단절 인지 직후, 사용자가 포지션을 읽고 있을 때) 그 읽기를
 * 끊는다. `aria-hidden`은 걸지 않으므로 나이는 여전히 탐색으로 읽을 수 있다. `role="alert"`는
 * 노드가 DOM에 들어올 때 한 번 발화하고, 이후 `lead`·`rest`가 변하지 않는 한 재낭독은 없다.
 * `positionCount`가 `null → 숫자`로 바뀌어 `rest`가 변하면 1회 재발화한다 — 위험 서술 자체가
 * 바뀐 것이므로 그것은 옳다. 보유 0건이면 `rest`가 `''`라 빈 `<span role="alert">`가 남는다 —
 * 그대로 둔다(2026-09-22 리뷰 판정 · 단절 고지는 `lead` 스팬이 지고, 미리 존재하는 빈 region이
 * `null → N` 전이의 1회 재발화를 더 확실하게 만든다).
 */
export function HeartbeatBanner({ freshness, positionCount }: Props) {
  if (freshness.state !== 'stale' || freshness.ageSec == null) return null

  const parts = heartbeatBannerParts(freshness.ageSec, positionCount)

  return (
    <div className={`${styles.banner} ${styles.bannerDanger}`}>
      <span role="alert">{parts.lead}</span>{parts.age}<span role="alert">{parts.rest}</span>
    </div>
  )
}
