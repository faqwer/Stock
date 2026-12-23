import { useState, type ReactNode } from 'react'
import type { SettingsSection } from './SettingsView'

import type { BoardState } from '../hooks/useBoard'
import type { UseDaemon } from '../hooks/useDaemon'
import { useKeepAwake } from '../hooks/useKeepAwake'
import type { UsePostmarket } from '../hooks/usePostmarket'
import type { UsePremarket } from '../hooks/usePremarket'
import type { UseRollover } from '../hooks/useRollover'
import type { UseSync } from '../hooks/useSync'
import { unknownRemotePositions } from '../lib/unknownRemotePositions'
import { money } from '../shared/lib/format'
import { DOWNTREND_EXCEPTION_MAX_POSITIONS } from '../shared/lib/operatingRules'
import type { PositionRow } from '../types/daemon'
import { runningBadgeText, startButtonView, type KisModeView } from './kisMode'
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
  /** 설정(.env)의 거래 모드 — 기동 버튼 이름의 원천(`envModeView`). 확인창은 누른 순간 다시 읽는다(`useDaemon.start`). */
  modeView: KisModeView
  premarket: UsePremarket
  rollover: UseRollover
  postmarket: UsePostmarket
  sync: UseSync
  /** 실거래 파티션의 원격 보유(보드 60초 판독 재사용). 드라이런 파티션이면 호출부가 `null` 을 넘긴다. */
  remotePositions: BoardState<PositionRow> | null
  /**
   * 하락장 전용 전략(`CN`)이 로컬 전략 파일 상태 — `on` 켜짐 · `off` 꺼짐 · `none` 행 없음 · `null` 전략 파일을 못 읽음(모름).
   * 판정은 호출부가 이미 받은 전략 행으로 한다 — 이 컴포넌트는 문구만 고른다(시각·달력 재판정 금지 · `AH`).
   */
  downtrendStrategy: 'on' | 'off' | 'none' | null
  /** 차단 상자의 "설정에서 고치기" — 설정 화면의 해당 구역을 연다(후보 CZ R1). 없으면 버튼을 내지 않는다. */
  onOpenSettings?: (section: SettingsSection) => void
}

/**
 * 기동 차단 사유 → 고칠 설정 구역(후보 CZ §2 · 1벌). 키는 main `checkStartBlocked` 의 `reason` 리터럴이다
 * (G-CZ2 가 대조한다). **알려진 값만** 매핑한다 — 모르는 사유·지연 사유(재배치·편성 실행 중)는 버튼 없음.
 */
const BLOCK_SECTION: Record<string, SettingsSection> = {
  '.env 판독 실패': 'kis',
  '.env 없음': 'kis',
  '필수 설정 누락': 'kis',
  '거래 모드 판독 불가': 'mode',
  '셸 환경변수 모드 충돌': 'mode',
  '모드·주소 불일치': 'mode',
  '모드 전환 미완료': 'mode',
}

function blockSectionOf(reason: string): SettingsSection | null {
  return Object.prototype.hasOwnProperty.call(BLOCK_SECTION, reason) ? BLOCK_SECTION[reason] : null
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

/**
 * 장전 브리핑 단계 상태 5종(AG §7 T4).
 *
 * **판정 재료는 산출물·결과·게이트뿐이다** — ⛔ 여기서 시각·달력을 재지 마라. 시각이 들어가는
 * 판정(2단계 슬롯 경과·거래일)은 전부 main 이 소유하고 `premarket:status` 로 내려온다
 * (`watchGapRisk` 와 같은 소유권 축 · 렌더러 사본이 토요일 거짓 경고를 냈다).
 */
type StageState = 'pending' | 'running' | 'done' | 'failed' | 'blocked'

/** 색과 **라벨을 둘 다** 준다 — 색만으로 가르면 색각 이상 사용자에게 상태가 사라진다. */
const STAGE_STATE_VIEW: Record<StageState, { label: string; mark: string; cls: string }> = {
  pending: { label: '대기', mark: '○', cls: styles.badgeIdle },
  running: { label: '실행 중', mark: '◐', cls: styles.badgeBusy },
  done: { label: '완료', mark: '●', cls: styles.badgeDone },
  failed: { label: '실패', mark: '✕', cls: styles.badgeError },
  blocked: { label: '차단', mark: '⊘', cls: styles.badgeWarn },
}

const PM_STEP_KO: Record<string, string> = {
  ok: '완료',
  alert: '⚠️경보',
  already: '이미 완료',
  failed: '실패',
  skipped: '미실행',
}

export default function DaemonControl({
  daemon,
  modeView,
  premarket,
  rollover,
  postmarket,
  sync,
  remotePositions,
  downtrendStrategy,
  onOpenSettings,
}: Props) {
  const { status, busy, actionError, canStart, canStop, blockReason, start, stop } = daemon
  const morningSuspend = useKeepAwake().status?.morningSuspend ?? null
  const [logOpen, setLogOpen] = useState(false)

  if (!status) {
    return (
      <section className={styles.panel}>
        <span className={`${styles.badge} ${styles.badgeIdle}`}>상태 조회 중…</span>
      </section>
    )
  }

  const badge = (() => {
    // 후보 CZ R2 — 배지는 상태만 말한다. 사유·본문·고칠 곳은 아래 차단 상자 1곳이 말한다(같은 사유 3중 표시 제거).
    // 돌고 있는 데몬의 상태(하트비트·외부·가동 중)가 먼저다 — 차단은 "새로 기동할 수 없다" 는 말이라 정지일 때만 배지가 된다
    // (CLI 로 뜬 데몬이 도는 중에 "기동 불가" 가 "가동 중" 을 가리면 안 된다 · 차단 상자는 그대로 아래에 뜬다).
    if (!status.running) {
      return status.startBlocked
        ? { cls: styles.badgeError, mark: '✕', text: '기동 불가' }
        : { cls: styles.badgeIdle, mark: '○', text: '데몬 정지' }
    }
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
      text: runningBadgeText(status.mode, status.dryRun),
    }
  })()

  // ⛔ **장후 정산 CLI 명령 안내를 되살리지 마라 (2026-09-22).** 재배치(2번)를 단계 2.5 S5 가
  //    같은 이유로 이미 뺐고, 후보 Y-5 가 `settle-day` 까지 자동 패스 + 수동 버튼으로 덮으면서
  //    마지막 하나도 근거를 잃었다 — **같은 일을 하는 두 경로를 나란히 두면 사용자가 가드가
  //    없는 쪽(CLI)을 고를 수 있다.** 버튼 경로는 드라이런 짝·동시 실행·데몬 생존 가드를
  //    통과하지만 복사된 명령은 그 전부를 우회한다. CLI 는 `docs/COMMANDS.md` 가 소유한다.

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
      } · 주도주 L1 ${PM_STEP_KO[pmkToday.steps.leader ?? 'skipped'] ?? '?'} · 재배치 ${PM_STEP_KO[pmkToday.steps.rollover] ?? '?'} · 종목마스터 ${
        PM_STEP_KO[pmkToday.steps.master ?? 'skipped'] ?? '?'
      } · 동기화 ${PM_STEP_KO[pmkToday.steps.sync] ?? '?'}`
    : '오늘 장후 정산: 미실행'
  const pmkBlockReason = status.running
    ? '데몬 가동 중에는 정산하지 않습니다 — 캔들이 조용히 0건으로 건너뛰고 재배치가 유실됩니다.'
    : pmk === null
      ? '상태 조회 중…'
      : pmk.todayDryRun === null
        ? '오늘 데몬 기동 이력이 없어 드라이런 여부를 확정할 수 없습니다.'
        : null
  const pmkDisabled = postmarket.busy || status.running || pmk === null || pmk.todayDryRun === null

  // ── 상태 동기화 배지 (후보 AU R4-3·R4-4·R4-5) ──
  // ★ **한 줄이다 — 새 탭·새 카드를 만들지 않는다.** 원천은 `state/sync-last.json`
  //   (관측 전용 · 판정 입력 아님) — 판정은 전부 `scripts/sync-state.mjs` 가 갖는다.
  const sc = sync.status?.last
  const scToday = sc && sc.date === todayKst() ? sc : null
  const syncBadge = !scToday
    ? { cls: styles.badgeIdle, mark: '○', text: '오늘 동기화 없음' }
    : scToday.result === 'synced'
      ? { cls: styles.badgeDone, mark: '●', text: `동기화됨 (${fmtClock(scToday.at)})` }
      : scToday.result === 'unchanged'
        ? { cls: styles.badgeDone, mark: '●', text: '변경 없음' }
        : scToday.result === 'unconfigured'
          ? { cls: styles.badgeIdle, mark: '○', text: '미설정' } // 중립 — 경고색 금지(실패 아님)
          : scToday.result === 'remote-live'
            ? { cls: styles.badgeIdle, mark: '○', text: '다른 PC 가동 중 — 건너뜀' }
            : scToday.result === 'failed'
              ? { cls: styles.badgeError, mark: '✕', text: `실패 — ${scToday.summary}` }
              : { cls: styles.badgeWarn, mark: '▲', text: '충돌 — 아래에서 확인하십시오' }
  // `--adopt` 로 풀리는 충돌일 때만 버튼을 보인다(R2-8 — 포지션·국면·팩터 충돌엔 버튼이 없다).
  const syncConflict = scToday?.result === 'conflict' ? scToday : null
  const syncAdoptable = syncConflict?.adoptable === true
  const confirmSyncAdopt = (direction: 'remote' | 'local') => {
    const label = direction === 'remote' ? '원격' : '이 PC'
    // R4-5 — 차이는 이미 위에 펼쳐 보이고 있다. 이 확인은 **덮어쓰기 1단계**다.
    if (
      !window.confirm(
        `${label} 값을 기준으로 이 PC 와 원격의 설정·전략을 맞춥니다.\n반대쪽 값은 덮어써집니다.\n\n계속할까요?`,
      )
    ) {
      return
    }
    void sync.adopt(direction)
  }

  // ── 원격에 이 PC 가 모르는 실거래 보유 (후보 BT-2 R1·R2) ──
  // 표시 전용 — START(수동·자동) 의 가능 여부·disabled·확인창에 엮지 않는다(R5).
  const unknownRemote =
    !status.running &&
    status.positionsSource === 'real' &&
    remotePositions !== null &&
    !remotePositions.loading &&
    remotePositions.error === null
      ? unknownRemotePositions(remotePositions.rows, status.positions)
      : null
  const unknownShown = unknownRemote !== null && unknownRemote.length > 0 ? unknownRemote : null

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

  // ── 2단계 상태 패널 (AG §7 T4) ──────────────────────────────────────────
  const pmSt = premarket.status
  // ⛔ `stageTimes[i]` 를 무방비로 파고들지 마라 — 구 main 은 이 필드를 주지 않고, 이 패널의
  //    렌더 크래시는 **START 경로 상실**이다(렌더러에 ErrorBoundary 가 0건이다).
  const pmStageTimes: readonly unknown[] = Array.isArray(pmSt?.stageTimes) ? pmSt.stageTimes : []
  const stageTime = (i: number): string | null => {
    const t = pmStageTimes[i]
    return typeof t === 'string' ? t : null
  }
  // 결과 숫자는 **그 단계의 것일 때만** 읽는다. `stageNo` 가 없으면 미지다 — 어느 단계의
  // 후보 수·예산인지 추측해서 붙이면 화면이 사실이 아닌 것을 말한다.
  //
  // 🚨 **오늘 것이 아니면 읽지 않는다.** `lastResult` 는 앱 수명 동안 살고 날짜 경계에서
  //    비워지지 않는데 GUI 상주는 설계된 운영 모드다 — 어제 2단계가 실패한 채 켜 두면
  //    오늘 아침 패널이 **어제의 실패를 오늘의 상태로** 그린다(§3.3 경고를 읽어야 할 시점에).
  //    ⛔ 여기서 날짜를 재지 마라 — 판정의 소유자는 main(`lastRunToday`)이다.
  const resOf = (no: number) =>
    pmSt?.lastRunToday === true && pmResult && pmResult.stageNo === no ? pmResult : null
  const pmBusyNow = premarket.busy || pmSt?.running === true
  // 1단계의 증거는 **자기 산출물 또는 오늘 계획**이다(§2.5-3 의 skip 근거와 같은 규약) —
  // 수동 전체 실행이 1단계 파일을 남기지 않은 설치에서도 "완주"를 완주로 읽는다.
  const stage1Done = pmSt?.stage1?.doneAt != null || pmSt?.todayPlanExists === true
  const stage2Done = pmSt?.todayPlanExists === true
  // 후보 BF — 도는 단계의 권위는 main 이다. 산출물 추정보다 **먼저** 본다: 아침 1단계 파일이
  // 남은 채 장중 전체 실행이 1단계를 다시 돌면 추정은 *"1단계 완료 · 2단계 실행 중"* 을 말한다.
  // ⛔ 여기에 시각·mtime 비교를 덧대지 마라(`AH` — 렌더러 시각 판정 금지). 부재(구 main ·
  // 클릭 왕복 중)면 아래 옛 추정으로 떨어진다.
  const runningStage = pmSt?.runningStage === 1 || pmSt?.runningStage === 2 ? pmSt.runningStage : null
  const stageStateOf = (no: 1 | 2): StageState => {
    if (pmSt?.running === true && runningStage !== null) {
      return no === runningStage ? 'running' : no < runningStage ? 'done' : 'pending'
    }
    if (no === 1 ? stage1Done : stage2Done) return 'done'
    // main 은 "지금 몇 단계가 도는가" 를 주지 않는다. 파이프라인이 1 → 2 순차라, **산출물이
    // 아직 없는 첫 단계**가 도는 단계다(전체 실행도 같은 순서다).
    //
    // 🚨 **실행 중이면 여기서 끝낸다 — 아래 `blocked` 로 떨어뜨리지 마라.** 브리핑이 도는 동안
    //    main 의 게이트는 `BUSY` 로 `allowed:false` 를 내는데, 그것은 *"지금 새로 돌릴 수 없다"*
    //    이지 **그 단계가 차단됐다는 뜻이 아니다.** 떨어뜨리면 1단계가 도는 5~10분 내내 화면이
    //    *"1단계 실행 중 / 2단계 ⊘ 차단"* 을 말한다 — 아직 차례가 오지 않은 것뿐이라 **대기**다.
    if (pmBusyNow) return no === 1 || stage1Done ? 'running' : 'pending'
    const r = resOf(no)
    if (r && !r.ok) return 'failed'
    // 차단 사유의 소유자는 main 의 `gate` 하나다 — 여기서 코드로 조건을 다시 조립하지 않는다.
    if (pmSt?.gate?.allowed === false) return 'blocked'
    return 'pending'
  }
  const r1 = resOf(1)
  const r2 = resOf(2)
  /** 빈 칸은 `—`·0 으로 메우지 않고 **아예 빼낸다** — 미조회와 0을 같은 모양으로 적지 않는다. */
  const bits = (xs: (string | null | false)[]) => xs.filter((x): x is string => typeof x === 'string')
  const pmStages = [
    {
      no: 1 as const,
      title: '1단계 · 국면 판정 → 종목 선발',
      time: stageTime(0),
      state: stageStateOf(1),
      bits: bits([
        pmSt?.todayRegime ? `국면 ${pmSt.todayRegime}` : null,
        typeof r1?.candidateCount === 'number' && `후보 ${r1.candidateCount}종목`,
        // 1단계를 다시 도는 중이면 아침 완료 시각은 지금 단계의 사실이 아니다(후보 BF).
        pmSt?.stage1?.doneAt && runningStage !== 1 ? `완료 ${fmtClock(pmSt.stage1.doneAt)}` : null,
        r1 && !r1.ok && r1.stage ? `실패 지점 ${r1.stage}` : null,
        pmSt?.stage1?.stale === true && !stage1Done ? '트리거를 놓쳤습니다 (소급 실행 없음)' : null,
      ]),
    },
    {
      no: 2 as const,
      title: '2단계 · 진입가·손절·익절 확정',
      time: stageTime(1),
      state: stageStateOf(2),
      bits: bits([
        stage2Done ? '계획 확정' : null,
        typeof r2?.candidateCount === 'number' && `후보 ${r2.candidateCount}종목`,
        typeof r2?.totalBudgetKRW === 'number' && `총 예산 ${money(r2.totalBudgetKRW)}`,
        r2 && !r2.ok && r2.stage ? `실패 지점 ${r2.stage}` : null,
      ]),
    },
  ]

  // (옛 T4 맞교환 경고 — *"지금 기동하면 2단계가 차단된다"* — 는 후보 BG-2 가 지웠다. 데몬 가동 중에도
  //  브리핑이 임대로 함께 돌아 조기 START 가 2단계를 막지 않는다. ⛔ 되살리지 마라 — 거짓 경고다.)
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
      // BG-2 규칙 35 — 데몬이 떠 있으면 브리핑은 감시와 함께 돈다. 그 대안을 사실 문장으로 알린다.
      lines.push(
        `편성에 최대 10분이 걸리고 그동안 데몬을 켤 수 없습니다. 보유 ${pm.positionCount}종목의 ` +
          '손절 감시 시작이 그만큼 늦어집니다. 데몬을 먼저 기동한 뒤 실행하면 감시가 끊기지 않습니다.',
      )
    }
    if (premarket.status?.todayRegime === 'DOWNTREND') {
      // ★ `CN-4` — 하락장 매핑에 전략이 든 날에 "후보 0건" 은 거짓이다. 매핑이 빈 날(=시드 기본 상태)은 현행 그대로.
      lines.push(
        downtrendStrategy === 'on'
          ? `지금 국면은 DOWNTREND 입니다 — 하락장 매핑에 넣은 전략만 합계 최대 ${DOWNTREND_EXCEPTION_MAX_POSITIONS}종목 진입하고 다른 전략의 신규 진입은 0건입니다.`
          : downtrendStrategy === 'off'
            ? '지금 국면은 DOWNTREND 라 신규 진입 후보가 0건입니다(하락장 매핑이 비어 있습니다).'
            : downtrendStrategy === 'none'
              ? '지금 국면은 DOWNTREND 라 신규 진입 후보가 0건입니다(하락장 전용 전략 없음).'
              : '지금 국면은 DOWNTREND 입니다 — 하락장 매핑이 비어 있으면 신규 진입 후보가 0건입니다(전략 설정을 읽지 못했습니다).',
      )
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
          title={canStart ? startButtonView(modeView).title : (blockReason ?? '')}
        >
          {startButtonView(modeView).text}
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

      {unknownShown && (
        <div className={styles.alert} role="alert">
          <p>
            ▲ 원격에 이 PC 가 모르는 실거래 보유가 있습니다 — {unknownShown.length}종목:{' '}
            {unknownShown
              .slice(0, 5)
              .map((p) => (p.name ? `${p.ticker} ${p.name}` : p.ticker))
              .join(', ')}
            {unknownShown.length > 5 ? ` 외 ${unknownShown.length - 5}종목` : ''}
          </p>
          {/* 아래 두 문단은 티커 자체를 모르는 종목의 안내다 — 진입일만 다른 종목은 동기화가 R3-7 로 멈추므로 맞지 않는다(후보 DB). */}
          {unknownShown.some((p) => p.staleLocalEntryDate === null) && (
            <>
              <p>
                다른 PC 가 보유·관리하던 포지션일 수 있습니다. 이대로 기동하면 이 종목들은 이 PC 데몬의
                손절 감시를 받지 않습니다.
              </p>
              <p>
                → &quot;지금 동기화&quot; 를 누르면 KIS 잔고로 확인해 보유 중인 종목은 이 PC 로 가져오고,
                보유하지 않는 종목은 원격에서 정리합니다.
              </p>
            </>
          )}
          {/* 후보 DB — 같은 티커의 다른 진입일 문서가 이 PC 에 있다. 동기화는 R3-7 로 멈추고(자동 삭제 없음) 사람이 정리한다.
              로컬을 "옛 문서" 라 부르는 것은 로컬 진입일이 전부 더 이를 때뿐이다 — 원격이 옛 문서일 수도 있다(리뷰 차단). */}
          {unknownShown
            .filter((p) => p.staleLocalEntryDate !== null)
            .map((p) => (
              <p key={`stale-${p.ticker}`}>
                ▲ {p.name ? `${p.ticker} ${p.name}` : p.ticker}: 이 PC 에는 진입일 {p.staleLocalEntryDate} 문서가 있고
                원격 보유는 진입일 {p.entry_date} 입니다. 지금 동기화는 충돌로 멈춥니다.{' '}
                {p.localOlder
                  ? '이대로 기동하면 이 PC 데몬은 이 PC 의 옛 문서 손절선으로 감시합니다 — KIS 에서 옛 보유가 정리된 것을 확인한 뒤 이 PC 의 옛 문서를 지우고 지금 동기화하세요.'
                  : '어느 쪽이 현재 보유인지 KIS 체결 내역으로 먼저 확인하세요 — 확인 전에는 어느 문서도 지우지 마세요.'}
              </p>
            ))}
        </div>
      )}

      {/* GUI가 정지시킬 수 없는 외부 데몬은 명령으로 안내한다(고아 데몬 관리). */}
      {status.owner === 'external' && status.pid != null && (
        <p className={styles.note}>
          외부에서 기동된 데몬이라 GUI에서 정지할 수 없습니다. 종료하려면{' '}
          <code className={styles.code}>Stop-Process -Id {status.pid}</code> · 로그는 해당
          터미널에서 확인하십시오.
        </p>
      )}

      {/* 후보 CZ R1 — 기동 차단은 이 상자 하나가 말한다(사유 · 본문 · 고칠 곳). 판정·문구는 main 소유 그대로다.
          상단 칩 줄(StatusBadges)은 이 상자가 그려질 때만 차단 칩을 숨긴다 — 조건은 같은 `startBlocked != null`. */}
      {status.startBlocked && (
        <div className={styles.alert} role="alert">
          <p className={styles.alertTitle}>
            {/* 설정으로 못 고치는 사유(재배치·편성 실행 중)이고 자동 START 가 대기 중이면 "기동 대기" 다 — 바로 아래 대기 배지가
                "자동으로 기동합니다" 라고 말하는데 "기동 불가" 로 단정하면 두 표시가 엇갈린다(리뷰 권고). */}
            {blockSectionOf(status.startBlocked.reason) == null && status.autoStart.phase === 'DEFERRED' ? (
              <>
                <span aria-hidden="true">⏸</span> 기동 대기 — {status.startBlocked.reason}
              </>
            ) : (
              <>
                <span aria-hidden="true">✕</span> 기동 불가 — {status.startBlocked.reason}
              </>
            )}
          </p>
          <p>{status.startBlocked.detail}</p>
          {(() => {
            const section = blockSectionOf(status.startBlocked.reason)
            return section && onOpenSettings ? (
              <button type="button" className={styles.alertAction} onClick={() => onOpenSettings(section)}>
                설정에서 고치기 →
              </button>
            ) : null
          })()}
        </div>
      )}
      {actionError && <p className={styles.alert}>{actionError}</p>}

      {/* ── 자동 START 상태 배지 (WORK-2026-08-18 U-2 · WORK-2026-09-23 AP) ──
          `phase` 는 main(`buildAutoStart`)이 판정한다 — 렌더러는 그리기만 한다(§2 순서가
          규칙의 일부다). `NONE`·`STARTED` 는 배지 없음.
          ⛔ **시각을 리터럴로 적지 마라 — 주석에도.** `triggerTime`·`deferDeadline` 은 main 의
          `AUTO_START_TIMES[0]`·`AUTO_START_DEFER_DEADLINE_MIN` 하나가 소유한다. */}
      {!status.running && status.autoStart.phase === 'DEFERRED' && (
        <span className={`${styles.badge} ${styles.badgeIdle} ${styles.staleBadge}`}>
          <span aria-hidden="true">●</span> 데몬 자동 START 대기 중 — 장전 브리핑·계획 편성이
          끝나면 자동으로 기동합니다(상한 {status.autoStart.deferDeadline}). 수동 기동이
          필요하지 않습니다.
        </span>
      )}
      {/* ── 오늘 확인할 것 (후보 CZ R4) — 흩어져 있던 주황 문장 경고를 한 상자에 **심각도 순**으로 모은다:
          ① 지금 손절 감시가 0 인 것(자동 START 미기동·놓침) → ② 오늘 계획 없음(참조 줄 — 본 경고와 실행 버튼은 장전 브리핑
          구역에 그대로 있다 · Q3) → ③ 아침 절전. 문구는 원문 그대로다. 줄이 0 이면 상자를 그리지 않는다.
          판정은 main(`buildAutoStart`·`keepAwake`)·훅 소유 — 렌더러는 그리기만 한다. */}
      {(() => {
        const lines: { key: string; node: ReactNode }[] = []
        if (!status.running && status.autoStart.phase === 'NOT_STARTED') {
          lines.push({
            key: 'notStarted',
            node: (
              <>
                오늘 데몬 자동 START({status.autoStart.triggerTime})가 기동하지 못했습니다 —{' '}
                {status.autoStart.notStartedReason}. 지금 손절 감시가 돌지 않습니다. 수동 START 가 필요합니다.
              </>
            ),
          })
        }
        if (!status.running && status.autoStart.phase === 'MISSED') {
          lines.push({
            key: 'missed',
            node: (
              <>
                오늘 데몬 자동 START({status.autoStart.triggerTime})를 놓쳤습니다 — 소급 실행되지 않습니다. 수동으로
                기동하세요.
              </>
            ),
          })
        }
        if (pmStale) {
          // 참조 줄이다(Q3) — 지시하지 않는다: 편성 마감 뒤에는 실행 버튼이 잠겨 있어 "실행하세요" 가 틀린 말이 된다.
          lines.push({ key: 'plan', node: <>오늘 매매계획이 없습니다 — 아래 장전 브리핑 구역 참조.</> })
        }
        if (morningSuspend) {
          lines.push({
            key: 'suspend',
            node: (
              <>
                오늘 아침 자동화 구간에 PC 가 절전했습니다({morningSuspend.from} → {morningSuspend.to}) — 절전 중 발화하지
                못한 브리핑·자동 START 는 소급 실행되지 않습니다.
              </>
            ),
          })
        }
        if (lines.length === 0) return null
        return (
          <div className={styles.todayBox} role="status">
            <p className={styles.todayTitle}>
              <span aria-hidden="true">▲</span> 오늘 확인할 것
            </p>
            <ul className={styles.todayList}>
              {lines.map((l) => (
                <li key={l.key}>{l.node}</li>
              ))}
            </ul>
          </div>
        )
      })()}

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
        <span className={styles.postRunLabel}>장전 브리핑 (2단계 · 계획 생성)</span>

        {/* ── 2단계 상태 (AG §7 T4) ──
            1단계(국면·후보 수·완료 시각) / 2단계(계획 확정·후보 수·총 예산)를 **각각** 보인다.
            한 줄로 합치면 *"1단계는 끝났고 2단계가 남았다"* 라는 **개장 직후의 정상 상태**를
            화면이 표현할 방법이 없다. 시각은 전부 main 의 `stageTimes` 값이다(리터럴 0건). */}
        {/* 첫 조회 전에는 **아예 보여주지 않는다.** 미조회를 "대기" 로 적으면 *"오늘 아직
            안 돌았다"* 와 *"아직 물어보지 않았다"* 가 같은 모양이 된다 — 다른 상태다. */}
        {pmSt === null ? (
          <span className={styles.hint}>브리핑 상태 조회 중…</span>
        ) : (
        <div className={styles.stageGrid}>
          {pmStages.map((st) => {
            const view = STAGE_STATE_VIEW[st.state]
            return (
              <div key={st.no} className={styles.stageRow}>
                <span className={`${styles.badge} ${view.cls} ${styles.stageBadge}`}>
                  <span aria-hidden="true">{view.mark}</span> {view.label}
                </span>
                <span className={styles.stageName}>
                  {st.title}
                  {st.time !== null && <span className={styles.stageTime}> {st.time}</span>}
                </span>
                {/* 빈 칸은 `—`·0 으로 메우지 않는다 — 있는 사실만 적고 없으면 안 적는다. */}
                {st.bits.length > 0 && (
                  <span className={styles.stageBits}>{st.bits.join(' · ')}</span>
                )}
              </div>
            )
          })}
        </div>
        )}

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
          거래일 <strong>15:50~22:00</strong> 창에 GUI가 정산 → 재배치 → 종목마스터 갱신 → 상태 동기화를 한 번
          자동 실행합니다(데몬이 스스로 끝난 뒤). 아래 버튼은 그 패스가 실패했을 때의
          복구용입니다.
        </p>

        <div className={styles.actions}>
          <button
            type="button"
            className={styles.btn}
            onClick={() => void postmarket.run()}
            disabled={pmkDisabled}
            title={pmkBlockReason ?? '정산 → 재배치 → 종목마스터 갱신 → 상태 동기화를 순서대로 1회 실행합니다.'}
          >
            장후 정산 지금 실행
          </button>
          <span className={styles.hint}>{pmkLine}</span>
          {postmarket.busy && (
            <span className={styles.hint}>실행 중…</span>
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

        {/* ── 상태 동기화 배지 (후보 AU R4-3·R4-4·R4-5) ──
            이 패널의 한 줄이다 — 새 탭·새 카드를 만들지 않는다. START(수동·자동) 경로와는
            엮이지 않는다(R4-4 · 자동 START 순서(AG)를 흔들지 않는다). */}
        <div className={styles.actions}>
          <span className={`${styles.badge} ${syncBadge.cls}`}>
            {syncBadge.mark} 상태 동기화: {syncBadge.text}
          </span>
          <button
            type="button"
            className={styles.btn}
            onClick={() => void sync.syncNow()}
            disabled={sync.busy || status.running}
            title={
              status.running
                ? '데몬 가동 중에는 동기화하지 않습니다 — 정지 뒤 누르십시오.'
                : '원격과 이 PC 의 상태를 확인해 맞춥니다(충돌은 쓰지 않고 멈춥니다).'
            }
          >
            지금 동기화
          </button>
          {sync.busy && <span className={styles.hint}>실행 중…</span>}
        </div>

        {syncConflict && (
          <>
            {/* R4-5 — 버튼을 누르기 **전에** 차이를 펼쳐 보인다(보고 없이 방향만 고르게 하지 않는다). */}
            <pre className={styles.log}>
              {syncConflict.conflicts.length > 0 ? syncConflict.conflicts.join('\n') : '(사유 없음)'}
            </pre>
            {syncAdoptable ? (
              <div className={styles.actions}>
                <button
                  type="button"
                  className={styles.btn}
                  onClick={() => confirmSyncAdopt('remote')}
                  disabled={sync.busy}
                  title="원격 값을 기준으로 이 PC 의 설정·전략을 맞춥니다."
                >
                  원격으로 맞추기
                </button>
                <button
                  type="button"
                  className={styles.btn}
                  onClick={() => confirmSyncAdopt('local')}
                  disabled={sync.busy}
                  title="이 PC 값을 기준으로 원격 설정·전략을 맞춥니다."
                >
                  이 PC 로 맞추기
                </button>
              </div>
            ) : (
              <p className={styles.note}>
                이 충돌은 버튼으로 풀 수 없습니다(포지션·국면·팩터) — 위 사유를 확인하십시오.
              </p>
            )}
          </>
        )}
        {sync.actionError && <p className={styles.alert}>{sync.actionError}</p>}
        {/* BUSY·다른 PC 데몬 생존 등으로 `skipped` 가 나면 `ok:true`라 actionError 가 비어 있다 —
            그래도 무슨 일이 있었는지는 보여야 한다("눌렀는데 아무 반응이 없다"를 막는다). */}
        {sync.lastOutput && sync.lastOutput.length > 0 && (
          <details className={styles.logBlock} open>
            <summary className={styles.logToggle}>동기화 실행 결과</summary>
            <pre className={styles.log}>{sync.lastOutput.join('\n')}</pre>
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
