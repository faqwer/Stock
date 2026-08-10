import { useState } from 'react'

import type { UseDaemon } from '../hooks/useDaemon'
import type { UsePremarket } from '../hooks/usePremarket'
import type { PushResponse, UsePush } from '../hooks/usePush'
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
 *
 * ── 웹 갱신(세션 3, 신규) ──
 * `push` 섹션은 W-4(조용한 실패 금지)를 지킨다:
 * - `unchanged`(정상 — 웹이 이미 최신)와 실패(`settle-failed`·`git-failed`)를 다른 톤·표현으로
 *   분리한다(§resultMeta).
 * - `busy`·`blocked`는 `status.lastResult`를 갱신하지 않는다(main이 그렇게 기록한다) — 이
 *   컴포넌트도 그 값을 건드리지 않고, 클릭 직접 응답의 안내(`push.actionError`)로만 보여준다.
 * - `staleToday`는 별도 배지로 상시 노출한다 — 앱이 꺼져 있어 자동 트리거를 놓쳤을 때
 *   사용자가 알아채는 유일한 수단이다.
 * - 드라이런 데몬 가동 중에는(W-2) 클릭 전에 이미 버튼을 막는다 — `daemon.status`로 판정하므로
 *   왕복 없이 즉시 차단·사유 표시가 된다(main도 같은 조건을 W-2로 한 번 더 막는다).
 */

interface Props {
  daemon: UseDaemon
  push: UsePush
  premarket: UsePremarket
}

const RESULT_META: Record<
  'pushed' | 'unchanged' | 'settle-failed' | 'git-failed' | 'unpushed-commits',
  { cls: keyof typeof styles; mark: string; label: string }
> = {
  pushed: { cls: 'pushOk', mark: '●', label: '갱신 완료' },
  unchanged: { cls: 'pushNeutral', mark: '○', label: '변경 없음 — 웹은 이미 최신' },
  'settle-failed': { cls: 'pushFail', mark: '✕', label: '정산 실패' },
  'git-failed': { cls: 'pushFail', mark: '✕', label: 'git 실패' },
  // 실패가 아니라 의도된 중단이다(W-7). 다만 웹이 갱신되지 **않은** 상태이므로
  // 조치가 필요하다는 것이 드러나야 한다 — 톤은 경고, 기호는 오류(✕)와 구분한다.
  'unpushed-commits': { cls: 'pushFail', mark: '⚠', label: '중단 — 푸시되지 않은 커밋' },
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

export default function DaemonControl({ daemon, push, premarket }: Props) {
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

  // ── 웹 갱신(W-2 사전 차단) ──
  // main도 pushSnapshot 내부에서 dryRunDaemonRunning()으로 같은 조건을 한 번 더 막는다(최종
  // 방어선). 여기서는 daemon.status로 왕복 없이 즉시 판정해 "드라이런 결과가 웹에 올라간다"는
  // 오해가 클릭 전에 이미 사라지게 한다.
  const dryRunBlocked = status.running && status.dryRun === true
  const pushDisabled = !push.status || push.busy || push.status.running || dryRunBlocked
  const pushBlockReason = !push.status
    ? '상태 조회 중…'
    : push.busy
      ? '요청 처리 중…'
      : dryRunBlocked
        ? '드라이런 데몬 가동 중 — 정지 후 이용하세요.'
        : push.status.running
          ? '다른 웹 갱신이 진행 중입니다.'
          : null
  // ── 장전 브리핑 ──
  // 데몬 가동 중에는 막는다. 데몬은 틱마다 plan·regime을 다시 읽으므로 지금 갈아치우면
  // 장중에 진입 판정과 손절폭이 바뀐다(main도 같은 조건을 blocked로 한 번 더 막는다).
  const pmRunning = premarket.busy || premarket.status?.running === true
  const pmDisabled = !premarket.status || pmRunning || status.running
  const pmBlockReason = !premarket.status
    ? '상태 조회 중…'
    : pmRunning
      ? '이미 실행 중입니다.'
      : status.running
        ? '데몬 가동 중에는 계획을 다시 만들지 않습니다 — 정지 후 실행하세요.'
        : null
  const pmResult = premarket.status?.lastResult ?? null
  const pmStale = premarket.status?.staleToday === true
  const runPremarket = async () => {
    // 이미 오늘 계획이 있으면 덮어쓴다. 진입가·손절선이 통째로 바뀌는 일이라 한 번 묻는다.
    if (
      premarket.status?.todayPlanExists &&
      !window.confirm(
        '오늘 매매계획이 이미 있습니다.\n\n다시 실행하면 진입가·손절선·수량이 새로 계산되어 덮어써집니다.\n계속할까요?',
      )
    ) {
      return
    }
    await premarket.run()
  }

  const lastResult: PushResponse | null = push.status?.lastResult ?? null
  // main이 busy·blocked를 lastResult에 절대 남기지 않으므로(§usePush 주석) 다섯 가지만 온다.
  // 그럼에도 타입은 전체를 허용하므로 방어적으로 optional 접근한다.
  const resultMeta =
    lastResult && lastResult.result in RESULT_META
      ? RESULT_META[lastResult.result as keyof typeof RESULT_META]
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

      {/* ── 장전 브리핑 (단계 0.5에서 버튼이 붙었다 — 그 전까지 premarket IPC는 호출부가 없었다) ──
          국면 판정 → 종목 선발 → 재무 검증 → 계획 생성 → apply-plan 검증까지 한 번에 돈다.
          **주문은 나가지 않는다.** 데몬 기동은 위 버튼이고, 그 경계가 인간 관문이다. */}
      <div className={styles.pushSection}>
        <span className={styles.postRunLabel}>장전 브리핑 (계획 생성)</span>

        {pmStale && (
          <span className={`${styles.badge} ${styles.badgeWarn} ${styles.staleBadge}`}>
            <span aria-hidden="true">▲</span> 오늘 매매계획이 없습니다 — 실행하지 않으면 데몬이 살
            종목을 모릅니다
          </span>
        )}

        <div className={styles.actions}>
          <button
            type="button"
            className={styles.btn}
            onClick={() => void runPremarket()}
            disabled={pmDisabled}
            title={
              pmDisabled
                ? (pmBlockReason ?? '')
                : '국면 판정부터 계획 검증까지 실행합니다. 주문은 나가지 않습니다.'
            }
          >
            장전 브리핑 실행
          </button>
          {pmRunning && (
            <span className={styles.hint}>
              실행 중… KIS 초당 1건 제한 탓에 수 분 걸립니다. 창을 닫지 마세요.
            </span>
          )}
          {!pmRunning && premarket.status?.todayPlanExists && (
            <span className={styles.hint}>오늘 계획 있음</span>
          )}
        </div>

        {premarket.actionError && <p className={styles.alert}>{premarket.actionError}</p>}

        {pmResult && (
          <div
            className={`${styles.pushResult} ${pmResult.ok ? styles.pushOk : styles.pushFail}`}
          >
            <span aria-hidden="true">{pmResult.ok ? '●' : '✕'}</span>
            <span>
              {pmResult.ok
                ? `계획 생성 완료${pmResult.regime ? ` · ${pmResult.regime}` : ''} · 후보 ${
                    pmResult.candidateCount ?? '?'
                  }종목${pmResult.skippedCount ? ` (게이트 제외 ${pmResult.skippedCount})` : ''}`
                : `실패${pmResult.stage ? ` · ${pmResult.stage} 단계` : ''}`}
            </span>
            <span className={styles.pushResultTime}>
              마지막 실행 {fmtClock(premarket.status?.lastRunAt ?? null)}
            </span>
          </div>
        )}

        {/* 후보 0건이 "정상(게이트가 다 잘랐다)"인지 "이상"인지는 사용자가 알아야 한다. */}
        {pmResult?.ok && pmResult.candidateCount === 0 && (
          <p className={styles.note}>
            통과한 종목이 없습니다 — 오늘은 신규 진입 대상이 없습니다
            {pmResult.reason ? ` (${pmResult.reason})` : ''}. 데몬을 띄워도 새로 사지 않습니다.
          </p>
        )}

        {pmResult && !pmResult.ok && (
          <details className={styles.logBlock}>
            <summary className={styles.logToggle}>
              실패 원인 · {pmResult.stage ?? '?'} 단계 (exit {pmResult.exitCode ?? '—'})
            </summary>
            <pre className={styles.log}>
              {pmResult.stderrTail && pmResult.stderrTail.length > 0
                ? pmResult.stderrTail.join('\n')
                : (pmResult.reason ?? '(출력 없음)')}
            </pre>
          </details>
        )}
      </div>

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

      {/* 웹 갱신(세션 3) — settle-day 재실행 + 단일 파일 커밋·푸시로 Vercel 스냅샷을 올린다. */}
      <div className={styles.pushSection}>
        <span className={styles.postRunLabel}>웹 갱신</span>

        {/* 라벨과 같은 줄에 붙이지 않는다 — 배지가 라벨에 달라붙어 보이면 경고 무게가 죽는다.
            자기 줄을 갖게 해 pushSection의 세로 gap(0.5rem)이 여백으로 그대로 적용된다. */}
        {push.status?.staleToday && (
          <span className={`${styles.badge} ${styles.badgeWarn} ${styles.staleBadge}`}>
            <span aria-hidden="true">▲</span> 오늘 아직 웹 갱신 안 됨 — 버튼으로 만회하세요
          </span>
        )}

        <div className={styles.actions}>
          <button
            type="button"
            className={styles.btn}
            onClick={() => void push.push()}
            disabled={pushDisabled}
            title={
              pushDisabled
                ? (pushBlockReason ?? '')
                : '스냅샷(장후 정산)을 다시 생성하고 웹(Vercel)에 반영합니다.'
            }
          >
            웹 갱신
          </button>
          {push.busy && <span className={styles.hint}>갱신 중…</span>}
        </div>

        {dryRunBlocked && (
          <p className={styles.warn}>
            드라이런 데몬이 가동 중입니다 — 정지 후 웹 갱신이 가능합니다. (푸시 산출물은 항상
            실거래 스냅샷이라 데이터상 위험은 없지만, 혼동을 막기 위해 막아둡니다.)
          </p>
        )}

        {/* busy·blocked의 즉시 안내. status.lastResult(아래 패널)와는 분리해서 보여준다. */}
        {push.actionError && <p className={styles.alert}>{push.actionError}</p>}

        {resultMeta && lastResult && (
          <div className={`${styles.pushResult} ${styles[resultMeta.cls]}`}>
            <span aria-hidden="true">{resultMeta.mark}</span>
            <span>{resultMeta.label}</span>
            {lastResult.commit && <code className={styles.code}>#{lastResult.commit}</code>}
            <span className={styles.pushResultTime}>
              마지막 시도 {fmtClock(push.status?.lastPushAt ?? null)}
            </span>
          </div>
        )}

        {/* W-7 중단 사유. reason 하나가 완결된 문장(몇 건이 밀렸는지 + 조치)이고
            stderrTail이 없으므로 아래 details 블록 대신 여기서 그대로 보여준다. */}
        {lastResult?.result === 'unpushed-commits' && lastResult.reason && (
          <p className={styles.alert}>{lastResult.reason}</p>
        )}

        {/* 실패 원인 — stage·exitCode·stderr 꼬리(main이 자격증명·계좌번호를 마스킹해 보낸다). */}
        {lastResult && (lastResult.result === 'settle-failed' || lastResult.result === 'git-failed') && (
          <details className={styles.logBlock}>
            <summary className={styles.logToggle}>
              실패 원인 · {lastResult.stage ?? '?'} 단계 (exit {lastResult.exitCode ?? '—'})
            </summary>
            <pre className={styles.log}>
              {lastResult.stderrTail && lastResult.stderrTail.length > 0
                ? lastResult.stderrTail.join('\n')
                : '(출력 없음)'}
            </pre>
          </details>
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
