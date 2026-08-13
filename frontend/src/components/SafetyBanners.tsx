import type { Freshness } from '../lib/freshness'
import { HeartbeatBanner } from './HeartbeatBanner'
import styles from './panels.module.css'

/**
 * 화면을 가리지 않고 따라다녀야 하는 배너 묶음 — **단절 · 드라이런 뷰 · 데몬 모드 불일치.**
 *
 * ★ **`StatusBar`와 같은 이유로 공유한다**(§7). 셋 다 "지금 보는 값이 무엇인가"를 정정하는
 *   문구라, 화면이 바뀌었다고 사라지면 남은 화면이 사실과 다른 주장을 하게 된다.
 *
 * **드라이런 배너가 특히 하트비트 배너와 짝이다**(S7 리뷰 지적). `positionCount`는 드라이런
 * 파티션에서 온 값이라, 드라이런 뷰에서 실보유 3종목·드라이런 0종목이면 §9.4 배너가 손절
 * 문장을 접고 머리줄만 남긴다. 그 상황에서 "드라이런 뷰" 배너가 **함께** 떠 있어야 사용자가
 * 0이 어느 파티션의 0인지 안다.
 *
 * 버전 skew·조회 실패처럼 **그 화면의 데이터에만 해당하는 배너는 여기 넣지 않는다** — 화면마다
 * 읽는 테이블이 다르다.
 */
export function SafetyBanners({
  freshness,
  positionCount,
  dryRun,
  daemonDryRun,
}: {
  freshness: Freshness
  /** 보유 종목 수. **`null`은 미상이지 0이 아니다**(§9.4). */
  positionCount: number | null
  /** 화면이 지금 보고 있는 파티션. */
  dryRun: boolean
  /** `daemon_heartbeat.dry_run` — 데몬이 실제로 도는 모드. 하트비트가 없으면 null. */
  daemonDryRun: boolean | null
}) {
  // 데몬이 드라이런으로 도는데 실거래 뷰를 보고 있으면, 화면의 값은 갱신되지 않는 옛 값이다.
  // ★ 하트비트가 낡았으면 이 주장을 하지 않는다 — 데몬이 멈춘 뒤에는 "돌고 있습니다"가
  //   사실이 아니고, 그 상황은 하트비트 배너가 더 중요한 말로 이미 덮는다.
  const modeMismatch = daemonDryRun === true && dryRun === false && freshness.state === 'ok'

  return (
    <>
      {/* positionCount가 null이면 "미상"이다 — 배너가 0종목으로 접지 않고 그렇게 말한다(§9.4). */}
      <HeartbeatBanner freshness={freshness} positionCount={positionCount} />

      {dryRun && (
        <div className={`${styles.banner} ${styles.bannerWarn}`} role="status">
          <span className={styles.bannerTitle}>드라이런 뷰</span> — 실거래 데이터가 아닙니다.
        </div>
      )}

      {modeMismatch && (
        <div className={`${styles.banner} ${styles.bannerWarn}`} role="status">
          <span className={styles.bannerTitle}>데몬이 드라이런으로 돌고 있습니다</span> — 지금 보는 실거래
          값은 갱신되지 않습니다.
        </div>
      )}
    </>
  )
}
