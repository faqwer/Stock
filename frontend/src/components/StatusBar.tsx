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
      <StrategyBadge activeKey={hb?.active_strategy_key ?? null} stale={freshness.state === 'stale'} />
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
  if (mode == null) return <span className={`${styles.badge} ${styles.toneNeutral}`}>모드 불명</span>
  if (mode === 'live') return <span className={`${styles.badge} ${styles.toneDanger}`}>실거래 LIVE</span>
  if (mode === 'paper') return <span className={`${styles.badge} ${styles.toneNeutral}`}>모의 paper</span>
  return <span className={`${styles.badge} ${styles.toneCaution}`}>{mode}</span>
}

/**
 * ★ **하트비트가 낡으면 이 값도 낡았다.**
 *
 * 데몬은 멈출 때 `running: false`를 남기지 못한다 — 마지막으로 쓴 행이 `가동 중`인 채로
 * 얼어붙는다. 그대로 초록 배지를 보이면 "응답 없음" 배너 바로 옆에서 "아직 돌고 있다"고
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

/**
 * 활성 전략 배지 (§④ S3).
 *
 * 데몬 하트비트가 국면별 활성 매핑을 결정해 `active_strategy_key` 로 매 하트비트에 실어 보낸다
 * (§④ S2). 여기서는 그 값을 그대로 표시한다 — 이름을 발명하거나 국면에서 유도하지 않는다
 * (데몬이 무엇을 쓰고 있는지 진실은 하트비트 하나다).
 *
 * **매핑 실패 또는 하락장 매핑이 비었을 때 `null`**(§0 D-2 · C-3): 신규 진입이 자연 스킵되는 상태다.
 * DOWNTREND 라도 하락장 매핑에 활성 전략이 있으면 그 키가 온다(`CN-4` — 데몬 `resolveActiveStrategies` 첫 원소).
 * "전략 없음" 이라고 접지 않고 배지를 뺀다 — 하트비트가 계속 오면 배지도 계속 없다.
 *
 * **stale 이면 회색으로 접는다.** 낡은 하트비트의 전략 이름을 강조해 보이면 사용자가 "지금
 * 이 전략으로 매매 중" 이라고 오독한다 — RunningBadge 와 같은 규약(위험 방향).
 */
function StrategyBadge({ activeKey, stale }: { activeKey: string | null; stale: boolean }) {
  if (activeKey == null) return null
  const tone = stale ? styles.toneNeutral : styles.toneStrong
  return (
    <span className={`${styles.badge} ${tone}`} title="데몬이 현재 매매에 쓰는 전략">
      전략 {activeKey}
    </span>
  )
}

function HeartbeatBadge({ state, label }: { state: Freshness['state']; label: string }) {
  const tone =
    state === 'ok' ? styles.toneStrong : state === 'stale' ? styles.toneDanger : styles.toneNeutral
  return (
    <span className={`${styles.badge} ${tone}`}>
      <span className={styles.dot} aria-hidden="true" />
      {label}
    </span>
  )
}
