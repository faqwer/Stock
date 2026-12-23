import { useEffect, useLayoutEffect, useRef, useState } from 'react'

import type { EnvState, ModeSwitchOutcome, ModeSwitchPreview } from '../hooks/useSettings'
import { createHold, LIVE_SWITCH_HOLD_MS, type HoldController, type HoldState } from './holdSwitch'
import { MODE_LABEL, paperSwitchConfirmText, switchTargetText } from './kisMode'
import styles from './Settings.module.css'

/**
 * 후보 GO-2 C3 — "거래 모드" 섹션의 전환 UI.
 *
 * - 전제 판정(P1~P7)은 main 이 한다. 여기는 미리보기(쓰기 0 · 원격 GET 0)를 그리고, 전환 IPC 가 다시 검사한 거부 사유를 그대로 보인다.
 *   ⛔ `previewModeSwitch({ remote: true })` 를 부르지 마라 — 자동 호출은 원격을 건드리지 않는다.
 * - paper → live 는 3초 길게 누르기(`holdSwitch.ts`) · live → paper 는 확인창 1회.
 * - ⚠️ 버튼이 있는 것은 실전 승인이 아니다. 전환은 사람만 누른다(자동 호출 경로를 만들지 마라).
 */

interface Props {
  env: EnvState
  busy: boolean
  /** 저장하지 않은 입력이 있다 — 전환은 `.env` 에 저장된 값으로 하므로 먼저 저장·취소하게 한다. */
  dirty: boolean
  outcome: ModeSwitchOutcome | null
  onSwitch: (target: 'paper' | 'live') => Promise<void>
  /** KIS 주소만 모의로 정리(모드 전환 아님). */
  onNormalize: () => void
  onRecheck: () => void
  /** 데몬 자동 START 시각 — main 이 준 값(⛔ 화면에 시각 리터럴 금지). 못 읽었으면 null. */
  autoStartTime?: string | null
}

/** 미리보기는 설정 화면 진입·`env` 변경 때 읽는다(폴링 없음). 옛 `env` 의 미리보기로는 버튼을 열지 않는다. */
export function ModeSwitchPanel(props: Props) {
  const { env } = props
  const [loaded, setLoaded] = useState<{ env: EnvState; preview: ModeSwitchPreview | null; error: string | null } | null>(null)

  useEffect(() => {
    let alive = true
    const fail = (error: string) => alive && setLoaded({ env, preview: null, error })
    window.env.previewModeSwitch().then(
      (res) => {
        if ('error' in res) fail(res.error)
        else if (alive) setLoaded({ env, preview: res, error: null })
      },
      (e: unknown) => fail(e instanceof Error ? e.message : String(e)),
    )
    return () => {
      alive = false
    }
  }, [env])

  const current = loaded?.env === env ? loaded : null
  return <ModeSwitchView {...props} preview={current?.preview ?? null} previewError={current?.error ?? null} />
}

export function ModeSwitchView({
  env,
  busy,
  dirty,
  outcome,
  onSwitch,
  onNormalize,
  onRecheck,
  autoStartTime,
  preview,
  previewError,
}: Props & { preview: ModeSwitchPreview | null; previewError: string | null }) {
  const to = preview?.to ?? null
  const rollbackFailed = outcome !== null && 'error' in outcome && outcome.rollbackFailed === true
  // 화면의 모드와 main 의 판정이 어긋나면(그 사이 .env 가 바뀜) 열지 않는다.
  const disabled =
    !preview || !preview.allowed || preview.from !== env.mode || env.locked || busy || dirty || rollbackFailed

  return (
    <>
      {previewError && <p className={styles.alert}>✕ 전환 조건을 확인하지 못했습니다 — {previewError}</p>}
      {!preview && !previewError && <p className={styles.sectionNote}>전환 조건 확인 중…</p>}

      {preview && preview.blockers.length > 0 && (
        <div className={styles.warn}>
          <strong>▲ 지금은 모드를 전환할 수 없습니다</strong>
          <ul className={styles.blockers}>
            {preview.blockers.map((b) => (
              <li key={`${b.id}:${b.reason}`}>{b.reason}</li>
            ))}
          </ul>
        </div>
      )}

      {preview && to && (
        <div className={styles.switchBox}>
          <p className={styles.switchTarget}>
            전환 대상: <strong>{MODE_LABEL[to]}</strong> · <span className={styles.mono}>{switchTargetText(preview.target)}</span>
          </p>
          <ul className={styles.switchNotes}>
            <li>
              <strong>다음 데몬 START 부터 적용</strong>됩니다. <code>.env</code> 와 상태 폴더를 백업하고, {MODE_LABEL[to]}{' '}
              원장은 새로 시작합니다.
            </li>
            {to === 'live' && (
              <li>
                <strong>GUI 가 켜져 있으면 다음 거래일{autoStartTime ? ` ${autoStartTime}` : ''} 자동 START 로 실계좌 주문이 시작됩니다.</strong>
              </li>
            )}
            <li>
              {to === 'live'
                ? '되돌리기: 같은 자리의 "모의(paper)로 전환" 버튼 — 보유 0, 오늘 데몬이 돌았으면 장후 정산 완료가 조건입니다.'
                : '되돌리기: 같은 자리의 "실전(live)으로 전환"(3초 길게 누르기) 버튼.'}
            </li>
            <li>원격(Supabase) 실거래 보유는 전환을 실행하는 시점에 확인합니다.</li>
          </ul>
          {preview.warnings.map((w) => (
            <p className={styles.warn} key={w}>
              ▲ {w}
            </p>
          ))}
          {dirty && <p className={styles.warn}>▲ 저장하지 않은 입력이 있습니다 — 저장하거나 입력 취소한 뒤 전환하세요.</p>}
          <div className={styles.actions}>
            {to === 'live' ? (
              <HoldButton disabled={disabled} resetKey={preview} onFire={() => onSwitch('live')} />
            ) : (
              <button
                type="button"
                className={`${styles.btn} ${styles.btnPrimary}`}
                disabled={disabled}
                onClick={() => {
                  if (window.confirm(paperSwitchConfirmText(preview.target, preview.warnings))) void onSwitch('paper')
                }}
              >
                모의(paper)로 전환
              </button>
            )}
            <button type="button" className={`${styles.btn} ${styles.btnGhost}`} disabled={busy} onClick={onRecheck}>
              조건 다시 확인
            </button>
          </div>
        </div>
      )}

      {/* 손으로 고친 paper+실전주소 .env 의 출구(§7.1.3). live 의 출구는 위 전환 버튼이다. */}
      {env.baseUrlMismatch && env.mode !== 'live' && (
        <div className={styles.actions}>
          <button type="button" className={styles.btn} disabled={env.locked || busy} onClick={onNormalize}>
            KIS 주소를 모의(paper)로 정리
          </button>
        </div>
      )}

      {outcome && <Outcome outcome={outcome} />}

      <p className={styles.sectionNote}>
        원격 SQL 정리(S-R4) · 장후 점검 · 메인 PC 무장 해제는 <strong>버튼이 대신하지 않습니다</strong> — 직접 하세요.
      </p>
    </>
  )
}

function Outcome({ outcome }: { outcome: ModeSwitchOutcome }) {
  if ('error' in outcome) {
    return (
      <div className={`${styles.alert} ${styles.preWrap}`} role="alert">
        <strong>✕ {outcome.rollbackFailed ? '전환 실패 · 되돌리기도 실패 — 아래 백업 경로를 보관하세요' : '전환하지 못했습니다'}</strong>
        {'\n'}
        {outcome.error}
      </div>
    )
  }
  return (
    <>
      <div className={`${styles.ok} ${styles.preWrap}`} role="status">
        <strong>
          ● 전환했습니다 — {MODE_LABEL[outcome.from]} → {MODE_LABEL[outcome.mode]}
        </strong>
        {`\n다음 데몬 START 부터 적용됩니다.\n.env 백업: ${outcome.envBackup}\n상태 백업: ${outcome.stateBackup ?? '없음(상태 폴더 없었음)'}`}
      </div>
      {outcome.warnings.map((w) => (
        <p className={styles.warn} key={w}>
          ▲ {w}
        </p>
      ))}
    </>
  )
}

/**
 * 3초 길게 누르기 버튼. 판정은 전부 `holdSwitch.ts` 가 하고 여기는 DOM 이벤트를 넘긴다.
 * `onClick` 은 없다 — 클릭(짧은 누름·보조기기 합성 click)으로는 전환되지 않는다.
 */
function HoldButton({ disabled, resetKey, onFire }: { disabled: boolean; resetKey: unknown; onFire: () => Promise<void> }) {
  const [state, setState] = useState<HoldState>({ phase: 'idle', elapsedMs: 0 })
  const fire = useRef(onFire)
  fire.current = onFire
  const hold = useRef<HoldController | null>(null)

  useLayoutEffect(() => {
    const ctl = createHold({
      deps: {
        now: () => performance.now(),
        setTimer: (fn, ms) => window.setTimeout(fn, ms),
        clearTimer: (h) => window.clearTimeout(h as number),
      },
      onFire: () => fire.current(),
      onChange: setState,
    })
    hold.current = ctl
    const onWindowBlur = () => ctl.cancel()
    window.addEventListener('blur', onWindowBlur)
    return () => {
      window.removeEventListener('blur', onWindowBlur)
      ctl.cancel()
    }
  }, [])
  // 잠금·차단 상태가 바뀌거나 전환 대상(미리보기)이 바뀌면 누르던 것은 버린다.
  useLayoutEffect(() => {
    hold.current?.setEnabled(!disabled)
  }, [disabled])
  useLayoutEffect(() => {
    hold.current?.cancel()
  }, [resetKey])

  const holding = state.phase === 'holding'
  const percent = (state.elapsedMs / LIVE_SWITCH_HOLD_MS) * 100
  const seconds = Math.ceil((LIVE_SWITCH_HOLD_MS - state.elapsedMs) / 1000)

  return (
    <button
      type="button"
      className={styles.holdBtn}
      disabled={disabled}
      onPointerDown={(e) => {
        // 터치는 누른 요소에 포인터가 묶여 이탈 이벤트가 안 난다 — 풀어야 밖으로 끌면 취소된다.
        if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
        hold.current?.pointerDown(e.button)
      }}
      onPointerUp={() => hold.current?.cancel()}
      onPointerLeave={() => hold.current?.cancel()}
      onPointerCancel={() => hold.current?.cancel()}
      onContextMenu={(e) => {
        e.preventDefault()
        hold.current?.cancel()
      }}
      onBlur={() => hold.current?.cancel()}
      onKeyDown={(e) => {
        if (hold.current?.keyDown(e.key, e.repeat)) e.preventDefault()
      }}
      onKeyUp={(e) => {
        if (hold.current?.keyUp(e.key)) e.preventDefault()
      }}
    >
      <span className={styles.holdFill} style={{ width: `${percent}%` }} aria-hidden="true" />
      <span className={styles.holdBar} style={{ width: `${percent}%` }} aria-hidden="true" />
      <span className={styles.holdLabel} aria-live="polite">
        {state.phase === 'firing'
          ? '전환 중…'
          : holding
            ? `계속 누르세요 — ${seconds}초`
            : `▲ ${LIVE_SWITCH_HOLD_MS / 1000}초간 눌러 실전(live)으로 전환`}
      </span>
    </button>
  )
}
