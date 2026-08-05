import { useState } from 'react'

import type { UseDaemon } from '../hooks/useDaemon'
import styles from './DaemonControl.module.css'

/**
 * 데몬 제어·관측 패널 (Electron 전용).
 *
 * `frontend/src/components/DaemonControl.tsx`(웹 dev 전용)의 이관본이다. Electron에서는
 * `window.daemon` 채널이 항상 존재하므로(§useDaemon 주석) status가 null인 것은
 * "제어 서버 없음"이 아니라 "첫 조회가 아직 끝나지 않음"뿐이다 — 패널을 숨기지 않고
 * 로딩 표시로 대체한다.
 *
 * 장후 스크립트를 **실행하지 않는다.** 데몬 가동 중 실행하면 재배치가 유실되므로
 * (후보 E-1) 버튼을 만들지 않고, 하트비트의 모드에서 파생한 명령 문자열만 보여준다.
 */

interface Props {
  daemon: UseDaemon
}

function fmtClock(iso: string | null): string {
  if (!iso) return '—'
  const d = new Date(iso)
  return Number.isFinite(d.getTime()) ? d.toLocaleTimeString('ko-KR', { hour12: false }) : '—'
}

function fmtElapsed(startedAt: string | null, now: string): string {
  if (!startedAt) return '—'
  const ms = Date.parse(now) - Date.parse(startedAt)
  if (!Number.isFinite(ms) || ms < 0) return '—'
  const min = Math.floor(ms / 60000)
  const h = Math.floor(min / 60)
  return h > 0 ? `${h}시간 ${min % 60}분` : `${min}분`
}

export default function DaemonControl({ daemon }: Props) {
  const { status, busy, actionError, canStart, canStop, blockReason, start, stop } = daemon
  const [logOpen, setLogOpen] = useState(false)

  if (!status) {
    return (
      <section className={styles.panel}>
        <span className={`${styles.badge} ${styles.badgeIdle}`}>상태 조회 중…</span>
      </section>
    )
  }

  const badge = (() => {
    if (status.startBlocked) {
      return { cls: styles.badgeError, mark: '✕', text: status.startBlocked.reason }
    }
    if (!status.running) return { cls: styles.badgeIdle, mark: '○', text: '데몬 정지' }
    if (status.heartbeatStale) {
      return {
        cls: styles.badgeWarn,
        mark: '▲',
        text: `하트비트 지연 — 마지막 틱 ${fmtClock(status.lastTickAt)}`,
      }
    }
    if (status.owner === 'external') {
      return { cls: styles.badgeWarn, mark: '▲', text: `외부 기동(CLI) · pid ${status.pid}` }
    }
    return {
      cls: styles.badgeRunning,
      mark: '●',
      text: status.dryRun ? '가동 중 · 드라이런' : '가동 중 · 모의(paper)',
    }
  })()

  // 오늘 기동 이력이 없으면 명령을 띄우지 않는다 — 근거 없는 명령이 새 실수의 원천이 된다.
  const postCmds = status.todayHeartbeat
    ? (status.todayHeartbeat.dryRun
        ? ['scripts/settle-day.mjs --dry-run', 'scripts/rollover-lines.mjs --dry-run']
        : ['scripts/settle-day.mjs', 'scripts/rollover-lines.mjs']
      ).map((s) => `node --env-file=.env ${s}`)
    : null

  return (
    <section className={styles.panel}>
      <header className={styles.header}>
        <span className={`${styles.badge} ${badge.cls}`}>
          <span aria-hidden="true">{badge.mark}</span> {badge.text}
        </span>
        <div className={styles.meta}>
          {status.running && status.pid != null && <span>pid {status.pid}</span>}
          {status.running && status.startedAt && (
            <span>가동 {fmtElapsed(status.startedAt, status.serverTime)}</span>
          )}
          {status.lastTickAt && <span>마지막 틱 {fmtClock(status.lastTickAt)}</span>}
        </div>
      </header>

      <div className={styles.actions}>
        <button
          type="button"
          className={styles.btn}
          onClick={() => start(true)}
          disabled={!canStart}
          title={canStart ? '주문을 내지 않고 전 로직을 검증합니다.' : (blockReason ?? '')}
        >
          드라이런 기동
        </button>
        <button
          type="button"
          className={`${styles.btn} ${styles.btnLive}`}
          onClick={() => start(false)}
          disabled={!canStart}
          title={canStart ? '실제 모의계좌 주문이 나갑니다.' : (blockReason ?? '')}
        >
          모의(paper) 기동
        </button>
        <button
          type="button"
          className={`${styles.btn} ${styles.btnStop}`}
          onClick={stop}
          disabled={!canStop}
          title={
            canStop
              ? '데몬을 즉시 종료합니다.'
              : status.owner === 'external'
                ? 'GUI는 자신이 기동한 데몬만 정지합니다.'
                : (blockReason ?? '')
          }
        >
          정지
        </button>
        {busy && <span className={styles.hint}>요청 처리 중…</span>}
      </div>

      {/* GUI가 정지시킬 수 없는 외부 데몬은 명령으로 안내한다(고아 데몬 관리). */}
      {status.owner === 'external' && status.pid != null && (
        <p className={styles.note}>
          외부에서 기동된 데몬이라 GUI에서 정지할 수 없습니다. 종료하려면{' '}
          <code className={styles.code}>Stop-Process -Id {status.pid}</code> · 로그는 해당
          터미널에서 확인하십시오.
        </p>
      )}

      {status.startBlocked && <p className={styles.alert}>{status.startBlocked.detail}</p>}
      {actionError && <p className={styles.alert}>{actionError}</p>}

      {status.lastExit && !status.running && (
        <p className={styles.note}>
          마지막 종료: code {status.lastExit.code ?? '—'} · signal {status.lastExit.signal ?? '—'} ·{' '}
          {fmtClock(status.lastExit.at)}
        </p>
      )}

      {/* 장후 명령 — 실행하지 않고 안내만 한다 */}
      <div className={styles.postRun}>
        <span className={styles.postRunLabel}>장후 정산 명령</span>
        {postCmds ? (
          <>
            {status.running && (
              <p className={styles.warn}>
                데몬 가동 중에는 실행하지 마십시오 — 재배치가 유실됩니다.
              </p>
            )}
            <div className={styles.cmdList}>
              {postCmds.map((cmd) => (
                <div key={cmd} className={styles.cmdRow}>
                  <code className={styles.code}>{cmd}</code>
                  <button
                    type="button"
                    className={styles.copyBtn}
                    onClick={() => navigator.clipboard?.writeText(cmd)}
                  >
                    복사
                  </button>
                </div>
              ))}
            </div>
          </>
        ) : (
          <p className={styles.note}>오늘 데몬 기동 이력 없음</p>
        )}
      </div>

      {status.logTail.length > 0 && (
        <div className={styles.logBlock}>
          <button
            type="button"
            className={styles.logToggle}
            onClick={() => setLogOpen((v) => !v)}
            aria-expanded={logOpen}
          >
            {logOpen ? '▾' : '▸'} 로그 {status.logTail.length}줄
          </button>
          {logOpen && (
            <pre className={styles.log}>
              {status.logTail.join('\n')}
            </pre>
          )}
        </div>
      )}
    </section>
  )
}
