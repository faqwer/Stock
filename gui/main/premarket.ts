import { existsSync, readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'

import { ipcMain } from 'electron'

import type { Roots } from './config'
// `sendAutoStartNotification` 은 **텔레그램 발송 훅**이다(데몬 제어가 아니다). 자동 START 가 쓰는
// 것을 그대로 재사용한다 — 사본을 만들면 spawn 인자·마스킹·테스트 주입점이 두 벌이 된다(§2.5-8).
// ⛔ 이 import 를 데몬 기동·정지 호출로 확장하지 마라(§2.5-7 · G-AH7 이 잰다).
import { daemonRunning, kisChildEnv, sendAutoStartNotification, setPremarketProbe } from './daemonControl'
import { run, scrub, tail } from './childProc'
import { readPositionsPartition } from './rollover'
import { dueTrigger, hhmmOfMinutes, loadCalendar, type CalendarApi, type StageCalendarApi } from './schedule'

/**
 * 장전 브리핑 트리거 (IPC `premarket:run` / `premarket:status`).
 *
 * **판정 로직은 여기 없다.** `scripts/premarket.mjs`를 spawn하는 얇은 껍데기다 — GUI가
 * "DOWNTREND면 건너뛴다" 같은 규칙을 알면 규칙이 TypeScript와 Node 양쪽에 생겨 갈라진다
 * (§1 A-5′). spawn하는 프로세스도 **하나**다.
 *
 * **state/에 쓰지 않는다**(A-5′). 여기서 하는 파일 접근은 읽기뿐이다 — 오늘자 계획은
 * **존재 확인만**(파싱하지 않는다 · 후보 AH 불변식 9), 포지션은 `rollover.ts` 의 공용
 * 판독기, 국면은 확인 대화용 1회. 쓰기는 전부 spawn된 스크립트가
 * `state.writeJSON`(임시파일 → rename)으로 한다.
 *
 * **데몬 기동은 여기서 하지 않는다.** 계획 생성(주문 없음)과 데몬 기동(주문 있음)의 경계가
 * 인간 관문이다(§3.1). `daemon:start` 자동 트리거는 만들지 않는다.
 */

// 채널명은 preload가 단일 출처다. 값 import는 금지(main이 preload를 실행하면 크래시).
const CHANNELS: Pick<typeof import('./preload').CHANNELS, 'premarketRun' | 'premarketStatus'> = {
  premarketRun: 'premarket:run',
  premarketStatus: 'premarket:status',
}

/** KIS 초당 1건 제한 탓에 100건 안팎을 순차 조회한다(실측 약 2분). 기본 2분으로는 부족하다. */
const PREMARKET_TIMEOUT_MS = 600_000
/** 편성 소요의 코드상 상한(분). ⛔ 두 번째 리터럴을 만들지 마라 — 타임아웃에서 파생한다. */
export const PREMARKET_MAX_MINUTES = PREMARKET_TIMEOUT_MS / 60_000
/**
 * guest 칸 주기 — **원천은 `engine/kis/limiter.mjs::GUEST_SLOT_EVERY`** 이고 이것은 계층 경계를 넘는 리터럴
 * 사본이다(TS 는 그 `.mjs` 를 import 하지 않는다 · `G-BG14` 가 두 값을 대조한다). 데몬이 떠 있으면 브리핑은
 * KIS 한도의 1/이 값만 빌려 쓰므로 소요 상한도 이 배수다(BG-2 규칙 32).
 */
const GUEST_SLOT_EVERY = 3
const TRIGGER_POLL_MS = 20_000

/**
 * 스테이지별 자동 트리거 시각 — **매핑이 원천이고 시각 목록이 여기서 파생한다**(AG §2.5-2).
 * 배열 인덱스 + 1 이 스테이지 번호다. 두 벌로 두면 시각과 스테이지가 따로 논다.
 *
 * **08:00 = 1단계**(지표 → 국면 → 선발 → 재무 워밍 · 가격선 미확정 · BG-3 이 08:30 에서 당겼다) ·
 * **09:03 = 2단계**(진입가·손절·익절 확정 → `apply-plan`). 2단계가 09:00 **이후**인 것이
 * 이 분리의 전부다 — 시가는 09:00 단일가 체결로 비로소 결정된다(§T0 실측 4거래일).
 */
export const STAGE_TIMES = ['08:00', '09:03'] as const
export type StageNo = 1 | 2

/** 자동 트리거 시각(거래일만 · 소급 실행 없음). `dueTrigger` 가 두 슬롯을 각각 1회 발화한다. */
const AUTO_TRIGGER_TIMES: readonly string[] = STAGE_TIMES

/**
 * 발화 키(`YYYY-MM-DD HH:MM`)의 시각 → 스테이지. 목록에 없으면 **`null`(추측하지 않는다)**.
 * 여기서 기본값 1·2 중 하나를 고르면 모르는 슬롯이 엉뚱한 스테이지를 돌린다.
 */
export function stageOfKey(key: string, times: readonly string[] = AUTO_TRIGGER_TIMES): StageNo | null {
  const i = times.indexOf(key.slice(-5))
  return i === 0 ? 1 : i === 1 ? 2 : null
}

/**
 * 오늘의 스테이지 시각 (후보 `GN`) — `AUTO_TRIGGER_TIMES`(= `STAGE_TIMES`)를 복사하되 **2단계만**
 * 지연 개장 분(`engine/calendar.mjs::lateOpenMinutes` · 원천 1곳)만큼 뒤로 민다. 지연 0 이면 원본 그대로.
 * 2단계는 시가가 서야 도는 단계라(`quoteIsLive`) 개장을 따라가고, 1단계(전일 데이터)는 밀지 않는다 —
 * 밀면 자동 START(08:55) 뒤로 가 `premarketRunning()` 지연을 만든다. ⛔ 새 시각 리터럴을 만들지 마라.
 * ⛔ 1단계 재시도 마감·kill 상한(`stage1RetryDeadlineMs`·`stage1RunTimeoutMs`)에 이 값을 쓰지 마라(아래 주석).
 */
export function stageTimesToday(cal: StageCalendarApi, now: Date): readonly string[] {
  const late = cal.lateOpenMinutes(now)
  if (late === 0) return AUTO_TRIGGER_TIMES
  const [h, m] = AUTO_TRIGGER_TIMES[1].split(':').map(Number)
  return [AUTO_TRIGGER_TIMES[0], hhmmOfMinutes(h * 60 + m + late)]
}

/**
 * ⚠️ **자동 실행은 켜져 있다**(T6 · 2026-09-22 사용자 판정 — 정시 실행은 사람보다 스케줄러가
 * 잘한다. 수동 실행이 18분 늦어 2단계가 거부된 실측이 근거다).
 * 되돌리는 법: 이 값을 `false`로 바꾸고 `npm --prefix gui run build:main` 후 앱 재시작.
 * 끄고 켜는 데 코드 변경이 필요한 것은 의도다 — 무인 실행을 늘리거나 줄이는 결정은 설정 파일
 * 한 줄이 아니라 **별도 커밋**으로 남아야 한다(§8-3 이 이 조항을 소유한다).
 *
 * ⛔ **데몬 자동 START 시각(`daemonControl.ts::AUTO_START_TIMES`)을 이 플래그에 묶지 마라** —
 * 한쪽만 되돌리면 신규 진입이 영구 0 이 된다. 아침 순서는 **하나**다.
 */
// 타입을 boolean으로 명시한다(리터럴 true로 좁혀지면 아래 비활성 분기가 죽은 코드로 보인다 —
// 그 분기는 되돌릴 때 필요한 구조다).
export const AUTO_TRIGGER_ENABLED: boolean = true

/** `scripts/premarket.mjs`가 stdout 마지막에 남기는 결과 줄의 접두어. */
const RESULT_MARKER = 'PREMARKET_RESULT'

export type PremarketResult = 'done' | 'failed' | 'busy' | 'blocked'

export interface PremarketResponse {
  ok: boolean
  result: PremarketResult
  at?: string
  /** 실패 시 어느 단계에서 멈췄는지(스크립트가 알려준 값). */
  stage?: string
  /**
   * 스테이지 번호(1·2 · 전체 실행이면 마지막으로 진입한 스테이지).
   * ⚠️ **`stage`(실패 단계명 문자열)와 다른 축이다** — 숫자로 덮으면 화면에서 단계명이 사라진다.
   */
  stageNo?: number
  regime?: string
  candidateCount?: number
  /** 게이트에 걸려 빠진 종목 수. 후보 0건이 정상인지 아닌지를 화면에서 가르는 근거다. */
  skippedCount?: number
  totalBudgetKRW?: number
  exitCode?: number | null
  stderrTail?: string[]
  reason?: string
  /**
   * **`result === 'failed'` 일 때만 실린다** — 자식이 `PREMARKET_RESULT` 줄을 남겼는가.
   *
   * 이름이 가리키는 것은 **관측 사실**이다(⛔ `scriptNotified` 류로 바꾸지 마라 — 추론을
   * 이름에 박으면 다음 세션이 다른 근거로 이 값을 세운다). 거짓이면 자식이 **자기 실패
   * 알림에 도달하기 전에** 죽었다는 뜻이고, 그때만 GUI 가 대신 알린다(§7 `T3c` 판정 ②).
   * ⛔ `done`·`busy`·`blocked` 에 싣지 마라 — 축이 오염된다.
   */
  resultLineSeen?: boolean
  /**
   * `result === 'blocked'` 일 때 어느 게이트가 막았는가. **`reason`(사람이 읽는 안내)과 다른 축**이다 —
   * 자동 경로 알림이 문구를 스스로 고르려면 코드가 필요하다(§2.5-8 · `BLOCKED_CAUSE`).
   */
  gateCode?: GateCode
}

export interface PremarketStatus {
  running: boolean
  /** 지금 도는 단계(실행 중이 아니면 `null`). **권위는 main 이다** — 렌더러는 산출물로 추정하지 않는다(후보 BF). */
  runningStage: StageNo | null
  lastRunAt: string | null
  lastResult: PremarketResponse | null
  /**
   * `lastResult` 가 **오늘(KST) 실행의 결과인가.**
   *
   * `lastRunAt`·`lastResult` 는 **앱 수명 동안 살고 날짜 경계에서 비워지지 않는데**, GUI 상주는
   * 설계된 운영 모드다(장후 자동 패스 15:50~22:00 · 자동 START). 그래서 어제 2단계가 실패한 채
   * 켜 두면 화면이 **어제의 실패를 오늘의 상태로** 그릴 수 있다 — 하필 §3.3 맞교환 경고를
   * 읽어야 할 시점이다.
   *
   * ⛔ **렌더러에서 날짜를 재지 마라** — 판정의 소유자는 main 이다(T4 제1 제약).
   * ⚠️ `lastResult` 자체를 `null` 로 죽이지 않는 이유: 기존 결과 줄은 *"마지막 실행 HH:MM"* 과
   * 함께 보여 **어제 것이어도 맥락이 있다.** 날짜에 민감한 표시만 이 플래그를 본다.
   */
  lastRunToday: boolean
  todayPlanExists: boolean
  /**
   * 거래일인데 **2단계 시각(09:03)이 지나도록** 오늘 계획이 없다 — 앱이 꺼져 있어 자동
   * 트리거를 놓친 경우가 여기 잡힌다.
   *
   * ⛔ 기준 시각을 1단계(`STAGE_TIMES[0]`)로 되돌리지 마라 — 1단계~09:03 은 **계획이 없는 것이 정상**인
   * 구간이고, 거기서 경고를 띄우면 **거짓 경고가 진짜 경고를 죽인다**(§2.5-5).
   */
  staleToday: boolean
  /**
   * 1단계 상태(AG §2.5-5). `doneAt` 은 `premarket-stage1-<오늘>.json` 의 기록 시각(없으면 `null`),
   * `stale` 은 *"거래일 · 1단계 시각 경과 · 1단계 산출물 없음"* 이다.
   */
  stage1: { doneAt: string | null; stale: boolean }
  /** 실행 가부 판정. **권위는 main 이다** — 렌더러는 이 값을 표시만 한다(§5.2 · F-17). */
  gate: GateVerdict
  /** 두 파티션(real+dryrun) 합계. 확인 대화 C-2 의 "보유 N종목" 원천이다. */
  positionCount: number
  /**
   * 오늘자 국면. `regime.json.asOfDate` 가 오늘이 아니거나 못 읽으면 **`null`(미지)** 이다 —
   * 낡은 국면으로 화면이 결과를 예측하면 추측이 된다(확인 대화 C-3 은 오늘자일 때만 뜬다).
   */
  todayRegime: string | null
  /** 확인 대화 C-2 의 술어(§5.4.1). **판정은 main 이 소유한다** — 렌더러는 문구만 합성한다. */
  watchGapRisk: boolean
  /**
   * 스테이지별 자동 트리거 시각 — **오늘의 시각**(`stageTimesToday` · `STAGE_TIMES` 에서 파생 · 지연 개장일엔 2단계만 뒤로 · 인덱스+1 = 스테이지 번호).
   *
   * 렌더러가 *"1단계(08:00)"*·*"09:03 자동 가격 확정"* 을 **리터럴로 적지 않게** 하려고 내려보낸다.
   * 상수가 움직이는 날(T6·후속) 화면이 거짓말을 하지 않는 유일한 방법이다.
   */
  stageTimes: readonly string[]
  /**
   * 오늘 계획의 `severity: 'block'` 경고(Y-7). 없음 `[]` · **읽기 실패·손상 `null`(미지)**.
   * 판정(날짜·severity)은 main 소유 — 렌더러는 표시만 한다.
   */
  todayPlanBlocks: Array<{ code: string; message: string }> | null
}

// ---------------------------------------------------------------------------
// 장중 편성 게이트 (후보 AH)
// ---------------------------------------------------------------------------
/**
 * 장중 편성 마감 — 거래일 KST 14:00. **리터럴은 이 한 곳뿐이다**(불변식 6).
 *
 * 신규 진입은 15:15 에 닫히고(`calendar.mjs::canOpenNewPosition`) 편성 소요의 코드상 상한은
 * 데몬 가동 중(guest · KIS 한도 1/3) 30분(`premarketTimeoutMs` · BG-2 규칙 32)이다. 14:00 착수 →
 * 최악 14:30 완료 → 진입 창 45분. 그 뒤에 만든 계획은 진입을 한 건도 낳지 못하면서 KIS 약 200건만 태우고 국면 파일을
 * 덮어쓴다(그날 저녁 `rollover-lines` 가 그 값을 소비한다).
 *
 * ⛔ `.env`·설정으로 노출하지 마라(요청되지 않은 확장점) · ⛔ `scripts/premarket.mjs` 로
 * 옮기지 마라(그쪽은 개발자의 수동 복구 경로다 — 0번 단계 데몬 가드와 축이 다르다).
 */
const INTRADAY_DEADLINE_MIN = 14 * 60

export type GateCode =
  | 'BUSY'
  | 'TODAY_PLAN'
  | 'UNKNOWN_POSITIONS'
  | 'DEADLINE'

export interface GateInput {
  /** 이미 실행 중인가(모듈 상태). */
  running: boolean
  /** 두 파티션을 **모두** 확정 판독했는가. `false` 면 보유 수가 미지다. */
  positionsReadable: boolean
  /** real + dryrun 합계. 미체결 낙관적 포지션도 포함된다(F-6 의 위험이 함께 덮인다). */
  positionCount: number
  /** `state/plan-<오늘 KST>.json` 이 존재하는가 = 오늘 장전 브리핑이 5단계까지 완주했는가. */
  todayPlanExists: boolean
  /** 판정 축이 아니다(BG-2 규칙 29) — `watchGapRisk` 와 소요 상한 선택(`premarketTimeoutMs`)이 쓴다. ⛔ 지우지 마라. */
  daemonRunning: boolean
  isTradingDay: boolean
  /** KST 기준 hh*60+mm. */
  minutesOfDayKST: number
}

export interface GateVerdict {
  allowed: boolean
  code: GateCode | null
  reason: string | null
}

/**
 * 브리핑 실행 가부 판정 — **순수 함수다**(`fs`·`electron`·`Date.now()` 를 부르지 않는다).
 *
 * 한 문장 규칙: *"장전 브리핑을 못 돌린 날에만 · 보유 수를 아는 때만 · 14:00 전까지만."*
 *
 * **판정 순서가 규칙의 일부다 — 첫 일치에서 반환한다**: `BUSY → TODAY_PLAN → UNKNOWN_POSITIONS → DEADLINE → 허용`.
 *   - `TODAY_PLAN` 이 2번인 이유: 그날 내내 참이고 사용자가 무엇을 해도 안 바뀐다. ⛔ **뒤로 옮기지 마라.**
 *   - `UNKNOWN_POSITIONS` — 미지인 채로 통과시키면 C-2 경고(`watchGapRisk`)가 거짓말이 된다(⛔ 0으로 메우지 마라).
 *   - `DEADLINE` — 시각도 사용자가 못 바꾼다.
 *
 * **데몬 가동은 거부 사유가 아니다 (BG-2 규칙 29).** 데몬이 떠 있으면 브리핑이 KIS 한도를 임대받아(guest)
 * 감시와 함께 돈다 — 가동 중 계획은 생성만 일어나고(`TODAY_PLAN`) 데몬이 다음 tick 에 싣는다.
 * ⛔ **데몬 가동을 브리핑 거부 사유로 되살리지 마라** — 옛 거부 코드 두 개는 사용자를 정지(=무감시
 * 공백)로 몰았다. ⛔ 게이트·자동 경로 문구에 정지 지시를 넣지 마라.
 *
 * ⛔ 국면은 입력에 **없다**. 국면은 브리핑 1단계가 새로 판정하는 값이라, 오늘의 국면으로
 * 오늘의 실행을 막으면 판정 순서가 뒤집힌다(축 6). 안내 문구는 렌더러가 소유한다.
 */
export function evaluatePremarketGate(input: GateInput): GateVerdict {
  const block = (code: GateCode, reason: string): GateVerdict => ({ allowed: false, code, reason })
  if (input.running) return block('BUSY', '장전 브리핑이 이미 실행 중입니다.')
  if (input.todayPlanExists) {
    return block(
      'TODAY_PLAN',
      '오늘 장전 브리핑이 이미 실행됐습니다 — 장중 편성은 브리핑을 못 돌린 날의 복구 수단입니다.',
    )
  }
  if (!input.positionsReadable) {
    return block(
      'UNKNOWN_POSITIONS',
      '보유 포지션 파일을 읽지 못했습니다 — 감시 대상 수를 확정할 수 없어 편성하지 않습니다.',
    )
  }
  if (input.isTradingDay && input.minutesOfDayKST >= INTRADAY_DEADLINE_MIN) {
    return block(
      'DEADLINE',
      // 소요 숫자를 적지 않는다 — 데몬 가동 여부로 상한이 달라 어느 숫자든 한쪽에서 거짓이다(규칙 32).
      '장중 편성 마감(14:00)이 지났습니다 — 15:15 신규 진입 컷까지 남은 시간이 편성 소요에 비해 짧습니다.',
    )
  }
  return { allowed: true, code: null, reason: null }
}

/**
 * 확인 대화 C-2(무감시 지연 경고)의 술어 — **순수 함수 · main 소유**(§5.4.1).
 *
 * 재는 것은 *"지금이 장중인가"* 가 아니라 **"편성이 끝나는 시점이 개장 뒤인가"** 다. 그것이
 * 무감시 공백이 실제로 생기는 조건이다 — 08:55 에 착수하면 09:05 에 끝나 정규장 5분이
 * 무감시인데, "지금이 REGULAR 인가" 로 재면 경고가 0건이 된다(`AH` 의 주 시나리오).
 *
 * ⛔ **`isTradingDay` 를 빼지 마라** — 빼면 토요일 10:00 에 거짓 경고가 뜨고,
 * **거짓 경고가 진짜 경고를 죽인다**(`marketPhase()` 도 휴장일을 맨 앞에서 가른다).
 * ⛔ **상한을 두지 마라** — 거래일 14:00 이후는 게이트 4번(`DEADLINE`)이 이미 막는다.
 * ⛔ **렌더러로 옮기지 마라** — 시각·달력 판정의 소유권 축은 `gate.reason` 과 같다.
 */
export function watchGapRisk(input: GateInput): boolean {
  return (
    !input.daemonRunning &&
    input.positionCount > 0 &&
    input.isTradingDay &&
    input.minutesOfDayKST + PREMARKET_MAX_MINUTES >= 9 * 60 // 09:00 개장
  )
}

// ---------------------------------------------------------------------------
// 모듈 상태 (앱 수명과 같다)
// ---------------------------------------------------------------------------
/** 동시 실행 가드. 첫 await 이전에 동기적으로 세운다(W-6과 같은 패턴). */
let running = false
let lastRunAt: string | null = null
let lastResult: PremarketResponse | null = null
/**
 * 도는 실행의 `--stage` 인자(`null` = 전체 실행)와 시작 시각 — `runningStage` 의 원천이다(후보 BF).
 * `sharesDaemon` 은 spawn 시점의 데몬 공존 판독값(소요 상한 ×`GUEST_SLOT_EVERY` 여부 · 후보 BW 규칙 1) —
 * 실행이 끝날 때까지 바뀌지 않는다(데몬이 죽어도 상한은 이미 ×3 으로 잡혔다).
 */
let currentRun: { stage: StageNo | null; startedAtMs: number; sharesDaemon: boolean } | null = null
/** 자동 트리거 중복 발화 방지 키(`YYYY-MM-DD HH:MM`). */
let lastFired: string | null = null


// ---------------------------------------------------------------------------
// 실행
// ---------------------------------------------------------------------------

/** ⚠️ `now` 는 필수다 — 주입 시각을 무시하면 판정 시각과 계획 날짜가 갈린다. */
function todayPlanPath(dataRoot: string, cal: CalendarApi, now: Date): string {
  return resolve(dataRoot, 'state', `plan-${cal.kstParts(now).isoDate}.json`)
}

/**
 * 오늘 계획의 `severity: 'block'` 경고 (후보 Y-7 · 표시 전용).
 * 없음(`ENOENT`) → `[]` · 그 밖의 읽기/파싱 실패·형식 이상 → **`null`(미지)** — ⛔ `[]` 로 접지 마라.
 * 읽기 전용 · 게이트 입력 밖(AH 불변식 9). 술어는 `scripts/premarket.mjs::planBlockWarnings` 와 일치(G-Y7g).
 */
export function readTodayPlanBlocks(
  dataRoot: string,
  cal: CalendarApi,
  now: Date,
): Array<{ code: string; message: string }> | null {
  let raw: string
  try {
    raw = readFileSync(todayPlanPath(dataRoot, cal, now), 'utf8')
  } catch (e) {
    return (e as NodeJS.ErrnoException)?.code === 'ENOENT' ? [] : null
  }
  let plan: unknown
  try {
    plan = JSON.parse(raw)
  } catch {
    return null
  }
  const warnings = (plan as { warnings?: unknown } | null)?.warnings
  if (plan === null || typeof plan !== 'object' || !Array.isArray(warnings)) return null
  const out: Array<{ code: string; message: string }> = []
  for (const w of warnings) {
    if (w !== null && typeof w === 'object' && (w as { severity?: unknown }).severity === 'block') {
      const { code, message } = w as { code?: unknown; message?: unknown }
      if (typeof code === 'string' && typeof message === 'string') {
        out.push({ code: scrub(code), message: scrub(message) })
      }
    }
  }
  return out
}

/** 1단계 산출물. **존재·기록 시각만 본다** — 파싱은 `premarket.mjs --stage 2` 의 몫이다. */
function todayStage1Path(dataRoot: string, cal: CalendarApi, now: Date): string {
  return resolve(dataRoot, 'state', `premarket-stage1-${cal.kstParts(now).isoDate}.json`)
}

/**
 * 파일이 쓰인 시각(ISO) — 없거나 못 읽으면 **`null`(미지)**.
 * 내용을 읽지 않는 이유는 AH 불변식 9와 같다: 산출물의 소유자는 스크립트다.
 */
function fileWrittenAt(path: string): string | null {
  try {
    return statSync(path).mtime.toISOString()
  } catch {
    return null
  }
}

/**
 * 그 시각(`HH:MM`)이 지났는가 — KST 분 단위 비교.
 *
 * 이게 없으면 거래일 00:00부터 "오늘 계획 없음" 경고가 뜬다 — **트리거 전에 산출물이 없는 것은
 * 정상이다.** 매일 아침 켤 때마다 거짓 경고를 보면 진짜 경고를 무시하게 된다.
 */
export function timePassed(cal: CalendarApi, now: Date, hhmm: string): boolean {
  const [h, m] = hhmm.split(':').map(Number)
  const { hh, mm } = cal.kstParts(now)
  return hh * 60 + mm >= h * 60 + m
}

/**
 * 브리핑 1회 소요 상한 (BG-2 규칙 32 · 순수 함수). 데몬이 떠 있으면 브리핑은 KIS 한도의 1/`GUEST_SLOT_EVERY`
 * 만 빌려 쓰므로 상한도 그 배수다. 입력은 **게이트와 같은 판독값**이어야 한다 — ⛔ `daemonRunning()` 을 다시
 * 재지 마라(게이트와 타임아웃이 다른 시각의 사실을 보게 된다).
 */
export function premarketTimeoutMs(input: Pick<GateInput, 'daemonRunning'>): number {
  return input.daemonRunning ? PREMARKET_TIMEOUT_MS * GUEST_SLOT_EVERY : PREMARKET_TIMEOUT_MS
}

/**
 * 자동 1단계(`STAGE_TIMES[0]`)에만 GUI 가 넣는 재시도 마감 env 이름 (`BH` R5).
 *
 * 계약의 소유자는 `scripts/premarket.mjs::STAGE1_RETRY_ENV` 하나다 — 여기 있는 것은 계층 경계를
 * 넘는 문자열 사본이다(`RESULT_MARKER`가 반대 방향으로 이미 두는 전례 · TS 는 그 `.mjs` 를
 * import 하지 않는다). ⛔ 수동 버튼(`stage: null`)·CLI 경로에는 이 env 를 넣지 않는다(§10 Q2).
 */
const STAGE1_RETRY_ENV = 'PREMARKET_STAGE1_RETRY_UNTIL_MS'

/**
 * KST 벽시계 `HH:MM`(오늘 · `cal.kstParts(now).isoDate` 기준)의 epoch ms.
 *
 * KST 는 UTC+9 고정(서머타임 없음)이라 `Date.UTC(...)`로 그 숫자를 UTC 로 지은 뒤 9시간을 뺀다 —
 * `board.ts::kstMidnightAsUtcIso` 와 같은 공식을 자정 한 시각이 아니라 임의 `HH:MM` 으로
 * 일반화한 것뿐이다(새 판정을 만드는 게 아니라 같은 산수를 다시 쓴다).
 */
function kstHhmmEpochMs(cal: CalendarApi, now: Date, hhmm: string): number {
  const { isoDate } = cal.kstParts(now)
  const [y, mo, d] = isoDate.split('-').map(Number)
  const [hh, mm] = hhmm.split(':').map(Number)
  return Date.UTC(y, mo - 1, d, hh, mm, 0) - 9 * 3600 * 1000
}

/**
 * 1단계 재시도 마감 (`BH` R5-1) — 오늘(KST) 2단계 시각(`STAGE_TIMES[1]`)의 epoch ms 에서
 * ⛔ (`GN`) 지연 개장일에도 **기준 `STAGE_TIMES[1]`(09:03) 그대로**다 — `stageTimesToday` 로 바꾸면 1단계 재시도가 09:53 까지
 *   이어지고 그동안 자동 START 가 `premarketRunning()` 으로 지연되다 09:20 상한을 넘겨 **그날 데몬이 안 뜬다**(손절 감시 0).
 * 1회 편성 상한(`timeoutMs` = `premarketTimeoutMs` 의 선택값 · BG-2 규칙 32)을 뺀 값. 마지막 시도가
 * 편성 상한을 다 써도 2단계 전에 끝난다는 뜻이다. ⛔ 시각 문자열 리터럴을 새로 적지 마라 — 전부
 * `STAGE_TIMES`·선택된 상한에서 파생한다 · ⛔ `timeoutMs` 에 기본값을 두지 마라(호출부가 선택값을
 * 빠뜨리면 데몬 가동일에 10분으로 조용히 돌아간다 · 값은 게이트 `G-BH6` ⓐ가 잰다).
 */
export function stage1RetryDeadlineMs(cal: CalendarApi, now: Date, timeoutMs: number): number {
  return kstHhmmEpochMs(cal, now, STAGE_TIMES[1]) - timeoutMs
}

/**
 * 자동 1단계 프로세스의 벽시계 kill 상한 (`BH` R5-2) — 2단계 발화 폴링(`TRIGGER_POLL_MS`) **전에**
 * 반드시 끝나게 한다(08:00 발화 시 2단계 시각까지 약 62분 40초 여유 중 폴링 간격만큼 먼저 kill).
 * 겹치면 2단계 슬롯이 `running` 이 참인 채로 `busy` 로 **알림 없이** 소비된다(`AG` 불변식 — 이
 * 함수가 지키는 것이 그것이다). 1회 편성 상한(`timeoutMs` · 규칙 32 의 선택값) 아래로는 내려가지
 * 않는다(`Math.max` — 정상 소요를 자르지 않는다). ⛔ 시각 문자열 리터럴 금지 · 기본값 금지(값은 `G-BH6` ⓑ).
 */
export function stage1RunTimeoutMs(cal: CalendarApi, now: Date, timeoutMs: number): number {
  return Math.max(timeoutMs, kstHhmmEpochMs(cal, now, STAGE_TIMES[1]) - now.getTime() - TRIGGER_POLL_MS)
}

/**
 * 오늘자 국면 — `asOfDate` 가 오늘이 **아니면 `null`** 이다.
 *
 * 렌더러의 확인 대화 C-3(*"지금 국면은 DOWNTREND …"* — 하락장 전용 전략 켜짐 여부로 문구가 갈린다 · `CN` R13)만 쓴다.
 * 낡은 국면으로 결과를 예측하면 추측이 되므로(운영규칙 1) 미지는 미지로 넘긴다.
 * ⛔ 판정 함수에 넣지 마라 — 국면은 브리핑 1단계가 **새로 판정하는** 값이다(축 6).
 */
function readTodayRegime(dataRoot: string, cal: CalendarApi): string | null {
  try {
    const raw = readFileSync(resolve(dataRoot, 'state', 'regime.json'), 'utf8')
    const o = JSON.parse(raw) as { asOfDate?: unknown; regime?: unknown }
    if (o?.asOfDate !== cal.kstParts(new Date()).isoDate) return null
    return typeof o.regime === 'string' ? scrub(o.regime) : null
  } catch {
    return null
  }
}

/**
 * 판정 입력을 모은다 — **이 모듈의 유일한 I/O 지점**이다(판정 자체는 순수 함수가 한다).
 *
 * 계획 파일은 **존재만 본다**(불변식 9) — 읽지도, 지우지도, 덮어쓰지도 않는다. 빈 계획도
 * 브리핑 완주의 증거라 `candidates.length` 로 갈라선 안 된다(축 5).
 * 포지션은 **두 파티션을 OR** 로 본다 — 어느 쪽을 정지시키든 *"감시 중인 대상이 있다"* 는
 * 사실은 같다. 판독기는 `rollover.ts` 한 벌이다(⛔ 사본 금지 · F-16).
 */
export function collectGateInput(roots: Roots, cal: CalendarApi, now: Date = new Date()): GateInput {
  const real = readPositionsPartition(roots.data, false)
  const dry = readPositionsPartition(roots.data, true)
  const { hh, mm } = cal.kstParts(now)
  return {
    running,
    positionsReadable: real.readable && dry.readable,
    positionCount: real.count + dry.count,
    todayPlanExists: existsSync(todayPlanPath(roots.data, cal, now)),
    daemonRunning: daemonRunning(roots.data),
    isTradingDay: cal.isTradingDay(now),
    minutesOfDayKST: hh * 60 + mm,
  }
}

/**
 * 스크립트가 준 결과 줄을 읽는다. 자기 프로세스의 출력이라도 형식을 검증하고 마스킹한다.
 *
 * **읽지 못하면 `null` 이다**(마커 부재 · JSON 파싱 실패 · 객체 아님 · §7 `T3c` 판정 ②-바).
 * 예전에는 셋 다 `{}` 라 *"읽었는데 값이 없다"* 와 **구분이 불가능**했는데, 그 구분이
 * `tickPremarketTrigger` 의 판별선이다 — `premarket.mjs` 의 `catch` 는 `notify` 를 **먼저**
 * 하고 `emitResult` 를 나중에 하므로 **마커가 있다 ⟹ 알림이 이미 시도됐다**(대리 지표가
 * 아니라 인과다). ⛔ 실패 시 `{}` 로 되돌리지 마라 — 조용한 유실이 그대로 복귀한다.
 */
function parseResult(stdout: string): Partial<PremarketResponse> | null {
  const line = stdout
    .split(/\r?\n/)
    .reverse()
    .find((l) => l.startsWith(RESULT_MARKER))
  if (!line) return null
  let o: unknown
  try {
    o = JSON.parse(line.slice(RESULT_MARKER.length))
  } catch {
    return null
  }
  if (!o || typeof o !== 'object') return null
  const r = o as Record<string, unknown>
  const str = (v: unknown) => (typeof v === 'string' ? scrub(v) : undefined)
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
  return {
    ok: r.ok === true,
    // `stage`(실패 단계명 문자열)와 `stageNo`(1·2)는 **다른 축**이다 — 덮지 말고 둘 다 싣는다.
    stage: str(r.stage),
    stageNo: num(r.stageNo),
    regime: str(r.regime),
    candidateCount: num(r.candidateCount),
    skippedCount: num(r.skippedCount),
    totalBudgetKRW: num(r.totalBudgetKRW),
    reason: str(r.reason),
  }
}

/**
 * `stage` 는 **자동 트리거만 준다**(1·2). 수동 버튼은 `null` = 인자 없는 전체 실행이다 —
 * 렌더러가 스테이지를 지정할 수 있으면 검증 순서를 우회할 수 있다(W-1의 정신 · §2.5-4).
 */
export async function runPremarket(
  roots: Roots,
  cal: CalendarApi,
  stage: StageNo | null = null,
): Promise<PremarketResponse> {
  // 두 가드 모두 첫 await 이전에 동기적으로 돈다 — 사이에 다른 요청이 끼어들 틈이 없다.
  if (running) return { ok: false, result: 'busy' }
  // ★ **실행 직전에 다시 판정한다**(§5.2). 상태 조회와 클릭 사이에 데몬이 뜨거나 14:00 이
  //   지날 수 있고, 렌더러의 비활성만 믿으면 그 조건이 회귀하는 순간 그대로 통과한다(F-17).
  // BG-2 규칙 32 — 판정 입력을 **한 번** 모은다. 게이트와 소요 상한이 같은 사실(데몬 가동)을 본다.
  const input = collectGateInput(roots, cal)
  const gate = evaluatePremarketGate(input)
  if (!gate.allowed) {
    return {
      ok: false,
      result: 'blocked',
      reason: gate.reason ?? undefined,
      gateCode: gate.code ?? undefined,
    }
  }
  // BW 규칙 1 — sharesDaemon 은 게이트·소요 상한과 같은 판독값이다. ⛔ 데몬 가동을 다시 재지 마라(BG-2 규칙 32).
  running = true
  currentRun = { stage, startedAtMs: Date.now(), sharesDaemon: input.daemonRunning }
  try {
    const now = new Date()
    // BH R5-3 — **자동 1단계일 때만** 재시도 마감 env 와 벽시계 kill 상한을 바꾼다.
    // 마감이 이미 지났으면(예: 앱을 늦게 띄워 재시도 마감 시각을 넘긴 뒤에야 트리거가 도는 경우)
    // env 를 넣지 않는다 — `premarket.mjs::stage1RetryDeadline` 도 부재를 "재시도 0"으로 읽으므로
    // 계약이 같다(마감을 넘긴 재시도를 약속하지 않는다). `stage === null`·`2` 는 선택된 상한 그대로
    // (env 없음). 상한은 데몬 가동 시 ×GUEST_SLOT_EVERY 다(BG-2 규칙 32 · 임대로 한도를 1/3 만 쓴다).
    const runCapMs = premarketTimeoutMs(input)
    const stage1Deadline = stage === 1 ? stage1RetryDeadlineMs(cal, now, runCapMs) : null
    const timeoutMs = stage === 1 ? stage1RunTimeoutMs(cal, now, runCapMs) : runCapMs
    const retryEnv: Record<string, string> =
      stage1Deadline !== null && stage1Deadline > now.getTime()
        ? { [STAGE1_RETRY_ENV]: String(stage1Deadline) }
        : {}
    // L0 C4-3 — 모드·주소는 `.env` 파생 정합 쌍(+ 당일 모드 일관성). 실패면 spawn 0 · **기존 실패 경로**로 돌린다
    //   (`resultLineSeen: false` → 자동 경로는 기존 "스크립트가 결과를 남기지 못했다" 1건 · 수동은 화면 사유).
    const trading = kisChildEnv(roots.data)
    if (!trading.ok) {
      const at = new Date().toISOString()
      const res: PremarketResponse = {
        ok: false,
        result: 'failed',
        at,
        resultLineSeen: false,
        reason: `${trading.reason} — ${trading.detail}`,
        stderrTail: [`${trading.reason} — ${trading.detail}`],
      }
      lastRunAt = at
      lastResult = res
      return res
    }
    const r = await run(
      process.execPath,
      [
        `--env-file=${resolve(roots.data, '.env')}`,
        resolve(roots.repo, 'scripts', 'premarket.mjs'),
        ...(stage === null ? [] : ['--stage', String(stage)]),
      ],
      roots.repo,
      timeoutMs,
      // process.execPath는 electron.exe다. ELECTRON_RUN_AS_NODE가 없으면 자식이 두 번째
      // 앱으로 뜬다. STOCK_ROOT를 빠뜨리면 계획이 다른 폴더의 state/에 쓰여 데몬이 못 읽는다.
      // 모드·주소는 데몬 spawn과 같은 원천(`.env` 파생 정합 쌍)이다 — 이 파이프라인은 KIS 시세를 부르고
      // 그 값으로 진입가·손절선을 정한다. 셸 값이 `.env` 와 다르면 위 파생이 이미 거부했다.
      {
        ELECTRON_RUN_AS_NODE: '1',
        STOCK_ROOT: roots.data,
        ...trading.env,
        ...retryEnv,
      },
      // 실패 원인을 GUI 재시작 뒤에도 복원할 수 있게 전문을 로컬 파일에 남긴다(후보 AQ).
      { dataRoot: roots.data, name: 'premarket' },
    )
    const summary = parseResult(r.stdout)
    const at = new Date().toISOString()
    const res: PremarketResponse =
      r.code === 0 && summary !== null && summary.ok === true
        ? { ok: true, result: 'done', at, ...summary }
        : {
            ok: false,
            result: 'failed',
            at,
            // 마커를 **확인했을 때만** 침묵한다(§7 `T3c` 판정 ②-다 · 알리는 쪽으로 fail-safe).
            resultLineSeen: summary !== null,
            stage: summary?.stage,
            stageNo: summary?.stageNo,
            regime: summary?.regime,
            reason: summary?.reason,
            exitCode: r.code,
            // **stdout이 아니라 stderr가 뒤에 온다.** tail은 마지막 N줄만 남기는데, 하위
            // 스크립트의 성공 로그와 PREMARKET_RESULT 줄이 stdout을 채우고 있어 순서가
            // 반대면 정작 실패 사유(검증 오류 목록 등)가 화면에서 밀려난다.
            stderrTail: tail(`${r.stdout}\n${r.stderr}`),
          }
    // 실패도 반드시 기록한다 — 조용한 실패가 "오늘은 후보가 없었나 보다"로 읽히면 안 된다.
    lastRunAt = at
    lastResult = res
    return res
  } finally {
    running = false
    currentRun = null
  }
}

/**
 * 지금 도는 단계(후보 BF). `--stage N` 실행은 인자 그대로다. 전체 실행은 1 → 2 순차라
 * **이번 실행이 1단계 산출물을 썼는가**로 경계를 가른다 — 아침에 쓴 파일이 남아 있어도 장중
 * 재실행의 1단계 구간을 2단계로 읽지 않는다(1단계 파일은 성공한 시도에서만 쓰인다).
 */
export function runningStageFor(
  run: { stage: StageNo | null; startedAtMs: number } | null,
  stage1DoneAt: string | null,
): StageNo | null {
  if (run === null) return null
  if (run.stage !== null) return run.stage
  return stage1DoneAt !== null && Date.parse(stage1DoneAt) >= run.startedAtMs ? 2 : 1
}
function runningStageOf(stage1DoneAt: string | null): StageNo | null {
  return running ? runningStageFor(currentRun, stage1DoneAt) : null
}

// ---------------------------------------------------------------------------
// 자동 트리거 1회 판정 (§2.5 · 알림 §2.6)
// ---------------------------------------------------------------------------

/**
 * 자동 경로 알림의 **사유 한 줄** — ⛔ `evaluatePremarketGate` 의 `reason` 을 그대로 싣지 마라.
 *
 * 그 문구는 **사용자가 버튼을 누른 장중 편성**을 위한 안내다. 무인 경로에서 버튼용 안내(행동 지시)를
 * 보내면 알림이 사용자를 엉뚱한 행동으로 안내한다(옛 데몬 거부 코드의 *"정지 후 실행"* 이 무감시 공백으로
 * 안내했던 유형 · BG-2 가 그 코드를 지웠다 · 자동 START 상한 알림이 *"끝나는 대로 기동합니다"* 로
 * 차단된 것과 같은 축이다).
 *
 * 그래서 여기 있는 것은 **사실뿐이고 행동 지시가 0건**이다. `Record<GateCode, …>` 라 게이트
 * 코드가 늘면 **컴파일이 깨진다** — 새 코드가 조용히 `undefined` 사유로 나가지 않는다.
 */
export const BLOCKED_CAUSE: Record<GateCode, string> = {
  BUSY: '장전 브리핑이 아직 실행 중이었습니다',
  TODAY_PLAN: '오늘 계획이 이미 있습니다',
  UNKNOWN_POSITIONS: '보유 포지션 파일을 읽지 못했습니다',
  DEADLINE: '장중 편성 마감(14:00)이 지났습니다',
}

/** `tickPremarketTrigger` 의 판정 결과 — 게이트가 **값으로** 잰다(문자열 로그가 아니다). */
export type PremarketTriggerOutcome =
  | 'disabled'
  | 'skipped'
  | 'unmapped'
  | 'already-done'
  | PremarketResult

/**
 * 자동 트리거 1회 판정 + 실행. 20초 폴링 타이머가 호출한다 —
 * (⛔ 이 주석에 타이머 함수명을 리터럴로 적지 마라 — `G-AH7` 이 **소스 전체에서** 그 이름을
 *  세어 *"GUI 새 타이머 0개"* 를 잰다. 주석 한 줄이 그 단언을 빨갛게 만든다.)
 * **`daemonControl.ts::tickAutoStart` 와 같은 모양**이다(주입 가능한 인자 · 판정 가능한 반환값).
 * 클로저 안에 두면 게이트가 값으로 잴 수단이 없어 회귀를 잠그지 못한다.
 *
 * 순서(T3 확정 · ⛔ 바꾸지 마라):
 *   1) `dueTrigger` — 휴장일·중복·소급 없음. 발화 기록을 **먼저** 남긴다(실행이 길어져도 재발화 없음)
 *   2) `stageOfKey` — 모르는 슬롯은 **추측하지 않는다**
 *   3) 오늘 산출물이 이미 있으면 skip(이중 방어) — ⚠️ **알림 0건**(정상 상태다 · §2.5-8)
 *   4) `runPremarket` — AH 게이트는 그 안에서 실행 직전에 재판정된다
 *   5) `blocked` 면 **알림 1건**(§2.6) — 무인 운영에서 조용한 유실을 막는 유일한 통로다
 *   6) `failed` **중 마커를 읽지 못한 것만** 알림 1건(§7 `T3c`) — 스크립트가 자기 실패
 *      알림에 도달하지 못하고 죽은 경우다. 마커가 있으면 **0건**(스크립트가 이미 알렸다)
 *
 * ⛔ **여기서 데몬을 켜거나 끄지 않는다**(§2.5-7). 아침 순서는 시각과 술어로만 만든다 —
 * 자동 START 는 `daemonControl.ts` 의 독립 경로이고 이 함수는 그쪽을 호출하지 않는다.
 *
 * `enabled` 는 **기본값이 `AUTO_TRIGGER_ENABLED` 하나에서 온다**(원천 1벌). 게이트가
 * *"플래그가 꺼지면 애초에 발화하지 않는다"* 를 값으로 재고, 켠 경로도 같은 함수로 잰다 —
 * ⛔ 가변 전역 setter 를 만들지 마라(테스트 간 상태가 새고 프로덕션에서 호출될 수 있다).
 */
export async function tickPremarketTrigger(
  roots: Roots,
  cal: StageCalendarApi,
  enabled: boolean = AUTO_TRIGGER_ENABLED,
): Promise<PremarketTriggerOutcome> {
  if (!enabled) return 'disabled'
  const now = new Date()
  const times = stageTimesToday(cal, now) // GN — 지연 개장일엔 2단계만 뒤로(키·스테이지가 같은 목록을 본다)
  const key = dueTrigger(cal, now, lastFired, times)
  if (!key) return 'skipped'
  // 발화 기록을 **먼저** 남긴다. 실행이 길어져도 다음 폴링이 같은 슬롯을 다시 쏘지 않는다.
  // (`dueTrigger` 의 키에 시각이 들어 있어 **단일 `lastFired` 로도 두 슬롯이 각각 1회** 뛴다.)
  lastFired = key
  const stage = stageOfKey(key, times)
  if (stage === null) return 'unmapped' // 도달 불가(목록에서 파생된 키) — 스테이지를 추측하지 않는다
  // 오늘 이미 돌았으면 건너뛴다. **증거가 스테이지마다 다르다**: 1단계는 자기 산출물 또는
  // 계획 파일(둘 다 "오늘 돌았다" 이다 — ⛔ `regime.json` 을 다시 갈아치우지 마라), 2단계는
  // 계획 파일. ⚠️ 후보 AH 축 5 이후로는 **수동 버튼도** 계획이 있으면 거부된다(`TODAY_PLAN`).
  // 이 검사는 그래도 남긴다: 게이트가 회귀해도 자동 재실행이 계획을 갈아치우지 않는다(이중 방어).
  const alreadyDone =
    existsSync(todayPlanPath(roots.data, cal, now)) ||
    (stage === 1 && existsSync(todayStage1Path(roots.data, cal, now)))
  if (alreadyDone) {
    console.log(`[gui] 장전 브리핑 ${key} (${stage}단계) 건너뜀 — 오늘 산출물이 이미 있습니다.`)
    return 'already-done'
  }
  const r = await runPremarket(roots, cal, stage)
  console.log(
    `[gui] 장전 브리핑 ${key} (${stage}단계) → ${r.result}` +
      `${r.regime ? ` (${r.regime}, 후보 ${r.candidateCount ?? '?'}종목)` : ''}` +
      `${r.reason ? ` (${r.reason})` : ''}`,
  )
  if (r.result === 'blocked') {
    // ⛔ **기동 약속·정지 지시를 넣지 마라.** 이 알림이 말하는 것은 *"오늘 이 단계가 돌지
    //    않았다"* 와 *"그 대가는 신규 진입 0이다"* 둘뿐이고, 감시 축은 **사실**로만 적는다 —
    //    `TODAY_PLAN`·`DEADLINE`·`UNKNOWN_POSITIONS` 로 막힌 날은 **데몬 생사를 보기 전에**
    //    먼저 반환하므로 그 순간 데몬이 꺼져 있을 수 있고, 그러면 *"감시는 정상"* 이 거짓이
    //    된다. 차단이 감시를 **바꾸지 않는다**는 것은 어느 사유에서도 참이다.
    //    (⛔ 이 근거로 `BUSY` 를 들지 마라 — 그 코드는 이 경로에서 **도달 불가**다:
    //     `runPremarket` 이 `running` 을 먼저 보고 `'busy'` 로 빠져 게이트에 닿지 않는다.
    //     ⛔ 그래도 `BLOCKED_CAUSE.BUSY` 키는 지우지 마라 — `Record` 전수성이 깨진다.)
    // 발송은 best-effort 다(`sendAutoStartNotification` 이 예외를 삼킨다) — 알림 실패가
    // 브리핑 판정을 바꾸지 않는다.
    await sendAutoStartNotification(
      roots,
      `🚫 장전 브리핑 ${stage}단계 차단 — 신규 진입 0\n` +
        `오늘 신규 진입은 0건입니다(소급 실행 없음) — 보유 종목의 손절 감시는 이 차단의 영향을 받지 않습니다.\n` +
        `사유: ${r.gateCode ? BLOCKED_CAUSE[r.gateCode] : '차단 사유를 확인하지 못했습니다'}\n\n` +
        `${key}`,
    )
  }
  // ★ **자식이 자기 실패 알림에 도달하기 전에 죽은 경우만** GUI 가 대신 알린다(§7 `T3c`).
  //   `.env` 부재 · import 시점 예외 · spawn 실패 · 타임아웃 강제 종료면 스크립트의 실패
  //   알림이 **나가지 못하고** 여기서 콘솔 로그로만 끝나 무인 운영에서 조용히 유실된다.
  //   ⛔ **`r.result === 'failed'` 만으로 넓히지 마라** — 정상 실패는 스크립트가 이미
  //      알리므로 **2건**이 된다(판별선은 `PREMARKET_RESULT` 마커 부재 하나다).
  //   ⛔ **`=== false` 로 쓰지 마라** — 필드를 빠뜨린 리팩터가 **조용한 유실로 복귀**한다.
  //      반대 방향이면 *"이미 실패 알림이 간 날"* 의 중복 1건으로 끝난다(미탐이 더 비싸다).
  //   ⛔ **`exitCode`·`stderrTail` 을 술어에 섞지 마라** — 정상 실패도 `1`, 크래시도 `1` 이라
  //      정보가 0이고, 문자열 매칭은 문구 드리프트에 매달리는 대리 지표다.
  if (r.result === 'failed' && r.resultLineSeen !== true) {
    // 🚨 스테이지 번호는 **`stageOfKey` 의 지역값**이다 — `r.stageNo` 의 출처가 하필
    //    **마커**라서(없어서 보내는 알림이다) 그것을 쓰면 문안이 *"?단계"* 가 된다.
    // ⛔ `stderrTail` 금지(경로·환경 문자열이 그대로 나간다 · 화면은 이미 갖고 있다) ·
    //    ⛔ `r.reason` 금지 · ⛔ 행동 지시·기동 약속 금지(무감시 공백 안내 금지).
    // 마지막 두 줄은 `blocked` 와 **같은 사실**이다 — 실패가 감시를 바꾸지 않는다.
    await sendAutoStartNotification(
      roots,
      `⚠️ 장전 브리핑 ${stage}단계 실패 — 신규 진입 0\n` +
        `오늘 신규 진입은 0건입니다(소급 실행 없음) — 보유 종목의 손절 감시는 이 실패의 영향을 받지 않습니다.\n` +
        `사유: 스크립트가 결과를 남기지 못하고 종료했습니다\n\n` +
        `종료 코드 ${r.exitCode ?? '없음(강제 종료 또는 실행 시작 실패)'} · ${key}`,
    )
  }
  return r.result
}

// ---------------------------------------------------------------------------
// 등록
// ---------------------------------------------------------------------------
export async function registerPremarket(roots: Roots): Promise<void> {
  // 휴장일 판정은 engine/calendar.mjs 하나뿐이다(schedule.ts의 loadCalendar가 그것만 읽는다).
  const cal = await loadCalendar(roots.repo)

  // 브리핑이 도는 동안 데몬 기동을 막는다(역방향 가드). 이쪽 `running`이 유일한 출처다.
  // BW 규칙 2 — 둘째 훅: 데몬과 함께 시작된 브리핑이면 수동 START 의 409·편성 락을 면제한다.
  setPremarketProbe(
    () => running,
    () => running && currentRun?.sharesDaemon === true,
  )

  ipcMain.handle(CHANNELS.premarketRun, () => runPremarket(roots, cal))

  ipcMain.handle(CHANNELS.premarketStatus, (): PremarketStatus => {
    const now = new Date()
    const input = collectGateInput(roots, cal, now)
    const stage1DoneAt = fileWrittenAt(todayStage1Path(roots.data, cal, now))
    return {
      running,
      runningStage: runningStageOf(stage1DoneAt),
      lastRunAt,
      lastResult,
      // 날짜 판정은 여기서 끝낸다(⛔ 렌더러로 내보내지 마라). 파싱 실패는 **미지가 아니라
      // "오늘이 아님"** 으로 접는다 — 이 플래그의 용도가 *"오늘 것일 때만 보여준다"* 라서
      // 거짓 양성(어제 결과를 오늘로 표시)이 거짓 음성(표시 생략)보다 나쁘다.
      lastRunToday: (() => {
        if (lastRunAt === null) return false
        const t = new Date(lastRunAt)
        if (Number.isNaN(t.getTime())) return false
        return cal.kstParts(t).isoDate === cal.kstParts(now).isoDate
      })(),
      todayPlanExists: input.todayPlanExists,
      // 기준은 **2단계 시각**이다(§2.5-5). 1단계 시각으로 재면 08:31~09:03 내내 거짓 경고가 뜬다.
      // GN — 오늘의 2단계 시각(지연 개장일엔 뒤로 · 10:03 전 거짓 경고 0).
      staleToday:
        cal.isTradingDay(now) && timePassed(cal, now, stageTimesToday(cal, now)[1]) && !input.todayPlanExists,
      stage1: {
        doneAt: stage1DoneAt,
        stale: cal.isTradingDay(now) && timePassed(cal, now, STAGE_TIMES[0]) && stage1DoneAt === null,
      },
      gate: evaluatePremarketGate(input),
      positionCount: input.positionCount,
      todayRegime: readTodayRegime(roots.data, cal),
      watchGapRisk: watchGapRisk(input),
      // 시각의 원천은 상수 하나다 — 렌더러는 이 값을 **렌더링만** 한다(리터럴 사본 0건).
      stageTimes: stageTimesToday(cal, now),
      todayPlanBlocks: readTodayPlanBlocks(roots.data, cal, now),
    }
  })

  // 플래그를 되돌린 빌드(위 상수 주석)에서는 타이머 자체를 걸지 않는다.
  if (!AUTO_TRIGGER_ENABLED) {
    console.log('[gui] 장전 브리핑 자동 트리거 비활성 — 수동 버튼으로만 실행됩니다.')
    return
  }
  setInterval(() => void tickPremarketTrigger(roots, cal), TRIGGER_POLL_MS)
}
