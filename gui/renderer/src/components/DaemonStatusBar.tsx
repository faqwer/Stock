import type { DaemonStatus } from '../hooks/useDaemon'
import styles from './DaemonStatusBar.module.css'

/**
 * GUI 고정 헤더의 상태줄 — **모드 · 가동 여부 · 하트비트 · 드라이런.**
 *
 * ★ **웹 `StatusBar` 와 같은 불변식을 GUI 에서 지킨다**(§7). 후보 V 이전에는 이 표시가
 *   `DaemonControl` 안에만 있었고, 탭이 생기면서 **`제어` 탭에 갇혔다** — 나머지 6개 탭에서
 *   데몬이 죽어도 화면이 말하지 않았다(2026-08-25 리뷰 차단). GUI 는 웹의 상위집합이므로
 *   웹이 지키는 것을 GUI 가 놓치면 안 된다.
 *
 * `DaemonControl` 의 배지와 중복이 아니다 — 그쪽은 `startBlocked` 사유·외부 기동·마지막 틱
 * 시각까지 말하는 **조작용** 배지이고, 이쪽은 어느 탭에서나 따라다니는 **경고용** 최소 표시다.
 *
 * **모르는 것을 아는 것으로 접지 않는다**(웹과 같은 규약): `dryRun`·`mode` 가 `null` 이면
 * 불명이라고 쓰고, 하트비트가 낡으면 `running` 을 불명으로 접는다 — 비정상 종료·hang 은
 * `running: false` 를 남기지 못하므로 낡은 `true` 는 거짓 안심이다(fail-closed). `heartbeatStale` 은
 * pid 가 살아 있을 때만 켜지므로 정상 종료 뒤에는 이미 `매매 루프 정지` 다(웹은 후보 `CW` 로 맞췄다).
 */
export default function DaemonStatusBar({ status }: { status: DaemonStatus | null }) {
  if (!status) {
    return (
      <div className={styles.row}>
        <span className={`${styles.badge} ${styles.neutral}`}>상태 조회 중…</span>
      </div>
    )
  }

  const stale = status.heartbeatStale

  return (
    <div className={styles.row}>
      {/* ★ `live` 는 어느 화면에서도 사라지면 안 된다 — stale 이어도 그대로 둔다.
          모드는 재기동해도 거의 바뀌지 않는 값이고, 낡았다는 이유로 감추는 쪽이 훨씬 위험하다. */}
      {status.mode == null ? (
        <span className={`${styles.badge} ${styles.neutral}`} title="데몬이 떠 있지 않거나 하트비트를 신뢰할 수 없어 데몬의 거래 모드를 모릅니다 — 설정(.env)의 거래 모드와는 별개입니다.">데몬 모드 미확인</span>
      ) : status.mode === 'live' ? (
        <span className={`${styles.badge} ${styles.danger}`}>실거래 LIVE</span>
      ) : (
        <span className={`${styles.badge} ${styles.neutral}`}>모의 {status.mode}</span>
      )}

      {stale ? (
        <span className={`${styles.badge} ${styles.neutral}`}>가동 여부 불명</span>
      ) : status.running ? (
        <span className={`${styles.badge} ${styles.strong}`}>매매 루프 가동</span>
      ) : (
        <span className={`${styles.badge} ${styles.caution}`}>매매 루프 정지</span>
      )}

      {stale && (
        <span className={`${styles.badge} ${styles.danger}`}>
          하트비트 지연 — 손절 감시가 멈춰 있을 수 있습니다
        </span>
      )}

      {/* 드라이런은 mode 와 별개 축이라 함께 뜰 수 있다. **불명을 실거래로 접지 않는다.** */}
      {status.running && status.dryRun == null && (
        <span className={`${styles.badge} ${styles.caution}`}>드라이런 여부 불명</span>
      )}
      {status.dryRun === true && (
        <span className={`${styles.badge} ${styles.caution}`}>DRY RUN — 실거래 아님</span>
      )}
    </div>
  )
}
