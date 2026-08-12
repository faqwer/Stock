import { heartbeatBannerText, type Freshness } from '../lib/freshness'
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
 *
 * `unknown`(하트비트 행 자체가 없음)은 빨강 배너를 띄우지 않는다 — 데몬을 한 번도 안 돌린
 * 신규 설치와 "돌다가 죽었다"는 다른 상황이고, 전자에 손절 경고를 띄우면 경고가 값싸진다.
 * 그 상태는 헤더 배지가 조용히 말한다.
 */
export function HeartbeatBanner({ freshness, positionCount }: Props) {
  if (freshness.state !== 'stale' || freshness.ageSec == null) return null

  return (
    <div className={`${styles.banner} ${styles.bannerDanger}`} role="alert">
      {heartbeatBannerText(freshness.ageSec, positionCount)}
    </div>
  )
}
