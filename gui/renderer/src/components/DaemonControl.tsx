import { useState } from 'react'

import type { UseDaemon } from '../hooks/useDaemon'
import type { UsePostmarket } from '../hooks/usePostmarket'
import type { UsePremarket } from '../hooks/usePremarket'
import type { UseRollover } from '../hooks/useRollover'
import styles from './DaemonControl.module.css'

/**
 * 데몬 제어·관측 패널 (Electron 전용).
 *
 * `frontend/src/components/DaemonControl.tsx`(웹 dev 전용)의 이관본이다. Electron에서는
 * `window.daemon` 채널이 항상 존재하므로(§useDaemon 주석) status가 null인 것은
 * "제어 서버 없음"이 아니라 "첫 조회가 아직 끝나지 않음"뿐이다 — 패널을 숨기지 않고
 * 로딩 표시로 대체한다.
 *
 * **익일 라인 재배치는 버튼이 소유한다** (단계 2.5 S5). 예전에는 "데몬 가동 중 실행하면
 * 재배치가 유실된다(후보 E-1)"는 이유로 버튼을 만들지 않고 명령 문자열만 보여줬는데, 그
 * 위험은 **버튼을 안 만든다고 사라지지 않았다** — CLI에는 가드가 아예 없다. 설치본에서는
 * `STOCK_ROOT`를 사용자가 직접 걸어야 해서 위험이 하나 더 늘었다(엉뚱한 루트를 재배치하고도
 * 성공으로 끝난다). 그래서 반대로 갔다: 버튼이 데몬 가동 중이면 거부하고, 드라이런 짝을
 * 하트비트에서 자동으로 맞춘다. **정산(`settle-day`)은 아직 명령 문자열 그대로다.**
 *
 * ── 웹 갱신은 없다 (단계 2 S9에서 폐기) ──
 * 스냅샷을 git으로 커밋·푸시해 Vercel에 올리던 섹션이 있었다. 웹이 스냅샷을 읽지 않게 되어
 * (S2b) 읽는 사람 없는 데이터를 자동 커밋·푸시하고 있었으므로 함께 걷어냈다.
 */

interface Props {
  daemon: UseDaemon
  premarket: UsePremarket
  rollover: UseRollover
  postmarket: UsePostmarket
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

/** 마커의 `date`(KST ISO)와 비교할 오늘 날짜. main 의 `kstIsoDate`와 같은 판정이다. */
function todayKst(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date())
}

const PM_STEP_KO: Record<string, string> = {
  ok: '완료',
  alert: '⚠️경보',
  already: '이미 완료',
  failed: '실패',
  skipped: '미실행',
}

export default function DaemonControl({ daemon, premarket, rollover, postmarket }: Props) {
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
  // 재배치(2번)는 아래 버튼이 소유하므로 목록에서 뺐다(단계 2.5 S5) — 같은 일을 하는 두
  // 경로를 나란히 두면 사용자가 **가드가 없는 쪽**(CLI)을 고를 수 있다.
  const postCmds = status.todayHeartbeat
    ? [`node --env-file=.env scripts/settle-day.mjs${status.todayHeartbeat.dryRun ? ' --dry-run' : ''}`]
    : null

  // ── 익일 라인 재배치 ──
  // ★ **드라이런 짝을 화면이 정한다.** 워크플로우 C의 "드라이런으로 돌린 날은 1~3 전부
  //   드라이런"을 사람이 기억하게 두지 않는다 — 빠뜨리면 테스트가 실보유 종목의 손절선을
  //   바꾼다. 오늘 기동 이력이 없으면 짝을 알 수 없으므로 **아예 실행하지 않는다**(추측 금지).
  //
  // ★★ **다만 하트비트 하나로 끝내지 않는다**(리뷰 차단 지적). 그것은 오늘 **마지막** 기동의
  //    모드라, 오전 실거래 → 오후 드라이런 테스트를 한 날에는 대상이 드라이런으로 잡히고
  //    **실보유 포지션은 손대지 않은 채 "완료"로 끝난다.** 그래서 반대편 파티션에 남은
  //    포지션 수를 함께 보여주고, 남아 있으면 그쪽도 돌릴 수 있게 한다.
  // ── 장후 정산 자동 패스 (후보 Y-5) ──
  // ★ **모드를 화면이 정하지 않는다** — `run()`에 인자가 없고 main이 하트비트에서 읽는다.
  //   여기서 보여주는 것은 사실뿐이다: 오늘 패스가 돌았는가, 지금 눌러도 되는가.
  const pmk = postmarket.status
  const pmkToday = pmk?.marker && pmk.marker.date === todayKst() ? pmk.marker : null
  const pmkLine = pmkToday
    ? `오늘 장후 정산: ${
        pmkToday.dryRun === null ? '미실행' : PM_STEP_KO[pmkToday.steps.settle] ?? '?'
      }${pmkToday.finishedAt ? ` ${fmtClock(pmkToday.finishedAt)}` : ''}${
        pmkToday.dryRun === null ? '' : ` (${pmkToday.dryRun ? '드라이런' : '실거래'})`
      } · 재배치 ${PM_STEP_KO[pmkToday.steps.rollover] ?? '?'} · 코어 ${
        PM_STEP_KO[pmkToday.steps.core] ?? '?'
      }`
    : '오늘 장후 정산: 미실행'
  const pmkBlockReason = status.running
    ? '데몬 가동 중에는 정산하지 않습니다 — 캔들이 조용히 0건으로 건너뛰고 재배치가 유실됩니다.'
    : pmk === null
      ? '상태 조회 중…'
      : pmk.todayDryRun === null
        ? '오늘 데몬 기동 이력이 없어 드라이런 여부를 확정할 수 없습니다.'
        : null
  const pmkDisabled = postmarket.busy || status.running || pmk === null || pmk.todayDryRun === null

  const ro = rollover.status
  const roDryRun = ro?.todayDryRun ?? null
  const roDisabled = rollover.busy || status.running || ro === null
  const roBlockReason = status.running
    ? '데몬 가동 중에는 재배치하지 않습니다 — 데몬이 같은 파일을 덮어써 손절선 상향이 유실됩니다.'
    : ro === null
      ? '상태 조회 중…'
      : roDryRun === null
        ? '오늘 데몬 기동 이력이 없어 드라이런 여부를 확정할 수 없습니다 — 미리보기만 가능합니다.'
        : null
  // 반대편(대상이 아닌) 파티션. 거기 포지션이 남아 있으면 그날 §6.4가 반쪽만 도는 것이다.
  const roOther =
    ro && roDryRun !== null
      ? {
          dryRun: !roDryRun,
          label: roDryRun ? '실거래' : '드라이런',
          count: roDryRun ? ro.counts.real : ro.counts.dryrun,
          rolled: roDryRun ? ro.rolledToday.real : ro.rolledToday.dryrun,
        }
      : null
  const roTargetRolled =
    ro && roDryRun !== null ? (roDryRun ? ro.rolledToday.dryrun : ro.rolledToday.real) : false

  // ── 장전 브리핑 (+ 후보 AH: 장중 편성) ──
  // ★ 활성 여부의 권위는 main 의 `gate.allowed` 하나다 — 여기서 `code`로 조건을 다시
  //   조립하지 않는다(스펙 §7 6번). `gate` 자체가 없으면(구 main·첫 조회 전) **비활성**이
  //   안전한 쪽이다 — `?? false`류 세탁으로 "허용"을 기본값 삼지 않는다.
  const pmGate = premarket.status?.gate
  const pmDisabled = !premarket.status || premarket.busy || pmGate?.allowed !== true
  // 사유 문구는 `gate.reason` 을 그대로 옮긴다 — main 의 `evaluatePremarketGate` 가 유일한
  // 소유자다(문구 사본이 두 벌이 되면 다음에 한쪽만 고쳐진다). 아래 세 갈래는 gate 자체가
  // 없을 때(로딩 중 · 클릭 왕복 중 · 구 main)의 자리표시자일 뿐 사유를 새로 짓지 않는다.
  const pmBlockReason = !premarket.status
    ? '상태 조회 중…'
    : premarket.busy
      ? '요청을 처리하는 중입니다…'
      : (pmGate?.reason ?? (pmGate ? null : '실행 가부를 판정할 수 없습니다 — GUI를 재시작하세요.'))
  const pmResult = premarket.status?.lastResult ?? null
  const pmStale = premarket.status?.staleToday === true
  const runPremarket = async () => {
    // C-1 (§5.4 표) — 오늘 계획이 있으면 덮어쓴다는 경고. 축 5 개정으로 게이트 2번
    // (`TODAY_PLAN`)이 이제 버튼 자체를 막아 **도달 불가**가 됐지만, 렌더러·main 이
    // desync 됐을 때(F-17)의 이중 방어로 남긴다. ⛔ 지우지 마라.
    if (
      premarket.status?.todayPlanExists &&
      !window.confirm(
        '오늘 매매계획이 이미 있습니다.\n\n다시 실행하면 진입가·손절선·수량이 새로 계산되어 덮어써집니다.\n계속할까요?',
      )
    ) {
      return
    }

    // C-2·C-3 (§5.4) — 해당하는 줄만 **하나의 confirm** 에 합성한다. 둘 다 "허용된 실행"에
    // 얹는 부가 경고라 사유의 소유자가 아니고(=사유 문구 사본이 아니다), 판정 자체는
    // main 의 gate 가 이미 끝냈다(둘 다 여기서는 안내일 뿐 차단이 아니다).
    // ⛔ 렌더러가 시각·달력을 판정하지 않는다(§5.4.1) — `watchGapRisk` 는 main 이 거래일·
    //    개장 시각·편성 상한을 함께 보고 내려준 값이고, 여기서는 문구만 합성한다.
    const lines: string[] = []
    const pm = premarket.status
    if (pm?.watchGapRisk === true) {
      lines.push(
        `편성에 최대 10분이 걸리고 그동안 데몬을 켤 수 없습니다. 보유 ${pm.positionCount}종목의 ` +
          '손절 감시 시작이 그만큼 늦어집니다.',
      )
    }
    if (premarket.status?.todayRegime === 'DOWNTREND') {
      lines.push('지금 국면은 DOWNTREND 라 신규 진입 후보가 0건입니다.')
    }
    if (lines.length > 0 && !window.confirm(`${lines.join('\n\n')}\n\n계속할까요?`)) {
      return
    }

    await premarket.run()
  }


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

      {/* ── 자동 START 놓침 배지 (WORK-2026-08-18 U-2) ──
          08:50 트리거는 소급 실행되지 않는다. 늦게 켠 사용자가 "자동으로 켜졌겠지" 라고
          오해하지 않게 배지로 알린다 — 브리핑 staleToday 와 같은 패턴이다. */}
      {status.autoStart.staleToday && !status.running && (
        <span className={`${styles.badge} ${styles.badgeWarn} ${styles.staleBadge}`}>
          <span aria-hidden="true">▲</span> 오늘 데몬 자동 START({status.autoStart.triggerTime})를
          놓쳤습니다 — 소급 실행되지 않습니다. 수동으로 기동하세요.
        </span>
      )}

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
          {(premarket.busy || premarket.status?.running === true) && (
            <span className={styles.hint}>
              실행 중… KIS 초당 1건 제한 탓에 수 분 걸립니다. 창을 닫지 마세요.
            </span>
          )}
          {!(premarket.busy || premarket.status?.running === true) &&
            premarket.status?.todayPlanExists && <span className={styles.hint}>오늘 계획 있음</span>}
        </div>

        {/* 비활성 사유(§7 6번) — main `gate.reason` 을 그대로 보인다. 실행 중 힌트와 겹치는
            문구는 두 번 보여주지 않는다. */}
        {pmDisabled && !(premarket.busy || premarket.status?.running === true) && pmBlockReason && (
          <p className={styles.note}>{pmBlockReason}</p>
        )}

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

      {/* ── 익일 라인 재배치 (§6.4 · 단계 2.5 S5) ──
          설치본에서는 코드 루트와 데이터 루트가 갈라져, CLI로 돌리려면 사용자가 STOCK_ROOT를
          직접 걸어야 한다. 빠뜨리면 **엉뚱한 루트의 빈 state/를 재배치하고도 성공으로 끝난다.**
          그래서 GUI가 spawn을 소유한다. */}
      <div className={styles.pushSection}>
        <span className={styles.postRunLabel}>익일 라인 재배치 (장후)</span>

        {/* ── 장후 정산 자동 패스 (후보 Y-5) ──
            정상 경로는 GUI 타이머다. 이 버튼은 **복구 경로**이고 같은 `runPostmarketPass`를
            부른다 — 두 번째 실행 경로를 만들면 가드가 갈라진다. 재배치의 `rolledOverAt`
            가드는 여기서도 그대로다(`force: false`) — 의도적 재실행은 아래 버튼이 소유한다. */}
        <p className={styles.note}>
          거래일 <strong>15:50~22:00</strong> 창에 GUI가 정산 → 재배치 → 코어 편성을 한 번
          자동 실행합니다(데몬이 스스로 끝난 뒤). 아래 버튼은 그 패스가 실패했을 때의
          복구용입니다.
        </p>

        <div className={styles.actions}>
          <button
            type="button"
            className={styles.btn}
            onClick={() => void postmarket.run()}
            disabled={pmkDisabled}
            title={pmkBlockReason ?? '정산 → 재배치 → 코어 편성을 순서대로 1회 실행합니다.'}
          >
            장후 정산 지금 실행
          </button>
          <span className={styles.hint}>{pmkLine}</span>
          {postmarket.busy && (
            <span className={styles.hint}>실행 중… (코어 편성일에는 최대 1시간)</span>
          )}
        </div>

        {pmkBlockReason && !postmarket.busy && <p className={styles.note}>{pmkBlockReason}</p>}
        {postmarket.actionError && <p className={styles.alert}>{postmarket.actionError}</p>}

        <p className={styles.note}>
          당일 팔리지 않은 포지션의 손절·익절선을 룰로 다시 놓습니다.{' '}
          <strong>손절선은 올라가기만 하고 내려가지 않습니다.</strong> 정산을 먼저 돌린 뒤
          실행하세요.
        </p>

        <div className={styles.actions}>
          <button
            type="button"
            className={styles.btn}
            onClick={() => void rollover.run({ dryRun: roDryRun === true, preview: true })}
            disabled={rollover.busy || status.running || ro === null}
            title={roBlockReason ?? '계산 결과만 보여주고 저장하지 않습니다.'}
          >
            미리보기
          </button>
          <button
            type="button"
            className={styles.btn}
            onClick={() =>
              void rollover.run({
                dryRun: roDryRun === true,
                preview: false,
                // 오늘 이미 돌았으면 스크립트가 거부한다. 그걸 뚫는 것은 **명시적 재실행**이다
                // — 버튼 문구가 바뀌므로 사용자가 무엇을 하는지 알고 누른다.
                force: roTargetRolled,
              })
            }
            disabled={roDisabled || roDryRun === null}
            title={roBlockReason ?? '재배치 결과를 저장합니다.'}
          >
            {roTargetRolled ? '다시 재배치 (오늘 이미 실행됨)' : '재배치 실행'}
          </button>
          {/* 어느 파티션을 건드리는지 **누르기 전에** 보인다. 배지 없이 실행 버튼만 두면
              드라이런과 실거래를 구분할 방법이 화면에 없다. */}
          {roDryRun !== null && ro && (
            <span className={roDryRun ? styles.hint : styles.warn}>
              대상: {roDryRun ? '드라이런' : '실거래'} 포지션{' '}
              {roDryRun ? ro.counts.dryrun : ro.counts.real}건 (오늘 데몬 기동 기준)
            </span>
          )}
          {rollover.busy && <span className={styles.hint}>실행 중…</span>}
        </div>

        {roBlockReason && !rollover.busy && <p className={styles.note}>{roBlockReason}</p>}

        {/* ★ 반대편 파티션에 포지션이 남아 있으면 그날 §6.4가 반쪽만 돈 것이다.
            조용히 넘어가면 그쪽 손절선이 어제 값에 머무는데 화면은 "완료"라고 말한다. */}
        {roOther && roOther.count > 0 && !roOther.rolled && (
          <p className={styles.alert}>
            ▲ <strong>{roOther.label}</strong> 파티션에도 포지션 {roOther.count}건이 남아 있습니다
            — 오늘 재배치되지 않았습니다.{' '}
            <button
              type="button"
              className={styles.copyBtn}
              onClick={() =>
                void rollover.run({ dryRun: roOther.dryRun, preview: false, force: false })
              }
              disabled={roDisabled}
            >
              {roOther.label}도 재배치
            </button>
          </p>
        )}

        {rollover.actionError && <p className={styles.alert}>{rollover.actionError}</p>}

        {rollover.last?.output && rollover.last.output.length > 0 && (
          <details className={styles.logBlock} open>
            <summary className={styles.logToggle}>
              {rollover.last.ok
                ? `${rollover.last.preview ? '미리보기' : '재배치 완료'} · ${
                    rollover.last.dryRun ? '드라이런' : '실거래'
                  }${rollover.last.result === 'alert' ? ' · ⚠️ 손절선 없는 포지션 있음' : ''}`
                : `실패 (exit ${rollover.last.exitCode ?? '—'})`}
              {rollover.last.at ? ` · ${fmtClock(rollover.last.at)}` : ''}
            </summary>
            <pre className={styles.log}>{rollover.last.output.join('\n')}</pre>
          </details>
        )}
      </div>

      {/* 장후 정산 — 아직 버튼이 없다. 실행하지 않고 안내만 한다 */}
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
