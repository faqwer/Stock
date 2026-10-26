import type { ReactNode } from 'react'
import type { Freshness } from '../lib/freshness'
import type { DaemonHeartbeat } from '../lib/types'
import styles from './panels.module.css'

/**
 * 헤더 상태줄 — **모드·가동 여부·하트비트.**
 *
 * ★ **웹의 모든 화면이 이 줄을 단다**(§7). `live` 배지는 어느 화면에서도 사라지지 않아야 하고,
 *   하트비트 배지도 마찬가지다 — 로그를 읽거나 캡처하는 몇 분 사이에 데몬이 죽어도 화면이
 *   그 사실을 계속 말해야 한다. Main 안에 지역 함수로 두었더니 S7의 로그 화면이 이 줄 없이
 *   전체 화면을 대체했다(리뷰 차단). 화면이 늘어날 때마다 같은 실수가 나지 않게 여기로 옮긴다.
 *
 * @param children 화면별 추가 컨트롤(예: 메인의 드라이런 토글). 없으면 배지 3개만.
 *
 * 활성 전략 배지는 두지 않는다(2026-10-21 사용자 판정 · GUI 헤더와 같게) — 전략은 운용 원칙 탭이 보여 준다.
 */
export function StatusBar({
  hb,
  freshness,
  children,
}: {
  hb: DaemonHeartbeat | null
  freshness: Freshness
  children?: ReactNode
}) {
  return (
    <div className={styles.statusRow}>
      <ModeBadge mode={hb?.mode ?? null} />
      <RunningBadge running={hb?.running ?? null} stale={freshness.state === 'stale'} />
      <HeartbeatBadge state={freshness.state} label={freshness.label} />
      {children}
    </div>
  )
}

/**
 * ★ **`live` 배지는 어느 화면에서도 사라지지 않아야 한다**(§7). 모드를 모르는 상태(하트비트
 *   없음)를 `paper`로 접지 않는 이유도 같다 — 모르면 모른다고 쓴다.
 *
 * **`running`과 달리 stale이어도 그대로 보인다.** 모드는 재기동해도 거의 바뀌지 않는 값이고,
 * 낡았다는 이유로 `live` 배지를 감추는 쪽이 훨씬 위험하다 — 두 값의 위험 방향이 반대다.
 */
function ModeBadge({ mode }: { mode: string | null }) {
  if (mode == null) return <span className={`${styles.badge} ${styles.toneNeutral}`} title="하트비트가 없거나 신뢰할 수 없어 데몬의 거래 모드를 모릅니다.">데몬 모드 미확인</span>
  if (mode === 'live') return <span className={`${styles.badge} ${styles.toneDanger}`}>실거래 LIVE</span>
  if (mode === 'paper') return <span className={`${styles.badge} ${styles.toneNeutral}`}>모의 paper</span>
  return <span className={`${styles.badge} ${styles.toneCaution}`}>{mode}</span>
}

/**
 * ★ **하트비트가 낡으면 이 값도 낡았다.**
 *
 * 비정상 종료(크래시·정전·hang)는 `running: false`를 남기지 못한다 — 마지막으로 쓴 행이 `가동 중`인 채로
 * 얼어붙는다. (정상 종료가 남긴 `false` 는 `freshnessOf` 가 `stopped` 로 가르고, 그때는 낡았어도
 * `매매 루프 정지` 가 사실이므로 그대로 보인다 — 후보 `CW`.) 그대로 초록 배지를 보이면 "응답 없음" 배너 바로 옆에서 "아직 돌고 있다"고
 * 말하는 셈이고, 사용자는 더 안심되는 쪽을 믿기 쉽다.
 *
 * **틀리는 방향이 한쪽뿐이다** — 살아 있지 않으면 `false`를 쓸 수도 없으므로, stale일 때의
 * `true`는 거짓 안심이고 `false`는 사실이다. 어느 쪽이든 지금 상태의 근거가 아니므로 불명으로
 * 접는다(fail-closed).
 */
function RunningBadge({ running, stale }: { running: boolean | null; stale: boolean }) {
  if (running == null) return null
  if (stale) return <span className={`${styles.badge} ${styles.toneNeutral}`}>가동 여부 불명</span>
  return running ? (
    <span className={`${styles.badge} ${styles.toneStrong}`}>매매 루프 가동</span>
  ) : (
    <span className={`${styles.badge} ${styles.toneCaution}`}>매매 루프 정지</span>
  )
}

function HeartbeatBadge({ state, label }: { state: Freshness['state']; label: string }) {
  // `stopped`(정상 종료)는 중립 — 경보색은 응답 없음(`stale`) 하나에만 쓴다(후보 `CW`).
  const tone =
    state === 'ok' ? styles.toneStrong : state === 'stale' ? styles.toneDanger : styles.toneNeutral
  return (
    <span className={`${styles.badge} ${tone}`}>
      <span className={styles.dot} aria-hidden="true" />
      {label}
    </span>
  )
}
