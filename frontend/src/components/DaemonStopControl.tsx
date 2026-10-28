import { useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { useDaemonCommand } from '../hooks/useDaemonCommand'
import type { DaemonHeartbeat } from '../lib/types'
import panels from './panels.module.css'
import styles from './DaemonStopControl.module.css'

interface Props {
  client: SupabaseClient
  /** useHeartbeat().data. hb?.running !== true이면 버튼 비활성. */
  hb: DaemonHeartbeat | null
  /** versionSkewOf(hb).schema. true이면 버튼 비활성 + 스키마 경고 문구. */
  schemaSkew: boolean
}

/**
 * 원격 STOP 컨트롤 카드 (단계 3 S3 · §③-5).
 *
 * - `StatusBar`·`SafetyBanners`는 읽기 전용 관측 컴포넌트라 건드리지 않는다.
 * - 확인은 브라우저 confirm으로 충분 — 커스텀 모달을 만들지 않는다(§③-5).
 * - 연타 방지: 클릭 즉시 disabled 잠금 3초 + 진행 중 계속 disabled.
 * - 재기동 안내는 STOP 완료 시 명시한다(§③-3).
 */
export function DaemonStopControl({ client, hb, schemaSkew }: Props) {
  const cmd = useDaemonCommand(client)
  // 연타 방지용 일시 잠금 (3초)
  const [locked, setLocked] = useState(false)

  const isRunning = hb?.running === true
  const inProgress = cmd.stage === 'requested' || cmd.stage === 'claimed'
  const isDone = cmd.stage === 'done'

  /** 버튼 disabled 여부 */
  const disabled = !isRunning || schemaSkew || inProgress || isDone || locked

  /** disabled 이유 문구 (버튼 title 속성용) */
  function disabledReason(): string {
    if (!isRunning) return '데몬이 돌지 않아 중지할 대상이 없습니다.'
    if (schemaSkew) return '데몬이 v5 미만이라 원격 STOP을 처리하지 못합니다. 데몬을 업데이트하세요.'
    if (inProgress) return '중지 요청 중…'
    if (isDone) return '중지 완료. 재기동은 PC에서 GUI를 여세요.'
    return ''
  }

  function handleClick() {
    if (disabled) return

    const confirmed = window.confirm(
      '데몬을 중지합니다. 재기동은 PC에서만 가능합니다. 계속하시겠습니까?',
    )
    if (!confirmed) return

    // 연타 방지: 즉시 잠금 → 3초 후 해제
    setLocked(true)
    window.setTimeout(() => setLocked(false), 3_000)

    void cmd.requestStop()
  }

  return (
    <section className={panels.card}>
      {/* 버튼을 제목 줄에 둔다 — 평소에는 한 줄짜리 카드다(2026-10-28 · 큰 카드에 버튼 하나만 있었다).
          진행·오류 배너와 안내는 그 아래에 그대로 붙는다. */}
      <div className={`${panels.cardHead} ${styles.head}`}>
        <h2 className={panels.cardTitle}>원격 제어</h2>
        <div className={styles.controls}>
          <button
            type="button"
            className={styles.stopButton}
            disabled={disabled}
            title={disabledReason()}
            onClick={handleClick}
          >
            데몬 중지
          </button>

          {/* "다시 시도" — timeout·error 상태에서만 노출 */}
          {(cmd.stage === 'timeout' || cmd.stage === 'error') && (
            <button
              type="button"
              className={styles.retryButton}
              onClick={() => cmd.reset()}
            >
              다시 시도
            </button>
          )}
        </div>
      </div>

      {/* 진행 상태 배너 */}
      {inProgress && (
        <div className={`${panels.banner} ${panels.bannerWarn}`} role="status">
          {cmd.stage === 'requested' && (
            <>
              <span className={panels.bannerTitle}>요청됨</span> — 데몬이 곧 수신합니다.
            </>
          )}
          {cmd.stage === 'claimed' && (
            <>
              <span className={panels.bannerTitle}>데몬 수신</span> — 현재 tick 마감 후 종료됩니다.
            </>
          )}
        </div>
      )}

      {isDone && (
        <div className={panels.banner} role="status">
          <span className={panels.bannerTitle}>중지 완료</span> —{' '}
          <strong>재기동은 PC에서만 가능합니다</strong> — GUI를 여세요.
        </div>
      )}

      {cmd.stage === 'timeout' && (
        <div className={`${panels.banner} ${panels.bannerDanger}`} role="alert">
          <span className={panels.bannerTitle}>시간 초과</span> — {cmd.errorMessage}
        </div>
      )}

      {cmd.stage === 'error' && (
        <div className={`${panels.banner} ${panels.bannerDanger}`} role="alert">
          <span className={panels.bannerTitle}>오류</span> — {cmd.errorMessage}
        </div>
      )}


      {/* 데몬 미가동 시 안내 */}
      {!isRunning && hb !== null && (
        <p className={panels.empty} style={{ marginTop: 'var(--space-3)' }}>
          데몬이 돌지 않아 중지할 대상이 없습니다.
        </p>
      )}

      {/* v5 스키마 미달 안내 */}
      {schemaSkew && (
        <p className={panels.empty} style={{ marginTop: 'var(--space-3)' }}>
          데몬이 v5 미만이라 원격 STOP을 처리하지 못합니다. 데몬을 업데이트하세요.
        </p>
      )}
    </section>
  )
}
