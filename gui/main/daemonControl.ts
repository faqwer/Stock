import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { ipcMain, type MessageBoxOptions } from 'electron'

import type { Roots } from './config'
import { run as runChild, scrub } from './childProc'
import { appendLogLine, dailyLogPath, kstDate, logDir } from './logSink'
import {
  childTradingEnv,
  missingRequired,
  modeOf,
  readEnvText,
  valueOf,
  type ChildTradingEnv,
  type TradingMode,
} from './envFile'
import { dueTrigger, hhmmOfMinutes, loadCalendar, type CalendarApi } from './schedule'

/**
 * 데몬 제어·관측 (IPC `daemon:status` / `daemon:start` / `daemon:stop`).
 *
 * **경로는 두 갈래다**(SystemDesign §3.5). `engine/`·`scripts/`는 코드 루트(`roots.repo`),
 * `.env`·`state/`·`logs/`는 데이터 루트(`roots.data`)에서 찾는다. 설치본에서 둘은 다른
 * 폴더이고(코드는 `resources/`, 데이터는 `%LOCALAPPDATA%\StockDaemon`), 개발 실행에서는
 * 같다. 데몬에는 `STOCK_ROOT`로 데이터 루트를 주입한다 — 주입을 빠뜨리면 데몬이 자기 코드
 * 옆의 빈 `state/`를 보고 보유 종목 없이 매매를 시작한다.
 *
 * **코드 루트에는 쓰지 않는다.** 설치본에서 그곳은 NSIS가 관리하는 읽기 전용에 가까운
 * 영역이다 — 이 파일의 `roots.repo` 사용처는 전부 읽기다(데몬 경로·cwd·ESM import).
 *
 * `frontend/devServer/localControl.ts`의 이관본이다. **spawn 계약·하트비트 판독·실행 상태
 * 판정 3분기·live 차단·로그 꼬리 읽기는 무변경.** 바뀐 것은 껍데기뿐이다:
 * HTTP 라우팅 → `ipcMain.handle`, `res.statusCode` → 응답 객체의 `code` 필드.
 *
 * **폐기한 것(§폐기된 불변식):** loopback 바인딩 검증 · Host 헤더 검사 · Origin 검사 ·
 * `X-Local-Control` CSRF 헤더. IPC는 격리된 채널이라 외부 네트워크가 도달할 수 없고,
 * CSRF의 개념적 대체는 preload의 채널 whitelist다.
 *
 * **이 모듈은 주문 엔진을 켤 수 있다.** `engine/daemon.mjs`를 **import하지 않는다**(§A-1) —
 * spawn만 한다. import 하나로 주문 루프가 떴던 사고 이력의 결과다.
 *
 * **state/에 한 바이트도 쓰지 않는다**(§A-5). 상태 파일의 유일한 쓰기 주체는 데몬이다.
 * 쓰기는 logs/ 뿐이다 — 데몬 로그 파일 열기와 알림 미설정·실패 기록(`gui-notify` · 후보 AL).
 */

// 채널명은 preload가 단일 출처다. **타입 위치로만** 참조한다 — 값 import(`import { CHANNELS }`)를
// 하면 main이 preload를 실행하게 되고, 거기엔 contextBridge가 없어 기동 즉시 크래시한다.
// 타입 위치라 컴파일 후 require가 남지 않으면서, 채널명이 어긋나면 컴파일이 깨진다.
const CHANNELS: Pick<typeof import('./preload').CHANNELS, 'status' | 'start' | 'stop' | 'snapshot'> =
  {
    status: 'daemon:status',
    start: 'daemon:start',
    stop: 'daemon:stop',
    snapshot: 'state:snapshot',
  }

// ---------------------------------------------------------------------------
// 프로세스 상태 (모듈 스코프 — 앱 수명과 같다)
// ---------------------------------------------------------------------------
let child: ChildProcess | null = null
let childDryRun: boolean | null = null
let logFd: number | null = null
let logFilePath: string | null = null
let lastExit: { code: number | null; signal: string | null; at: string } | null = null
/** spawn 진행 중 플래그. 연타로 자식이 둘 생기는 것을 막는다(409는 최종 방어선이다). */
let starting = false
/**
 * 마지막으로 이 GUI 가 데몬을 성공 spawn 한 KST 날짜(YYYY-MM-DD). 자동 START 배지
 * (`buildAutoStart` 의 `STARTED`)가 "오늘 이미 수동 START 했나"를 가르는 근거다. `child` 가 이후
 * 종료돼도 지운다면 배지가 되살아나 잘못된 안내가 뜬다.
 */
let lastGuiStartedDate: string | null = null

/**
 * 장전 브리핑이 도는 중인지 묻는 훅. `premarket.ts`가 등록한다.
 *
 * **역방향 가드다.** `premarket.ts`는 시작 시점에 데몬 가동 여부를 보지만, 그 뒤로 파이프라인이
 * 2~10분 돈다. 그 사이에 기동 버튼이 눌리면 `apply-plan`이 **가동 중인 데몬이 읽고 있는**
 * `plan-*.json`을 갈아치운다. 단방향 검사만으로는 이 창이 닫히지 않는다.
 *
 * 값 import 대신 훅을 쓰는 이유는 순환 참조다 — `premarket.ts`가 이미 이 모듈을 import한다.
 */
let premarketBusy: () => boolean = () => false
/**
 * `sharesDaemon` — 도는 브리핑이 **데몬과 공존하는 기준으로 spawn 됐는가**(후보 BW 규칙 2).
 * 소요 상한이 ×`GUEST_SLOT_EVERY` 로 잡힌 실행이면 데몬이 다시 떠도 상한이 깨지지 않는다(BW §1 P4).
 * 생략하면 `false` 로 **되돌린다**(fail-closed) — 옛 호출 `setPremarketProbe(() => true)` 는
 * "공존 아님"으로 읽혀 현행 409 그대로다. setter 를 따로 두지 않은 이유: 브리핑이 가져오는
 * 이름 집합을 늘리지 않는다(G-AG18 ⓔ).
 */
let premarketSharesDaemon: () => boolean = () => false
export function setPremarketProbe(probe: () => boolean, sharesDaemon: () => boolean = () => false): void {
  premarketBusy = probe
  premarketSharesDaemon = sharesDaemon
}

/**
 * 수동 START 의 브리핑 판정(BW 규칙 3 · 순수). ⛔ `=== true` 를 truthy 로 느슨하게 하지 마라 —
 * 훅이 이상한 값을 내면 면제가 아니라 현행 409 로 떨어져야 한다.
 */
export function premarketStartVerdict(s: { busy: unknown; sharesDaemon: unknown }): 'ALLOW' | 'BLOCK' {
  if (s.busy !== true) return 'ALLOW'
  return s.sharesDaemon === true ? 'ALLOW' : 'BLOCK'
}

// ---------------------------------------------------------------------------
// 자동 트리거 상태 (WORK-2026-08-18 auto-start S1)
// ---------------------------------------------------------------------------
/**
 * 데몬 자동 START 시각. `gui/main/premarket.ts`의 브리핑 1단계와 같은 트리거 골격
 * (`dueTrigger`·`loadCalendar`·`TRIGGER_POLL_MS`)을 재사용한다 — 복제하면 휴장일
 * 판정이 갈라져 데몬만 켜지는 사고가 난다(스펙 §⑤).
 *
 * ⚠️ **소급 실행이 없다** (`dueTrigger` 계약). 슬롯이 지난 뒤에 GUI 를 켜면 그날은
 * 자동 기동되지 않는다. 놓친 사실은 화면 배지로 알린다(U-2).
 *
 * ⚠️ **모드는 여기서 정하지 않는다** — `.env` 의 `TRADING_MODE` 가 원천이고(L0 스펙 C3), `startDaemon()` 이
 * `envFile.ts::childTradingEnv` 가 파생한 정합 쌍(`TRADING_MODE`·`KIS_BASE_URL`)을 spawn env 에 심는다. 판독 불가·
 * 모드/주소 불일치·셸 충돌이면 `checkStartBlocked()` 가 차단한다(자동 실패 → 알림). 방어선은 C3(파생) + 데몬 자신의
 * 기동 정합 검사(C1 · `engine/daemon.mjs::bootModeError`)다. live 도 같은 시각·같은 게이트로 돈다(⛔ live 전용 분기 금지).
 *
 * 🚨 **09:05 → 08:55 (후보 BG-3 · 아침 공백 제거).** 순서는 *1단계 → START 08:55 → 개장 09:00 →
 * 2단계 09:03(guest) → 상한 09:20* 이다. 데몬이 개장 전에 떠 있어야 정규장 첫 분부터 손절 감시가
 * 선다 — 08:55~09:00 은 `PRE_AUCTION` 이라 부팅(잔고 대조·기준 자산)만 끝난다. 2단계가 데몬 가동 중에
 * 도는 것은 BG-2(임대 guest · `DAEMON_PLAN_EXISTS` 만 거부)가 열었다.
 * ⛔ **09:00 이후로 미루지 마라**(정규장 무감시) · ⛔ **BG-2 없이 이 순서를 쓰지 마라**(옛 데몬 가드면
 * 2단계가 매 거래일 차단 = 신규 진입 영구 0).
 * ⛔ 이 시각을 `AUTO_TRIGGER_ENABLED` 에 묶지 마라 — 플래그를 켜는 날 한쪽을 빠뜨리면
 * 신규 진입이 영구 0 이 된다. 아침 순서는 **하나**다.
 */
export const AUTO_START_TIMES: readonly string[] = ['08:55']
const AUTO_START_POLL_MS = 20_000
/** 오늘 슬롯이 이미 발화됐는가(`YYYY-MM-DD HH:MM`). */
let autoStartFired: string | null = null

/**
 * 계획 편성 락의 나이 상한 — **`engine/daemonPid.mjs`의 `BUILD_PLAN_LOCK_MAX_AGE_MS`와 같은
 * 값(15분)이어야 한다.** 갈라지면 GUI 와 엔진이 다른 판정을 낸다 (스펙 ③ §7.6 · G-M33).
 */
const BUILD_PLAN_LOCK_MAX_AGE_MS = 15 * 60 * 1000

/** 이 차단 사유만 "차단" 이 아니라 "지연" 으로 처리한다 (스펙 ③ §7.6). */
const AUTO_START_DEFER_REASON = '계획 편성 실행 중'
/**
 * 두 번째 지연 사유 — GUI in-process 브리핑 플래그 (후보 AG §2.7.1).
 *
 * 편성 락은 `build-plan` 이 끝나면 풀리는데 2단계는 **`apply-plan` 으로 끝난다**
 * (`apply-plan.mjs` 는 락을 쥐지 않는다). 그 구간이 매 거래일 열리고, 거기서 자동 START 가
 * 발화하면 `checkStartBlocked` 는 `null` → `startDaemon` 이 409 → **`failed` 로 확정되며
 * 슬롯이 소비된다**(소급 실행 없음 = 그날 데몬이 뜨지 않는다). 그래서 지연 사유로 승격한다.
 */
const AUTO_START_PREMARKET_DEFER_REASON = '장전 브리핑 실행 중'
/**
 * 세 번째·네 번째 지연 사유 (후보 CM). 재배치 락(`state/rollover.pid` — `rollover-lines` 와
 * 상태 동기화의 포지션 쓰기가 공유)·GUI 재배치(미리보기 포함)·GUI 장후 정산은 전부 "끝나면
 * 기동" 이 정답인 진행 중 작업이다 — 차단하면 슬롯이 소비돼 그날 감시가 0 이 된다.
 * 진짜 재배치와 동기화를 구분하지 않는다(CM Q1 · 출처 태그·새 락 파일이 필요해진다).
 * ⚠️ 재배치 사유 문자열은 `checkStartBlocked` 배너·수동 START 차단 문구와 **같은 값**이다.
 */
const AUTO_START_ROLLOVER_DEFER_REASON = '재배치 실행 중'
const AUTO_START_POSTMARKET_DEFER_REASON = '장후 정산 실행 중'
/**
 * 재배치 락의 나이 상한 — **`engine/daemonPid.mjs`의 `ROLLOVER_LOCK_MAX_AGE_MS`와 같은 값(10분)
 * 이어야 한다**(G-CM4 가 리터럴을 대조한다). 엔진이 이미 무시하는 stale 락(pid 재사용)을 GUI 만
 * 보고 09:20 상한까지 자동 START 를 지연시키지 않게 한다(후보 CM 규칙 4).
 */
const ROLLOVER_LOCK_MAX_AGE_MS = 10 * 60 * 1000
/**
 * 지연 상한 — KST 09:20 (후보 AG §2.7.2). 설정으로 노출하지 않는다(스펙 확정값).
 *
 * 🚨 **`AUTO_START_TIMES` 와 반드시 함께 움직인다.** 상한이 슬롯보다 앞이면 슬롯은
 * **발화 즉시 상한 도달**이라 지연 경로가 통째로 죽는다(= 편성 중이면 그날 감시 0).
 * 🚨 클라우드 감시자 v8 의 미기동 임계(`watchdog_not_started_hhmm()`)가 이 값에서 파생된다 — `G-AN1` 이 잠근다.
 */
export const AUTO_START_DEFER_DEADLINE_MIN = 9 * 60 + 20
/**
 * 지연 중인 슬롯 키. **`autoStartFired`와 별 변수다** — `dueTrigger`의 소급 금지 계약을
 * 건드리지 않고(슬롯이 지나면 다시 발화하지 않는다) 재시도만 이 변수로 잇는다.
 * 달력 오판일(AW)에는 `armAutoStartToday` 가 이 변수로 오늘 1회를 무장한다(BG-3 규칙 38).
 */
let autoStartDeferredKey: string | null = null
/**
 * 오늘 슬롯이 발화했으나 **기동하지 못한** 결과(후보 AP R1-1) — 상한 도달·게이트 차단·spawn 실패.
 * 셋 다 `autoStartFired = key` 인 채로 끝나 발화 기록만으로는 `busy` 와 구별되지 않는다 —
 * 그래서 기동 못 한 날 화면이 침묵했다. `label` 은 짧은 사유만 싣는다(⛔ `result.error`·
 * `blocked.detail` 금지 — 상세·pid·경로는 텔레그램과 `startBlocked` 배너가 소유한다).
 */
let autoStartOutcome: { key: string; label: string } | null = null
/**
 * 자동 START 기동 확인 창 (후보 BC R1). spawn 성공은 "떴다" 가 아니다 — 계좌 잠금·다른 PC 가드·
 * 부팅 fatal 은 전부 기동 직후 스스로 끝난다. 이 창 안에 끝나면 성공이 아니라 실패로 알린다.
 * 60초 = 부팅 경로의 네트워크 왕복(가드 GET+PATCH · KIS 판독 · 미러)이 타임아웃까지 가도 대부분 끝나는 폭.
 */
let autoStartBootConfirmMs = 60_000
/** 사용자가 STOP 한 자식 — 확인 창 안의 종료를 "기동 직후 종료" 로 오경보하지 않으려는 표식(BC R1). */
let stopRequestedChild: ChildProcess | null = null
/** 알림 발송 훅(주입) — 테스트만 채운다. 프로덕션은 null 이고 아래가 실제 CLI 를 spawn 한다. */
let notifyTelegramScript: ((message: string) => Promise<void>) | null = null

/**
 * 익일 라인 재배치가 도는 중인지 묻는 훅. `rollover.ts`가 등록한다 (단계 2.5 S5).
 *
 * **위와 같은 역방향 가드다.** `rollover.ts`도 시작 시점에 데몬 가동 여부를 보지만, 그 사이에
 * 기동 버튼이 눌리면 데몬이 틱마다 `positions.json`을 read-modify-write하면서 **재배치 결과를
 * 통째로 덮어쓴다**(백로그 후보 E-1). 손절선 상향이 조용히 사라지는 형태라 다음 날 아침까지
 * 아무도 모른다. 재배치는 몇 초로 짧지만, 창이 좁다고 한쪽만 막으면 그 좁은 창이 곧 사고다.
 */
let rolloverBusy: () => boolean = () => false
export function setRolloverProbe(probe: () => boolean): void {
  rolloverBusy = probe
}
/** GUI 재배치가 도는 중인가 — 모드 전환 전제 P1(`modeSwitch.ts`)이 본다(⛔ `rollover.ts` 에 사본 금지 · 훅은 하나다). */
export function rolloverRunning(): boolean {
  return rolloverBusy()
}

/**
 * 장후 정산 패스가 도는 중인지 묻는 훅. `postmarket.ts`가 등록한다 (후보 Y-5 §4.6).
 *
 * **필요한 구간은 `settle-day` 뿐이다** — 재배치는 `rolloverBusy` 가 이미 막는다(옛 월간 보유 편성은 EU 에서 삭제 · 종목마스터 갱신 `kis-master` 는 KIS 를 쓰지 않는다).
 * `settle-day` 만 어떤 락도 쥐지 않는데
 * 그 구간은 ~5분이고 KIS 를 ~180회 태운다. 그 사이 데몬이 뜨면 limiter 가 프로세스별로
 * 갈라져 **개장 시세가 아니라 캔들 수집이 `EGW00201` 로 밀린다.**
 *
 * ⛔ `checkStartBlocked` 안에 넣지 마라 — 그 함수는 파일 기반 판정(렌더러 배너용)이고
 *    이 상태는 GUI main 의 in-process 플래그다. 두 축을 섞으면 배너가 거짓을 말한다.
 */
let postmarketBusy: () => boolean = () => false
export function setPostmarketProbe(probe: () => boolean): void {
  postmarketBusy = probe
}

/** 같은 훅을 설정 저장(`settings.ts`)도 본다 — 브리핑이 도는 중에는 `.env`를 고치지 않는다. */
export function premarketRunning(): boolean {
  return premarketBusy()
}

/**
 * 장후 정산 패스가 도는 중인가(후보 AU R4-3·R4-5 리뷰 차단 · `race:`). `postmarketBusy` 는
 * 이미 `registerPostmarket` 이 등록해 둔 훅이다 — `sync.ts` 의 adopt 가 이것을 재사용해
 * `settle-day` 구간(락 없음 · ~5분 · KIS ~180회)과 겹쳐 `positions.json`·`regime.json` 을
 * 동시에 건드리는 것을 막는다. ⛔ `postmarket.ts` 에 사본을 만들지 마라 — 훅은 하나다.
 */
export function postmarketRunning(): boolean {
  return postmarketBusy()
}

/**
 * 수동 동기화("지금 동기화"·채택 · `sync.ts::runSyncState`)가 도는 중인가 (후보 CN-4c R2).
 * `registerSync` 가 등록한다. 전략 탭 저장 잠금(`strategies.ts::lockReason`)이 본다 — 상태 동기화 스크립트의
 * CAS 와 rename 사이 수 ms 창에 GUI 저장이 끼면 settings·strategies 가 어긋난다. ⛔ `sync.ts` 에 사본을 만들지 마라.
 */
let syncBusy: () => boolean = () => false
export function setSyncProbe(probe: () => boolean): void {
  syncBusy = probe
}
export function syncRunning(): boolean {
  return syncBusy()
}

const HEARTBEAT_STALE_MS = 120_000 // 틱은 limiter 대기로 수십 초 걸린다. 오경보는 진짜 경보를 죽인다

/**
 * 데몬 무응답 **알림** 임계 (2026-08-25 사용자 결정).
 *
 * 화면 배지(`HEARTBEAT_STALE_MS` = 2분)보다 **보수적이다.** 배지는 눈에 보일 때만 비용이
 * 들지만 알림은 폰을 울린다 — 오경보가 반복되면 진짜 경보가 무시된다.
 *
 * ★ **왜 GUI 가 이 일을 하나.** 데몬이 hang 이면 데몬 스스로는 알릴 수 없다. 클라우드
 *   감시자(v7)도 같은 사고를 보지만 임계가 **5분**이고, Supabase·Edge Function·`WATCHDOG_INVOKE_KEY`
 *   가 모두 설정돼 있어야 한다(선택 기능이라 비면 전 경로 no-op). GUI 는 **로컬 `.env` 의 봇
 *   토큰**으로 3분에 알리므로 그 전제가 없다. 대신 **GUI 가 떠 있어야만** 동작한다 —
 *   PC 전원·절전·GUI 종료는 못 잡는다. 클라우드 감시자를 대체하지 않고 보완한다(커버 범위가 다르다).
 */
const HEARTBEAT_ALERT_MS = 180_000
const LOG_TAIL_BYTES = 8192
const LOG_TAIL_LINES = 60
const LOG_LINE_MAX = 500

interface PositionSummary {
  positions: unknown[]
  totalUnrealizedPct: number
  positionsCount: number
}
type SummarizeFn = (positions: unknown[]) => PositionSummary

// ---------------------------------------------------------------------------
// 헬퍼
// ---------------------------------------------------------------------------

function readJsonFile(path: string): any | null {
  try {
    if (!existsSync(path)) return null
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    // 데몬이 쓰는 중이거나 손상된 파일. 오류로 올리지 않고 "없음"으로 다룬다 —
    // 관측 실패가 화면을 깨뜨리면 안 된다.
    return null
  }
}

function readFileSync_safe(path: string): string | null {
  try {
    return existsSync(path) ? readFileSync(path, 'utf8') : null
  } catch {
    return null
  }
}

/** 프로세스 존재 확인. EPERM은 "다른 사용자 소유로 존재함"이므로 살아 있는 것이다. */
function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (e: any) {
    return e?.code === 'EPERM'
  }
}

/** 로그 파일의 마지막 8KB만 읽어 최근 60줄, 줄당 500자로 자른다. */
function readLogTail(path: string | null): string[] {
  if (!path || !existsSync(path)) return []
  let fd: number | null = null
  try {
    fd = openSync(path, 'r')
    const size = fstatSync(fd).size
    const len = Math.min(LOG_TAIL_BYTES, size)
    if (len === 0) return []
    const buf = Buffer.alloc(len)
    readSync(fd, buf, 0, len, size - len)
    return buf
      .toString('utf8')
      .split(/\r?\n/)
      .filter((l) => l.trim() !== '')
      .slice(-LOG_TAIL_LINES)
      .map((l) => (l.length > LOG_LINE_MAX ? `${l.slice(0, LOG_LINE_MAX)}…` : l))
  } catch {
    return []
  } finally {
    if (fd !== null) closeSync(fd)
  }
}

// ---------------------------------------------------------------------------
// 기동 사전 검사 — live 차단(§A-4) · 모드/주소 정합(§7.1.3) · 필수 설정(§7.1.1)
// ---------------------------------------------------------------------------

/**
 * 기동 사전검사. 하나라도 걸리면 START 버튼이 사유와 함께 잠긴다.
 *
 * 판독은 `envFile.ts`가 한다 — 같은 파서를 설정 화면과 공유해야 한 쪽만 고쳐지는 일이
 * 없다(`TRADING_MODE="live" # 실전` 같은 형태를 놓치면 1층 방어가 통째로 뚫린다).
 * `.env` 원문·값은 여기서도 밖으로 나가지 않는다 — 사유 문자열에 담기는 것은 키 이름과
 * `KIS_BASE_URL`(시크릿 아님)뿐이다.
 */
function checkStartBlocked(dataRoot: string): { reason: string; detail: string } | null {
  // L0 C4-1 — `.env` 판독 실패·부재 · 모드 판독 불가 · 모드/주소 불일치(§7.1.3) · 셸 충돌은 **모드 원천 1곳**
  // (`childTradingEnv`)이 한 번에 판정한다. `.env` 와 셸 **양쪽**을 보므로 `--env-file` 우선순위에 의존하지 않는다.
  // ⛔ 여기에 모드 판독 사본을 두지 마라 · ⛔ 당일 모드 일관성(`kisChildEnv`)을 START 에 걸지 마라(C4-4 —
  //    전환일 다음 날 아침은 어제 하트비트라 걸리지 않지만, 걸면 모드를 고친 사용자가 기동을 못 한다).
  const m = childTradingEnv(dataRoot)
  if (!m.ok) return { reason: m.reason, detail: m.detail }
  let text: string | null
  try {
    text = readEnvText(dataRoot)
  } catch {
    // 위에서 읽혔는데 지금 못 읽는다 — 같은 사유로 막는다(판독 실패를 "정상" 으로 접지 않는다).
    return {
      reason: '.env 판독 실패',
      detail: '.env를 읽을 수 없어 필수 설정을 확인하지 못했습니다. 기동하지 않습니다.',
    }
  }
  if (text === null) {
    return { reason: '.env 없음', detail: '데이터 폴더의 .env가 사라졌습니다. 기동하지 않습니다.' }
  }

  // 필수 키가 비면 데몬은 KIS 인증·주문을 못 한다. "기동 실패 후 로그를 뒤지게" 하지 않고
  // 어느 항목이 빠졌는지 이름으로 알린다(§7.1.1).
  const missing = missingRequired(text)
  if (missing.length > 0) {
    return {
      reason: '필수 설정 누락',
      detail: `설정 화면에서 다음 항목을 입력해야 기동할 수 있습니다: ${missing.join(' · ')}`,
    }
  }

  // 명령줄 재배치(`node scripts/rollover-lines.mjs`)가 도는 중이면 기동하지 않는다
  // (백로그 O-5 · `race:`). 아래 `rolloverBusy` 훅은 GUI main 의 in-process 플래그라
  // 이 경로를 보지 못한다. **여기 두는 이유는 배너다** — 이 함수의 결과가 `buildStatus` 의
  // `startBlocked` 로 렌더러에 실리므로, 사용자가 버튼을 누르기 **전에** 사유를 본다.
  // 데몬 자신도 같은 락을 확인하므로(engine/daemon.mjs) 이 검사는 두 번째 방어다.
  const cliRolloverPid = liveRolloverPidFromFile(dataRoot)
  if (cliRolloverPid) {
    return {
      reason: AUTO_START_ROLLOVER_DEFER_REASON,
      detail: `익일 라인 재배치가 명령줄에서 실행 중입니다 (pid ${cliRolloverPid}). 지금 기동하면 데몬이 포지션 파일을 덮어써 손절선 상향이 유실됩니다.`,
    }
  }

  // 계획 편성(`build-plan.mjs`·`screen-candidates.mjs`)이 도는 중이면 기동하지 않는다
  // (스펙 ③ §7.6 · `ratelimit:`). 정상 경로에서는 무거운 KIS 축이 **장후**로 옮겨져 겹칠
  // 일이 없고(§7.2), 이건 그 밖의 경로(수동 실행·시계 오차)를 위한 2차 방어다.
  // ★ **이 사유는 자동 START 에서 차단이 아니라 지연으로 처리된다**(`tickAutoStart`) —
  //   차단하면 그날 감시가 0 이 된다(소급 실행 없음).
  const buildPlanPid = liveBuildPlanPidFromFile(dataRoot)
  if (buildPlanPid) {
    return {
      reason: AUTO_START_DEFER_REASON,
      detail: `계획 편성이 실행 중입니다 (pid ${buildPlanPid}). 지금 기동하면 KIS 호출이 겹쳐 개장 직후 손절 감시 시세가 EGW00201 로 밀립니다.`,
    }
  }
  return null
}

/**
 * 수동 START 용 차단 판정(BW 규칙 5). `checkStartBlocked` 본문은 파일만 보는 규약이라
 * 건드리지 않고, 여기서 **편성 락 사유 하나만** 면제한다 — 데몬과 함께 시작된 브리핑의
 * 편성 락은 guest(칸 공유) 자식이 쥔 것이라 데몬이 다시 떠도 KIS 한도가 깨지지 않는다(P5).
 * ⛔ 다른 사유(재배치·모드·주소·필수 키·live)는 면제하지 않는다.
 * ⛔ `tickAutoStart` 는 이 래퍼를 쓰지 않는다 — 자동 경로는 지연 사유 ⊇ 409 를 유지한다(규칙 6).
 */
function effectiveStartBlocked(dataRoot: string): { reason: string; detail: string } | null {
  const b = checkStartBlocked(dataRoot)
  if (
    b?.reason === AUTO_START_DEFER_REASON &&
    premarketBusy() === true &&
    premarketStartVerdict({ busy: premarketBusy(), sharesDaemon: premarketSharesDaemon() }) === 'ALLOW'
  ) {
    return null
  }
  return b
}

/**
 * 달력 오판일(후보 AW) — 오늘 자동 START 를 1회 **무장**한다(BG-3 규칙 38). 반환: 무장했는가.
 *
 * 그날은 08:55 슬롯이 휴장 판정으로 발화하지 않았고(`dueTrigger` 는 소급하지 않는다) 개장 확인은
 * 09:00 이후라, 무장이 없으면 데몬이 뜨지 않는다. 지연 키에 오늘 키를 넣어 `tickAutoStart` 의 **지연
 * 경로를 그대로** 태운다 — 게이트 `checkStartBlocked` · `premarketRunning()` 지연 · 09:20 상한 · BC 60초
 * 확인. ⛔ 여기서 `startDaemon` 을 부르지 마라(같은 문 원칙 · `G-AW1 ⓗ`).
 * 오늘 이미 발화·지연 중이면 아무것도 하지 않는다(idem — 같은 날 두 번 불려도 무장은 1회).
 */
export function armAutoStartToday(cal: Pick<CalendarApi, 'kstParts'>, now: Date): boolean {
  const { isoDate } = cal.kstParts(now)
  if (autoStartFired?.startsWith(isoDate) || autoStartDeferredKey?.startsWith(isoDate)) return false
  // 키는 날짜 접두만 계약이다(`isToday`·위 idem 이 `startsWith(isoDate)` 로 잰다 · `dueTrigger` 는 슬롯 키와
  // 같음만 본다). 슬롯 시각을 붙이면 그날 발화하지 않은 슬롯이 알림에 "(… 08:55)" 로 찍힌다.
  autoStartDeferredKey = `${isoDate} 달력 오판 확인 무장`
  return true
}

// ---------------------------------------------------------------------------
// 상태 조립 (§B-3, §B-4)
// ---------------------------------------------------------------------------

/** 자동 START 배지 상태 (후보 AP §2). 판정 소유자는 main 하나다 — 렌더러는 그리기만 한다. */
export type AutoStartPhase = 'NONE' | 'DEFERRED' | 'STARTED' | 'NOT_STARTED' | 'MISSED'

/**
 * 자동 START 상태 요약 — U-2(놓친 트리거 표시)의 근거. 렌더러가 배지를 낸다.
 *
 * **판정 순서가 규칙의 일부다** (스펙 AP §2 표 순서 1~7). 앞 술어가 참이면 뒤는 보지 않는다.
 * - 지연(2)이 기동(3)보다 앞: 지연 중에는 `startDaemon` 이 아직 불리지 않았다(방어적 순서).
 * - 기동(3)이 기동 못 함(4)보다 앞: 자동이 실패한 뒤 사용자가 수동으로 띄웠다면 그날의
 *   경고 목적은 달성됐다(`lastGuiStartedDate` 계약 승계).
 * - 놓침(6)은 트리거 분이 **완전히 지난 뒤**(엄격 `>`)다 — 트리거 분 안에서는 `dueTrigger` 가
 *   아직 발화할 수 있다(폴링 20초). `>=` 면 슬롯 분 00초~첫 폴링 사이에 거짓 배지가 뜬다.
 *
 * "오늘" 은 전부 **키의 날짜 접두**로 잰다. ⛔ `autoStartFired === null` 로 재지 마라 —
 * GUI 상주 중 어제 키가 남아 있으면 오늘 놓쳐도 배지가 안 뜬다(거짓 음성 · §1.1-3ⓐ).
 *
 * 순수 판정이다(모듈 변수를 읽기만 한다) — 게이트가 시각을 주입해 부른다.
 */
export function buildAutoStart(cal: CalendarApi, now: Date) {
  const { hh, mm, isoDate } = cal.kstParts(now)
  const isToday = (key: string | null) => key?.startsWith(isoDate) === true
  const base = {
    triggerTime: AUTO_START_TIMES[0],
    deferDeadline: hhmmOfMinutes(AUTO_START_DEFER_DEADLINE_MIN),
  }
  const result = (phase: AutoStartPhase, notStartedReason: string | null = null) => ({
    ...base,
    phase,
    notStartedReason,
  })

  if (!cal.isTradingDay(now)) return result('NONE')
  if (isToday(autoStartDeferredKey)) return result('DEFERRED')
  if (lastGuiStartedDate === isoDate) return result('STARTED')
  if (autoStartOutcome && isToday(autoStartOutcome.key)) return result('NOT_STARTED', autoStartOutcome.label)
  if (isToday(autoStartFired)) return result('STARTED') // busy — 이미 떠 있던 데몬이 있었다
  const [th, tm] = AUTO_START_TIMES[0].split(':').map(Number)
  if (hh * 60 + mm > th * 60 + tm) return result('MISSED')
  return result('NONE')
}

export type DaemonRunKind = 'gui' | 'external' | 'none'

/**
 * 데몬 실행 상태 3분기(§3 R1) — `buildStatus`·트레이 `종료`(후보 AR ⓑ) 공통 원천.
 *
 * GUI 가 띄운 `child` 가 살아 있으면 `gui`, 아니면 `state/daemon.pid` 가 가리키는 살아 있는
 * 외부 프로세스면 `external`, 둘 다 아니면 `none`. ⛔ 인라인 사본 금지 — 판정이 갈라지면
 * 화면 배지와 트레이 종료 확인 창이 서로 다른 상태를 보여준다.
 */
export function daemonRunState(dataRoot: string): { kind: DaemonRunKind; pid: number | null } {
  if (child && child.exitCode === null && child.pid) {
    return { kind: 'gui', pid: child.pid }
  }
  const filePid = livePidFromFile(dataRoot)
  return filePid !== null ? { kind: 'external', pid: filePid } : { kind: 'none', pid: null }
}

function buildStatus(roots: Roots, summarizePositions: SummarizeFn, cal: CalendarApi) {
  const statePathOf = (name: string) => resolve(roots.data, 'state', name)
  const heartbeat = readJsonFile(statePathOf('daemon-status.json'))

  // --- 실행 상태 3분기 ---
  const runState = daemonRunState(roots.data)
  const running = runState.kind !== 'none'
  const owner: 'gui' | 'external' | null = runState.kind === 'none' ? null : runState.kind
  const pid = runState.pid

  // 하트비트는 pid가 일치할 때만 신뢰한다. 불일치면 모드 불명이다 —
  // 죽은 데몬의 stale 하트비트를 현재 프로세스의 모드로 오인하면 안 된다.
  const hbTrusted = heartbeat && pid != null && heartbeat.pid === pid ? heartbeat : null
  const lastTickAt = hbTrusted?.lastTickAt ?? null
  const heartbeatStale =
    running && lastTickAt ? Date.now() - Date.parse(lastTickAt) > HEARTBEAT_STALE_MS : false

  // --- 어느 포지션 파일을 읽는가 ---
  let posDryRun = false
  if (child && child.exitCode === null && childDryRun != null) {
    posDryRun = childDryRun
  } else if (heartbeat?.lastTickAt && kstDate(new Date(heartbeat.lastTickAt)) === kstDate()) {
    posDryRun = !!heartbeat.dryRun
  }

  const posFile = statePathOf(posDryRun ? 'positions.dryrun.json' : 'positions.json')
  const posData = readJsonFile(posFile)
  // 파일 부재와 "0종목"을 구분한다. 부재를 [](0종목)로 눙치면 클라이언트가 스냅샷의
  // 실보유 포지션을 빈 배열로 덮어 화면에서 사라뜨린다(드라이런 첫 기동·최초 설치 등).
  const summary = posData ? summarizePositions(posData.positions ?? []) : null
  const pendingCount = (posData?.positions ?? []).filter((p: any) => p?.pendingOrder).length

  // 오늘 하트비트가 있어야 장후 명령을 안내한다(§C-4). 근거 없는 명령은 새 실수의 원천이다.
  const todayHeartbeat =
    heartbeat?.lastTickAt && kstDate(new Date(heartbeat.lastTickAt)) === kstDate()
      ? { dryRun: !!heartbeat.dryRun }
      : null

  return {
    running,
    owner,
    pid,
    // 하트비트를 신뢰할 수 없으면 모드 불명(null)이다. 추측해서 채우지 않는다.
    dryRun: hbTrusted ? !!hbTrusted.dryRun : null,
    mode: hbTrusted?.mode ?? null,
    startedAt: hbTrusted?.startedAt ?? null,
    lastTickAt,
    heartbeatStale,
    pendingCount,
    startBlocked: effectiveStartBlocked(roots.data),
    lastExit,
    // positions === null은 "포지션 파일이 없다"는 명시 신호다(스펙 §C-3).
    // 클라이언트는 이때 오버레이 병합을 건너뛰고 스냅샷을 그대로 유지한다.
    positions: summary ? summary.positions : null,
    totalUnrealizedPct: summary ? summary.totalUnrealizedPct : 0,
    positionsCount: summary ? summary.positionsCount : 0,
    positionsUpdatedAt: posData?.updatedAt ?? null,
    positionsSource: posDryRun ? 'dryrun' : 'real',
    todayHeartbeat,
    // 자동 START 상태(S1 · U-2). 렌더러가 "오늘 트리거를 놓쳤다" 배지를 이 필드로 판단한다.
    autoStart: buildAutoStart(cal, new Date()),
    serverTime: new Date().toISOString(),
    // 가동 중일 때로 한정하지 않는다 — **자식이 즉시 죽었을 때가 바로 원인을 봐야 할
    // 때다.** logFilePath는 이 앱이 spawn했을 때만 설정되므로, CLI로 띄운 데몬의
    // 로그는 자연히 빈 배열이고 UI가 "해당 터미널에서 확인"을 안내한다.
    logTail: readLogTail(logFilePath),
  }
}

// 후보 GX — `engine/daemonPid.mjs`(`startedAfter`·`runningDaemonPid`)의 사본이다. 이유와 금지 조항은 그쪽에 있다.
// ⛔ 한쪽만 고치지 마라 — G-GX5 가 상수와 답을 대조한다.
const START_MARGIN_MS = 60 * 1000
const START_QUERY_TIMEOUT_MS = 5 * 1000
const START_FALSE_TTL_MS = 10 * 60 * 1000
const START_NULL_TTL_MS = 60 * 1000
const HEARTBEAT_TRUST_MS = 5 * 60 * 1000

type SpawnSyncLike = (cmd: string, args: string[], opts: object) => { status: number | null; stdout?: unknown }

function queryStartMs(pid: number, run: SpawnSyncLike): number | null {
  if (process.platform !== 'win32' || !process.env.SystemRoot) return null
  const r = run(
    join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-Command', `([DateTimeOffset](Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CreationDate).ToUnixTimeMilliseconds()`],
    { encoding: 'utf8', timeout: START_QUERY_TIMEOUT_MS, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] },
  )
  const out = String(r.stdout ?? '').trim()
  return r.status === 0 && /^\d{13}$/.test(out) ? Number(out) : null
}

const startedAfterMemo = new Map<string, { value: boolean | null; at: number }>()

/** 그 번호의 프로세스가 `sinceMs` 보다 나중에 시작했는가. ⛔ `null`(모름)을 "데몬 아님" 으로 쓰지 마라. */
export function startedAfter(
  pid: number,
  sinceMs: number,
  { spawn: run = spawnSync as SpawnSyncLike, now = Date.now() }: { spawn?: SpawnSyncLike; now?: number } = {},
): boolean | null {
  if (!Number.isInteger(pid) || pid <= 0 || !Number.isFinite(sinceMs) || sinceMs < 1e12) return null
  const key = `${pid}:${sinceMs}`
  const hit = startedAfterMemo.get(key)
  if (hit && (hit.value === true || Math.abs(now - hit.at) < (hit.value === false ? START_FALSE_TTL_MS : START_NULL_TTL_MS))) return hit.value
  const startMs = queryStartMs(pid, run)
  const value = startMs === null || startMs > now + START_MARGIN_MS ? null : startMs > sinceMs + START_MARGIN_MS
  startedAfterMemo.set(key, { value, at: now })
  return value
}

function readDaemonPidFile(dataRoot: string): { pid: number; mtimeMs: number } {
  const file = resolve(dataRoot, 'state', 'daemon.pid')
  try {
    return { pid: Number(readFileSync(file, 'utf8').trim()), mtimeMs: statSync(file).mtimeMs }
  } catch {
    return { pid: 0, mtimeMs: 0 }
  }
}

function heartbeatFresh(dataRoot: string, pid: number): boolean {
  const hb = readJsonFile(resolve(dataRoot, 'state', 'daemon-status.json'))
  return hb?.pid === pid && Math.abs(Date.now() - Date.parse(hb.lastTickAt)) <= HEARTBEAT_TRUST_MS
}

/** `state/daemon.pid`가 가리키는 **살아 있는** 외부 데몬의 pid. 없거나 stale이면 null. `after` 는 시험 주입용. */
export function livePidFromFile(dataRoot: string, after: typeof startedAfter = startedAfter): number | null {
  let seen = readDaemonPidFile(dataRoot)
  for (let i = 0; i < 3; i++) {
    if (!pidAlive(seen.pid)) return null
    if (heartbeatFresh(dataRoot, seen.pid) || after(seen.pid, seen.mtimeMs) !== true) return seen.pid
    const again = readDaemonPidFile(dataRoot)
    if (again.pid === seen.pid && again.mtimeMs === seen.mtimeMs) return null
    seen = again
  }
  return pidAlive(seen.pid) ? seen.pid : null
}

/**
 * `state/rollover.pid`가 가리키는 **살아 있는** 재배치 프로세스의 pid. 없거나 stale이면 null.
 *
 * **`rolloverBusy` 훅이 못 보는 축을 덮는다** — 그 훅은 GUI main 의 in-process 플래그라
 * `node scripts/rollover-lines.mjs` 를 직접 친 경우를 보지 못한다(백로그 O-5 · `race:`).
 * 본체는 데몬 쪽 거부이고(어느 경로로 띄우든 막힌다) 여기는 사용자에게 사유를 보여주는
 * 자리다. stale 은 살아 있지 않은 것으로 본다 — 크래시가 남긴 파일이 아침 기동을 막으면 안 된다.
 */
export function liveRolloverPidFromFile(dataRoot: string): number | null {
  const file = resolve(dataRoot, 'state', 'rollover.pid')
  const raw = readFileSync_safe(file)
  const filePid = raw ? Number(raw.trim()) : NaN
  if (!pidAlive(filePid)) return null
  // 엔진(`runningRolloverPid`)과 같은 나이 상한 — Windows 타임아웃 kill 은 exit 훅을 안 돌려
  // 파일이 남고, pid 가 재사용되면 GUI 만 영구히 막는다(후보 CM 규칙 4).
  try {
    if (Date.now() - statSync(file).mtimeMs > ROLLOVER_LOCK_MAX_AGE_MS) return null
  } catch {
    return null
  }
  return filePid
}

/**
 * `state/build-plan.pid`가 가리키는 **살아 있는** 계획 편성 프로세스의 pid (스펙 ③ §7.6).
 *
 * **`engine/daemonPid.mjs`의 사본이다** — GUI main 은 그 ESM 모듈을 값으로 import 하지
 * 않는다(TS 번들 · `liveRolloverPidFromFile`과 같은 이유). 대신 규칙을 **똑같이** 갖는다:
 * pid 생존 + 나이 상한. `test-gate` G-M33 이 두 파일의 상한 리터럴을 대조한다.
 *
 * ⚠️ **나이 상한이 안전장치의 일부다.** 재배치 락과 달리 편성 락은 stale 이 남으면 START 를
 * 오래 지연시킬 수 있다 — 크래시가 남긴 파일 하나가 아침 기동을 막으면 안 된다.
 */
export function liveBuildPlanPidFromFile(dataRoot: string): number | null {
  const file = resolve(dataRoot, 'state', 'build-plan.pid')
  const raw = readFileSync_safe(file)
  const filePid = raw ? Number(raw.trim()) : NaN
  if (!pidAlive(filePid)) return null
  try {
    if (Date.now() - statSync(file).mtimeMs > BUILD_PLAN_LOCK_MAX_AGE_MS) return null
  } catch {
    return null
  }
  return filePid
}

/**
 * **모드 무관** 데몬 가동 여부. 장전 브리핑 트리거(`premarket.ts`)가 이 판정으로 차단한다.
 *
 * 데몬은 틱마다 `plan-YYYY-MM-DD.json`·`regime.json`을 다시 읽는다 — 가동 중에 이 파일들이
 * 갈아치워지면 진입 판정과 손절폭이 장중에 바뀐다(§3.2 `race:`). 드라이런이든 실거래든
 * 같은 위험이라 모드를 가리지 않는다.
 */
export function daemonRunning(dataRoot: string): boolean {
  if (child && child.exitCode === null) return true
  return livePidFromFile(dataRoot) !== null
}

/**
 * 오늘 데몬의 계좌 모드(L0 C4-4) — 순수 함수. 모르면 `null`(⛔ 추측·`?? 'paper'` 금지 — `Y-5`).
 *
 * - 데몬이 살아 있으면(`alivePid`) 하트비트는 **pid 가 일치할 때만** 신뢰한다(ARCHITECTURE §4.5 · `buildStatus` 와
 *   같은 규칙) — 불일치는 죽은 데몬의 stale 하트비트라 모드 불명이다.
 * - 살아 있지 않으면 **오늘(KST)** 하트비트만 본다(장후 정산·재배치가 그날 데몬의 계좌를 따라가야 한다).
 *   어제 하트비트는 무관하다 — 전환일 다음 날 아침이 이 경로다.
 */
export function todayDaemonMode(
  heartbeat: any,
  alivePid: number | null,
  today: string,
  kstDateOf: (iso: string) => string,
): TradingMode | null {
  if (!heartbeat || (heartbeat.mode !== 'paper' && heartbeat.mode !== 'live')) return null
  if (alivePid !== null) return heartbeat.pid === alivePid ? heartbeat.mode : null
  const at = heartbeat.lastTickAt ?? heartbeat.startedAt
  return typeof at === 'string' && kstDateOf(at) === today ? heartbeat.mode : null
}

/**
 * GUI 의 KIS 자식(장전·장후·재배치·동기화·달력 확인·분봉 수집) spawn env — **데몬 START 를 뺀 전부**가 여기를 지난다.
 * 모드·주소는 `childTradingEnv`(C3) 파생 정합 쌍이고, 거기에 **당일 모드 일관성**(C4-4)을 얹는다: 오늘 데몬이 본 모드와
 * `.env` 모드가 다르면 거부한다 — 장중 `.env` 손편집이 장후 정산·재배치를 다른 계좌로 보내는 것을 막는다.
 * 실패는 각 호출부가 **기존 실패 경로**로 돌린다(새 알림 경로 0).
 */
export function kisChildEnv(dataRoot: string): ChildTradingEnv {
  const m = childTradingEnv(dataRoot)
  if (!m.ok) return m
  const run = daemonRunState(dataRoot)
  const hb = readJsonFile(resolve(dataRoot, 'state', 'daemon-status.json'))
  const dMode = todayDaemonMode(hb, run.pid, kstDate(), (iso) => kstDate(new Date(iso)))
  if (dMode !== null && dMode !== m.mode) {
    return {
      ok: false,
      reason: '오늘 데몬 모드와 .env 모드 불일치',
      detail: `오늘 데몬은 ${dMode} 로 돌았는데 .env 는 ${m.mode} 입니다 — 다른 계좌로 정산·재배치하지 않도록 실행하지 않습니다. .env 를 되돌리거나 다음 거래일에 실행하십시오.`,
    }
  }
  return m
}

// ---------------------------------------------------------------------------
// 기동 / 정지
// ---------------------------------------------------------------------------
function startDaemon(roots: Roots, dryRun: boolean) {
  const blocked = effectiveStartBlocked(roots.data)
  if (blocked) return { error: `${blocked.reason} — ${blocked.detail}`, code: 409 }

  // BW 규칙 4 — 데몬과 함께 시작된 브리핑(상한 ×GUEST_SLOT_EVERY)이면 기동해도 상한이 깨지지
  // 않는다. 막는 대상은 국면·계획이 아니라(BG-2 규칙 31 · 원자적 쓰기) spawn 때 정한 소요 상한이다.
  if (premarketStartVerdict({ busy: premarketBusy(), sharesDaemon: premarketSharesDaemon() }) === 'BLOCK') {
    return {
      error:
        '장전 브리핑이 데몬 없이 시작돼 소요 상한이 단독 속도 기준입니다 — 지금 기동하면 브리핑이 느려져 상한에 잘리고 오늘 계획이 만들어지지 않습니다. 브리핑이 끝나면 기동하십시오.',
      code: 409,
    }
  }

  // CLI 재배치는 위 `checkStartBlocked` 가 이미 막았다(배너에도 뜬다). 여기는 GUI 가
  // 스스로 띄운 재배치 — 파일 락보다 이 훅이 먼저 참이 된다.
  if (rolloverBusy()) {
    return {
      error:
        '익일 라인 재배치가 실행 중입니다 — 지금 기동하면 데몬이 포지션 파일을 덮어써 손절선 상향이 유실됩니다. 완료 후 기동하십시오.',
      code: 409,
    }
  }

  // 장후 정산 패스(`settle-day` 구간)가 도는 중이면 기동하지 않는다 (후보 Y-5 §4.6 · `ratelimit:`).
  if (postmarketBusy()) {
    return {
      error:
        '장후 정산이 실행 중입니다 — 지금 기동하면 KIS 호출이 겹쳐 캔들 수집이 EGW00201 로 밀립니다. 완료 후 기동하십시오.',
      code: 409,
    }
  }

  if (starting) return { error: '기동 요청이 이미 진행 중입니다.', code: 409 }
  if (child && child.exitCode === null) {
    return { error: '데몬이 이미 가동 중입니다.', code: 409 }
  }
  const filePid = livePidFromFile(roots.data)
  if (filePid !== null) {
    return { error: `외부에서 기동된 데몬이 가동 중입니다 (pid ${filePid}).`, code: 409 }
  }

  // 위 `effectiveStartBlocked` 가 같은 판정으로 이미 막았다 — 여기는 spawn env 를 얻는 자리다(실패면 spawn 0).
  const tradingEnv = childTradingEnv(roots.data)
  if (!tradingEnv.ok) return { error: `${tradingEnv.reason} — ${tradingEnv.detail}`, code: 409 }

  starting = true
  try {
    // 로그는 파일 fd로 받는다. 파이프를 쓰면 앱이 죽는 순간 자식의 stdout이
    // EPIPE로 터져 **손절 감시 데몬이 뷰어와 함께 죽는다**(§A-6).
    // 이 모듈의 쓰기는 logs/ 뿐이다(+ `noteNotify`). state/에는 한 바이트도 쓰지 않는다(§A-5).
    mkdirSync(logDir(roots.data), { recursive: true })
    const path = dailyLogPath(roots.data, 'daemon')
    logFd = openSync(path, 'a')
    logFilePath = path

    const args = [
      `--env-file=${resolve(roots.data, '.env')}`,
      resolve(roots.repo, 'engine', 'daemon.mjs'),
      ...(dryRun ? ['--dry-run'] : []),
    ]

    // spawn이라 자식의 process.argv[1]이 데몬 경로와 일치한다 → daemon.mjs:979의
    // 기동 가드를 **만족시킨다**(우회가 아니다). import는 금지다 — 그 가드는 import만으로
    // 주문 루프가 떠서 실주문 사고가 났던 이력의 결과다.
    //
    // process.execPath는 Electron 실행 파일이다. ELECTRON_RUN_AS_NODE=1이 있어야
    // 순수 Node로 동작한다(없으면 자식이 두 번째 Electron 앱으로 뜬다).
    const c = spawn(process.execPath, args, {
      cwd: roots.repo,
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
        // 모드·주소 = `.env` 파생 정합 쌍(L0 C3). `--env-file` 과 셸 중 어느 쪽이 이기든 자식이 보는 값이 같다
        // (둘 다 `.env` 출처 · 셸 충돌은 위 `checkStartBlocked` 가 이미 거부했다). paper `.env` 면 옛 고정값과 같다.
        ...tradingEnv.env,
        // 데몬의 state/·logs/·cache/가 여기로 간다(§3.5). GUI가 보는 경로와 **반드시**
        // 같아야 한다 — 어긋나면 화면은 빈 포지션을, 데몬은 다른 폴더의 손절선을 본다.
        STOCK_ROOT: roots.data,
      },
      stdio: ['ignore', logFd, logFd],
      detached: true, // 뷰어를 닫아도 데몬은 돈다 — 멈춤은 안전이 아니라 손절 상실이다
      windowsHide: true,
    })

    child = c
    childDryRun = dryRun
    lastExit = null
    lastGuiStartedDate = kstDate()

    c.on('exit', (code, signal) => {
      lastExit = { code, signal, at: new Date().toISOString() }
      if (logFd !== null) {
        try {
          closeSync(logFd)
        } catch {
          /* noop */
        }
        logFd = null
      }
      if (child === c) {
        child = null
        childDryRun = null
      }
    })
    c.on('error', (e) => {
      // spawn 자체가 실패하면 'exit'가 안 올 수 있다(ENOENT 등). fd·child를 여기서
      // 정리하지 않으면 fd가 누수되고 이후 buildStatus에서 exitCode===null로 남아
      // "가동 중"으로 오판한다. 'exit'가 뒤따라도 exit 핸들러의 null 가드가 이중정리를 막는다.
      lastExit = { code: null, signal: null, at: new Date().toISOString() }
      if (logFd !== null) {
        try {
          closeSync(logFd)
        } catch {
          /* noop */
        }
        logFd = null
      }
      if (child === c) {
        child = null
        childDryRun = null
      }
      console.error(`[gui] 데몬 기동 실패: ${e.message}`)
    })

    c.unref()
    return { pid: c.pid, dryRun }
  } catch (e) {
    // openSync 이후 spawn이 **동기 throw**하면 'error' 이벤트가 오지 않는다. 여기서 닫지
    // 않으면 fd가 누수되고 다음 기동이 logFd를 덮어써 회수 경로 자체가 사라진다.
    if (logFd !== null) {
      try {
        closeSync(logFd)
      } catch {
        /* noop */
      }
      logFd = null
    }
    return {
      error: e instanceof Error ? e.message : '데몬 기동 중 알 수 없는 오류',
      code: 409,
    }
  } finally {
    starting = false
  }
}

/**
 * 정상 종료를 기다리는 상한. 데몬은 명령 큐를 10초 주기로 폴링하고, 집어간 뒤 현재 tick 을
 * 마치고 내려간다(`SHUTDOWN_DEADLINE_SEC = 60`이 데몬 쪽 fail-safe). 실측 왕복은 4초였다.
 */
const GRACEFUL_STOP_TIMEOUT_MS = 30_000

/**
 * 명령 큐(`daemon_commands`)에 STOP 을 넣는다 — **웹 원격 STOP 과 같은 경로**(단계 3).
 *
 * @returns 넣었으면 true. 미러 미설정·네트워크 오류면 false (호출부가 시그널로 폴백한다).
 */
async function requestStopViaQueue(roots: Roots): Promise<boolean> {
  try {
    const text = readEnvText(roots.data)
    if (!text) return false
    const url = valueOf(text, 'SUPABASE_URL')?.replace(/\/+$/, '')
    const key = valueOf(text, 'SUPABASE_SERVICE_ROLE_KEY')
    if (!url || !key) return false
    const res = await fetch(`${url}/rest/v1/daemon_commands`, {
      method: 'POST',
      headers: {
        apikey: key,
        authorization: `Bearer ${key}`,
        'content-type': 'application/json',
        prefer: 'return=minimal,resolution=ignore-duplicates',
      },
      body: JSON.stringify([
        { command: 'STOP', idempotency_key: `gui-${Date.now()}`, requested_from: 'gui' },
      ]),
      signal: AbortSignal.timeout(8000),
    })
    return res.ok
  } catch {
    // 미러가 꺼져 있거나 클라우드가 안 되는 상황이다. 정지 자체를 막지 않는다.
    return false
  }
}

function waitForExit(c: ChildProcess, ms: number): Promise<boolean> {
  if (c.exitCode !== null) return Promise.resolve(true)
  return new Promise((resolve) => {
    const onExit = () => {
      clearTimeout(timer)
      resolve(true)
    }
    const timer = setTimeout(() => {
      c.off('exit', onExit)
      resolve(false)
    }, ms)
    c.once('exit', onExit)
  })
}

/**
 * 데몬 정지.
 *
 * **먼저 명령 큐로 정상 종료를 요청하고, 안 되면 시그널로 자른다.**
 *
 * 시그널 단독이던 예전 방식은 두 가지를 깨뜨렸다:
 *   1) **오경보** — Windows 에는 실제 시그널이 없어 데몬의 SIGTERM 핸들러조차 돌지 않는다.
 *      `running=true` 인 채 하트비트가 멈추므로 클라우드 감시자(단계 5)가 5분 뒤 "데몬 응답
 *      없음" 알림을 보낸다. STOP 은 정규 종료 수단이라 오경보가 상시화되고, 오경보 하나면
 *      경보 채널 전체가 무시된다.
 *   2) **in-flight 매도 절단** — tick 한가운데서 프로세스가 사라진다. 명령 큐 경로는 데몬이
 *      tick 을 마치고 내려가는 것을 보장한다(단계 3 §③-4).
 *
 * 미러를 안 쓰는 설치에서는 큐가 없어 곧바로 시그널로 간다 — 그런 설치에는 감시자도 없으므로
 * 오경보도 없다. 두 기능이 같은 전제(Supabase) 위에 있어 정합한다.
 */
async function stopDaemon(roots: Roots) {
  // **자기 자식만 정지한다.** 외부 기동 데몬은 건드리지 않는다 — pid가 재활용되면
  // 무관한 프로세스를 죽일 수 있다.
  if (!child || child.exitCode !== null) {
    return { error: 'GUI에서 기동한 데몬이 없습니다.', code: 409 }
  }
  const c = child
  stopRequestedChild = c

  if (await requestStopViaQueue(roots)) {
    if (await waitForExit(c, GRACEFUL_STOP_TIMEOUT_MS)) {
      return { stopped: true, graceful: true }
    }
    // 큐에 넣었는데 안 내려왔다 — 데몬이 멈춰 있거나 폴러가 죽었다. 자르는 편이 낫다.
  }
  c.kill('SIGTERM')
  return { stopped: true, graceful: false }
}

// ---------------------------------------------------------------------------
// 트레이 `종료` (후보 AR ⓑ)
// ---------------------------------------------------------------------------

/**
 * 트레이 `종료` 확인 문구(§0-1 사용자 확정 · §4 R2). 순수 함수 — 상태(`kind`)만 보고
 * 시각·보유·국면으로는 분기하지 않는다.
 *
 * 반환 타입은 Electron 의 `MessageBoxOptions` 를 그대로 쓴다 — `dialog.showMessageBox` 에
 * 바로 넘기는 값이라 사본 인터페이스를 따로 두면 두 타입이 갈라질 수 있다. 세 상태가
 * 공유하는 `type`·`title`·`defaultId`·`cancelId` 는 `base` 하나로 모은다.
 */
export function quitConfirmSpec(s: { kind: DaemonRunKind; pid: number | null }): MessageBoxOptions {
  const base = { type: 'warning' as const, title: 'Stock Daemon GUI 종료', defaultId: 0, cancelId: 0 }
  if (s.kind === 'gui') {
    return {
      ...base,
      message: '데몬도 함께 종료되어 손절 감시가 멈춥니다.',
      detail: `데몬(pid ${s.pid})을 정지한 뒤 GUI 를 끕니다. GUI 가 꺼져 있는 동안에는 장전 브리핑과 데몬 자동 START 도 돌지 않습니다.`,
      buttons: ['취소', '종료'],
    }
  }
  if (s.kind === 'external') {
    return {
      ...base,
      message: `이 GUI 가 띄우지 않은 데몬(pid ${s.pid})은 종료하지 않습니다 — GUI 만 종료합니다.`,
      detail: '그 데몬은 계속 돌며 손절 감시도 계속됩니다.',
      buttons: ['취소', 'GUI 만 종료'],
    }
  }
  return {
    ...base,
    message: '데몬은 가동 중이 아닙니다 — GUI 만 종료합니다.',
    detail: 'GUI 가 꺼져 있는 동안에는 장전 브리핑과 데몬 자동 START 가 돌지 않아 손절 감시가 시작되지 않습니다.',
    buttons: ['취소', '종료'],
  }
}

/**
 * 트레이 `종료` 확인 뒤 데몬을 내린다(§4 R4). `stopDaemon` 의 `stopped:true` 는 신호를
 * 보냈다는 뜻일 뿐 종료 확인이 아니다(`SIGTERM` 뒤 확인 없이 반환 · §1 사실 5) — 반드시
 * `daemonRunState` 를 다시 읽어 실제로 내려갔는지 본다. 외부 pid 는 건드리지 않는다
 * (`stopDaemon` 이 이미 자기 `child` 만 정지한다).
 */
export async function stopDaemonForQuit(roots: Roots): Promise<{ ok: true } | { ok: false; reason: string }> {
  try {
    const c = child
    if (c && c.exitCode === null) {
      await stopDaemon(roots)
      if (!(await waitForExit(c, 5_000))) {
        return { ok: false, reason: `정지 신호 후 5초 안에 데몬(pid ${c.pid})이 끝나지 않았습니다.` }
      }
    }
    const after = daemonRunState(roots.data)
    return after.kind === 'none'
      ? { ok: true }
      : { ok: false, reason: `정지 후에도 데몬이 가동 중입니다(pid ${after.pid}).` }
  } catch (e) {
    return { ok: false, reason: `데몬 정지 중 오류: ${e instanceof Error ? e.message : String(e)}` }
  }
}

// ---------------------------------------------------------------------------
// IPC 등록
// ---------------------------------------------------------------------------

/**
 * `engine/summary.mjs`를 repoRoot 기준으로 불러온다.
 *
 * 포지션 요약은 화면과 장후 스냅샷의 **공유 함수**다. 여기서 자체 매핑을 만들면 둘이 갈라진다.
 * main은 CJS·summary.mjs는 ESM이라 동적 import를 쓰고, Windows 절대경로는 file:// URL로
 * 바꿔야 한다. __dirname이 아니라 repoRoot 기준인 이유: 패키징되면 앱 코드는 asar 안이고
 * 엔진은 리포에 있다 — 상태 파일과 같은 기준을 쓴다.
 */
async function loadSummarize(repoRoot: string): Promise<SummarizeFn> {
  const url = pathToFileURL(resolve(repoRoot, 'engine', 'summary.mjs')).href
  const mod = (await import(url)) as { summarizePositions?: unknown }
  if (typeof mod.summarizePositions !== 'function') {
    throw new Error(`engine/summary.mjs에서 summarizePositions를 찾을 수 없습니다: ${url}`)
  }
  return mod.summarizePositions as SummarizeFn
}

// ---------------------------------------------------------------------------
// 자동 START (WORK-2026-08-18 auto-start S1)
// ---------------------------------------------------------------------------

/**
 * `scripts/telegram-test.mjs` 가 **미설정**(자격증명 없음)을 알리는 stdout 마커.
 *
 * 🚨 **exit code 하나로 성공·실패·미설정 세 상태를 가를 수 없다.** CLI 는 미설정을 `exit 0` 으로
 *    끝낸다 — 그것이 옳다(*"미설정은 실패가 아니다"* · 알림 설정 하나가 그날 손절 감시를 0으로
 *    만들면 안 된다). 그래서 **세 번째 상태는 별도 축으로 온다**: stdout 마커의 유무다.
 *      · `code !== 0`        → 발송 실패
 *      · `code === 0` + 마커 → **미설정**(발송 안 함 — 조용히 지나가면 안 된다)
 *      · `code === 0`        → 발송 성공
 *    ⛔ `r.code !== 0` 만 보는 코드로 되돌리지 마라 — 미설정 설치에서 **로그가 한 줄도 안 남고**,
 *       아래 불변식(*"다만 로그는 남긴다"*)이 무너진다. 영향은 이 함수의 호출 7곳 전부이며 그중
 *       둘(`premarket.ts` 의 `blocked` · `postmarket.ts` 의 장후 미실행)은 *"조용한 누락이 최대
 *       위험"* 이라고 못박힌 채널이다.
 *
 * ⚠️ **이 리터럴은 `scripts/telegram-test.mjs` 에도 같은 값으로 있다** — 계층 경계 때문에 2벌이다
 *    (GUI main 은 리포의 ESM 스크립트를 import 하지 않는다). 갈리면 **미설정이 성공으로 읽힌다**.
 *    게이트가 두 벌의 동일성을 잰다. ⛔ 한쪽만 고치지 마라.
 */
const TELEGRAM_SKIPPED_MARKER = '##TELEGRAM:SKIPPED##'

/**
 * 텔레그램 알림 발송. `scripts/telegram-test.mjs` 를 spawn 해서 엔진의 발송 스택을 그대로 쓴다 —
 * GUI main 은 `--env-file` 없이 뜨므로 `TELEGRAM_*` 값이 자기 process.env 에 없고,
 * `engine/notify/telegram.mjs` 는 `logsPath()`(STOCK_ROOT 필요) 로 로그를 남긴다.
 * spawn 이 두 문제를 함께 접는다.
 *
 * **best-effort 다.** 발송 실패가 자동 START 자체를 막지 않는다(알림 실패가 매매를
 * 막지 않는다는 원칙과 같은 방향). 다만 로그는 남긴다 — 조용한 실패가 이 스펙의
 * 최대 위험이다(스펙 §0 불변식 4). **미설정도 여기서는 "조용한" 쪽이다** — 위 마커 참조.
 *
 * 테스트에서 mock 하기 위해 export 한다(스펙 §⑤).
 */
export async function sendAutoStartNotification(roots: Roots, message: string): Promise<void> {
  if (notifyTelegramScript) {
    // 테스트가 주입한 mock 이 있으면 그것을 쓴다.
    await notifyTelegramScript(message)
    return
  }
  try {
    const r = await runChild(
      process.execPath,
      [
        `--env-file=${resolve(roots.data, '.env')}`,
        resolve(roots.repo, 'scripts', 'telegram-test.mjs'),
        message,
      ],
      roots.repo,
      15_000,
      // childProc 의 run 은 엔진 스택이 요구하는 STOCK_ROOT·ELECTRON_RUN_AS_NODE 을 필요로 한다.
      { ELECTRON_RUN_AS_NODE: '1', STOCK_ROOT: roots.data },
    )
    if (r.code === 0 && r.stdout.includes(TELEGRAM_SKIPPED_MARKER)) {
      // 알림이 통째로 사라진 사건이다. 매매는 그대로 돌지만 **사용자는 아무것도 못 받는다** —
      // 무엇을 못 받았는지 첫 줄로 남긴다. `scrub` 은 계좌번호·KIS 키가 실리는 경로를 막는다.
      noteNotify(
        roots,
        `[gui] 텔레그램 미설정 — 알림을 보내지 않았습니다(매매는 정상): ${scrub(message).split('\n')[0].slice(0, 200)}`,
      )
      return
    }
    if (r.code !== 0) {
      // 미설정 분기와 **같은 방어를 건다** — stderr 는 자식이 쓴 것이라 무엇이 실릴지 이쪽이
      // 정할 수 없다(비대칭으로 두면 한쪽만 안전하다).
      noteNotify(roots, `[gui] 텔레그램 발송 실패 (exit ${r.code}): ${scrub(r.stderr).slice(0, 300)}`)
    }
  } catch (e) {
    noteNotify(roots, `[gui] 텔레그램 발송 예외: ${scrub(e instanceof Error ? e.message : String(e))}`)
  }
}

/**
 * 알림이 사라진 사실을 콘솔과 `logs/gui-notify-<날짜>.log` 양쪽에 남긴다(후보 AL). 패키징 빌드에서는
 * 콘솔이 어디에도 남지 않아, 이것이 없으면 불변식 *"다만 로그는 남긴다"* 의 도달점이 배지 하나뿐이다.
 * 줄바꿈은 접는다 — stderr 꼬리가 여러 줄이면 다음 줄이 다른 기록처럼 읽힌다.
 */
function noteNotify(roots: Roots, line: string): void {
  console.error(line)
  appendLogLine(roots.data, 'gui-notify', line.replace(/\r?\n/g, ' ⏎ '))
}

/** 테스트가 알림 발송을 가로챈다. 프로덕션 경로는 null 로 남긴다. */
export function _setTelegramNotifierForTest(fn: ((message: string) => Promise<void>) | null): void {
  notifyTelegramScript = fn
}

/**
 * 테스트가 자동 START 발화 기록을 초기화한다.
 *
 * **프로덕션에서는 절대 부르지 마라** — dueTrigger 의 idem 계약(같은 슬롯 1회)이 깨지고,
 * 20 초 뒤 폴링이 같은 슬롯을 다시 쏴서 자동 START 가 반복된다. `require` 모듈 캐시 리셋
 * 대신 이 함수를 쓰는 이유는 캐시 리셋 시 electron import 로 인해 mock 이 사라지기 때문이다.
 */
export function _resetAutoStartFiredForTest(): void {
  autoStartFired = null
  autoStartDeferredKey = null
  autoStartOutcome = null
  lastGuiStartedDate = null
}

/** 테스트가 수동 START·상태 조회 실경로를 부른다(BW G-BW2·3). 프로덕션은 IPC 경로만 쓴다. */
export const _startDaemonForTest = startDaemon

/**
 * 테스트의 spawn 방지 안전벨트 — `startDaemon` 의 "기동 요청이 이미 진행 중" 409 를 켠다.
 * 이 409 는 `tickAutoStart` 의 지연 사유가 아니라 판정을 가리지 않는다(후보 CM 이후 재배치·
 * 정산 훅은 지연 사유라 안전벨트로 못 쓴다). 프로덕션은 부르지 않는다.
 */
export function _setStartingForTest(v: boolean): void {
  starting = v
}
export const _buildStatusForTest = buildStatus

/** 테스트가 기동 확인 창(BC R1)을 줄인다. 프로덕션은 부르지 않는다. */
export function _setBootConfirmMsForTest(ms: number): void {
  autoStartBootConfirmMs = ms
}

// ---------------------------------------------------------------------------
// 데몬 무응답 감시 (2026-08-25)
// ---------------------------------------------------------------------------

/**
 * 이번 무응답 구간의 경보를 이미 보냈는가.
 *
 * ★ **래치가 곧 중복 방지다.** 폴링이 20초마다 도는데 래치가 없으면 무응답이 이어지는 동안
 *   알림이 20초마다 나간다. 감시자 v7 의 `stale_alerted_at` 과 같은 상태 기계다 —
 *   **데몬이 살아나거나 멈추면 해제**되어 다음 구간에서 다시 울린다.
 */
let hangAlerted = false

/** 테스트가 래치를 초기화한다. */
export function _resetHangAlertedForTest(): void {
  hangAlerted = false
}

/**
 * 데몬 무응답 1회 판정 + 알림. `setInterval(20s)` 이 자동 START 와 함께 호출한다.
 *
 * **왜 GUI 인가 —** 데몬이 hang 이면 스스로 알릴 수 없다. 클라우드 감시자(v7)는 임계가
 * 5분이고 Supabase 설정이 있어야만 동작하는 선택 기능이다. GUI 는 로컬 `.env` 의 봇 토큰으로
 * 3분에 알리므로 그 전제가 없다.
 * 대신 **GUI 가 떠 있어야만** 동작한다(PC 전원·절전·GUI 종료는 못 잡는다) — 클라우드
 * 감시자를 대체하지 않고 보완한다.
 *
 * **알리기만 한다.** 자동 정지는 하지 않는다(2026-08-25 사용자 결정) — 원격 STOP 의 60초
 * fail-safe 와 GUI 의 STOP 버튼이 이미 정지 경로를 갖고 있고, 자동 개입은 in-flight
 * 매도를 반쪽에서 자를 위험을 다시 불러온다. 알면 사용자가 누른다.
 *
 * 경보하지 **않는** 세 경우:
 *   1) 데몬이 안 돌고 있다 — 멈춘 것은 무응답이 아니다
 *   2) **드라이런** — 주문을 내지 않으므로 멈춰도 손절할 포지션이 없다(감시자 v7 과 같은
 *      규약). 개발 중 드라이런을 껐다 켤 때마다 알림이 오면 안 된다
 *   3) 이미 이번 구간에 알렸다(래치)
 */
export async function tickHangWatch(
  roots: Roots,
  summarizePositions: SummarizeFn,
  cal: CalendarApi,
): Promise<'ok' | 'skipped' | 'alerted' | 'suppressed'> {
  let st: ReturnType<typeof buildStatus>
  try {
    st = buildStatus(roots, summarizePositions, cal)
  } catch (e) {
    // 상태를 못 읽는 것과 데몬이 죽은 것은 다르다. 근거 없이 알림을 내지 않는다.
    console.error('[gui] 무응답 감시 상태 조회 실패:', e instanceof Error ? e.message : e)
    return 'skipped'
  }

  // 데몬이 멈췄거나(정상 종료 포함) 드라이런이면 래치를 풀고 끝낸다 — 다음 무응답
  // 구간에서 다시 울려야 한다.
  if (!st.running || st.dryRun === true) {
    hangAlerted = false
    return 'ok'
  }

  const lastTickAt = st.lastTickAt ? Date.parse(st.lastTickAt) : NaN
  if (!Number.isFinite(lastTickAt)) return 'skipped'

  const ageMs = Date.now() - lastTickAt
  if (ageMs <= HEARTBEAT_ALERT_MS) {
    // 살아났다 — 래치 해제.
    hangAlerted = false
    return 'ok'
  }

  if (hangAlerted) return 'suppressed'
  hangAlerted = true

  const minutes = Math.floor(ageMs / 60_000)
  console.log(`[gui] 데몬 무응답 ${minutes}분 — 텔레그램 발송 (pid ${st.pid ?? '?'} · 마지막 tick ${st.lastTickAt})`)
  // 후보 BK — 꼬리 시각은 KST(UTC ISO 원값 금지) · pid 는 위 로그로만 · 드라이런은 위에서 이미 빠졌다.
  const last = cal.kstParts(new Date(lastTickAt))
  const lastHm = `${String(last.hh).padStart(2, '0')}:${String(last.mm).padStart(2, '0')}`
  const modeLabel = st.mode === 'live' ? '⚠️ 실투자' : st.mode === 'paper' ? '모의투자' : '모드 불명'
  await sendAutoStartNotification(
    roots,
    `🚨 데몬이 ${minutes}분째 응답하지 않습니다\n` +
      `손절·익절 감시가 멈춰 있을 수 있습니다.\n` +
      `→ GUI 또는 웹에서 상태를 확인하고, 필요하면 STOP 후 다시 START 하세요\n\n` +
      `마지막 신호 ${last.isoDate.slice(5)} ${lastHm} · ${modeLabel}`,
  )
  return 'alerted'
}

/**
 * 자동 START 트리거 1회 판정 + 실행. `setInterval(20s)` 이 호출한다.
 *
 * 순서:
 *   1) `dueTrigger` 로 발화 여부 판정 (휴장일·중복·소급 없음)
 *   2) 이미 데몬이 가동 중이면 조용히 스킵(알림도 안 낸다 — 사용자가 수동으로 켠 상태)
 *   3) `checkStartBlocked` + 진행 중 작업 훅 — 우회로 없음. 편성·재배치·정산·브리핑 중이면 **지연**,
 *      그 외 차단 사유는 텔레그램으로 알린다
 *   4) `startDaemon(roots, dryRun=false)` — U-1 결정: 항상 실거래
 *   5) 성공/실패 알림 (모드·드라이런 여부·계획 유무·`live` 여부 문구 구분)
 *
 * **발화 기록을 성공/실패와 무관하게 남긴다** — 실패도 오늘의 시도로 친다. 안 그러면
 * 다음 폴링(20초 뒤)이 같은 슬롯을 다시 쏘고 spawn 실패면 알림이 3회 이상 반복된다.
 * 실패 복구는 사용자의 수동 START 다(§⑦ idem:).
 */
export async function tickAutoStart(
  roots: Roots,
  cal: CalendarApi,
): Promise<'skipped' | 'blocked' | 'busy' | 'deferred' | 'started' | 'failed'> {
  // 지연 중이면 `dueTrigger` 를 우회해 재시도 분기로 들어간다 (스펙 ③ §7.6).
  // 우회가 **필수**다 — `dueTrigger` 는 분 단위 정확 일치라 08:51 폴링에서는 발화하지 않는다.
  // ⛔ 단 **오늘 키만** 우회한다 (후보 AX) — 지연 중 절전으로 상한 tick 을 건너뛰면 어제 키가 남고, 깨어난
  //   첫 tick 이 그 키로 기동 경로에 들어가 휴장일·다음 날 이른 아침에 **소급 기동**한다(`dueTrigger` 의 소급
  //   금지 계약 위반 · `G-AX1`). 폐기는 조용하다 — 그날 미기동은 감시자 v8 이 이미 알린다.
  const now = new Date()
  const today = cal.kstParts(now).isoDate
  if (autoStartDeferredKey && !autoStartDeferredKey.startsWith(today)) {
    console.log(`[gui] 데몬 자동 START 지연 키 ${autoStartDeferredKey} 폐기 — 날짜가 지났다(소급 기동 없음)`)
    autoStartDeferredKey = null
  }
  const key = autoStartDeferredKey ?? dueTrigger(cal, now, autoStartFired, AUTO_START_TIMES)
  if (!key) return 'skipped'

  // 발화 기록은 **먼저** 남긴다 (브리핑과 같은 패턴 · idem). 지연으로 끝나는 경우에만
  // 아래에서 되돌린다 — 그 사유는 사람 개입이 아니라 "몇 초 뒤면 풀린다" 이기 때문이다.
  autoStartFired = key

  // 이미 가동 중이면 사용자가 수동으로 켠 상태다. 알림을 내지 않는다 — 그러면
  // 08:35 에 START 를 누른 사용자에게 15분 뒤 "자동 기동 스킵" 이 오는 게 이상하다.
  // **지연 상태도 여기서 조용히 해제된다**(§7.6 구현 주의).
  if (daemonRunning(roots.data)) {
    console.log(`[gui] 데몬 자동 START ${key} 스킵 — 이미 가동 중`)
    autoStartDeferredKey = null
    autoStartOutcome = null
    return 'busy'
  }

  // 게이트 우회 금지(§⑦). live 는 여기서 걸린다.
  const blocked = checkStartBlocked(roots.data)

  // ★ **편성·브리핑 중은 차단이 아니라 지연이다** (스펙 ③ §7.6 · 후보 AG §2.7.1 · ⚠️ 감시 공백).
  //   그대로 차단하면 `autoStartFired` 만 찍히고 **소급 실행이 없어 그날 감시가 0** 이 된다 —
  //   겹침을 막은 대가로 손절 감시를 통째로 잃는다. 끝나면 다음 폴링(≤20초)이 켠다.
  //   조용한 유실보다 시끄러운 지연이 낫다: 상한까지 안 끝나면 알림 + 배너 + 감시자 v8.
  //
  //   **지연 사유는 두 축이고 분기는 한 벌이다.** ① 편성 락(파일 · CLI 경로도 보인다)
  //   ② 장전 브리핑 in-process 플래그 — **락이 풀린 `apply-plan` 구간**을 덮는다(2단계의
  //   마지막이라 매 거래일 열린다). ⛔ 분기를 두 벌로 만들지 마라 — 갈리는 것은 사유
  //   문자열뿐이고 상한·알림·재시도는 하나다.
  //   ⚠️ 명령줄로 직접 돌린 `node scripts/premarket.mjs` 는 이 플래그를 세우지 않는다 —
  //   그 경로의 `apply-plan` 구간은 **수용된 잔여**다(⛔ 여기에 새 락을 만들지 마라:
  //   `premarket.mjs` 가 락을 쥐면 자식 `build-plan` 이 "이미 실행 중" 으로 죽는다).
  //   ★ 후보 CM — 재배치 락(파일)·GUI 재배치·GUI 장후 정산도 지연이다(지연 사유 ⊇ startDaemon 409).
  //   재배치 파일 사유가 브리핑보다 앞서도 결과는 같다(둘 다 지연) — 옛 순서는 브리핑 중 락 ms 창에
  //   걸린 틱을 차단으로 끝냈다. ⛔ 여기에 수동 START 면제 술어를 넣지 마라(BW).
  const deferReason =
    blocked?.reason === AUTO_START_DEFER_REASON || blocked?.reason === AUTO_START_ROLLOVER_DEFER_REASON
      ? blocked.reason
      : blocked
        ? null
        : rolloverBusy()
          ? AUTO_START_ROLLOVER_DEFER_REASON
          : postmarketBusy()
            ? AUTO_START_POSTMARKET_DEFER_REASON
            : premarketRunning()
              ? AUTO_START_PREMARKET_DEFER_REASON
              : null
  if (deferReason) {
    const { hh, mm } = cal.kstParts(new Date())
    if (hh * 60 + mm < AUTO_START_DEFER_DEADLINE_MIN) {
      console.log(`[gui] 데몬 자동 START ${key} 지연 — ${deferReason} (20초 뒤 재시도)`)
      autoStartDeferredKey = key
      autoStartFired = null // 슬롯을 소비하지 않는다 — 지연은 실패가 아니다
      return 'deferred'
    }
    autoStartDeferredKey = null // 상한 도달 — 여기서 확정하고 아래 알림 1건으로 끝낸다
    autoStartOutcome = { key, label: deferReason }
    const deadline = hhmmOfMinutes(AUTO_START_DEFER_DEADLINE_MIN)
    console.log(`[gui] 데몬 자동 START ${key} 지연 상한(${deadline}) 도달 — ${deferReason}`)
    // ⛔ **이 분기는 "기다리라" 가 아니라 "기동하지 않는다" 다.** 문구가 기동을 약속하면
    //   화면·알림이 사용자를 **무감시 공백에 세워 둔다**(`AH` 가 `DAEMON_HOLDINGS` 에서 고친
    //   것과 같은 유형의 결함이다). 그래서 detail 은 *"자동 기동하지 않는다 · 수동 START 가
    //   필요하다"* 이고 마지막 줄은 **지금 손절 감시가 0** 이라는 사실을 말한다.
    // ⛔ 마지막 줄을 고정 문구로 되돌리지 마라 — 사유에 따라 **사용자가 찾을 대상이 다르다**
    //   (브리핑 지연인데 "편성을 끝내고" 라고 하면 엉뚱한 곳을 보게 된다).
    const detail =
      blocked?.detail ??
      (deferReason === AUTO_START_ROLLOVER_DEFER_REASON
        ? '익일 라인 재배치가 아직 실행 중입니다 — 자동 기동하지 않습니다. 수동 START 가 필요합니다.'
        : deferReason === AUTO_START_POSTMARKET_DEFER_REASON
          ? '장후 정산이 아직 실행 중입니다 — 자동 기동하지 않습니다. 수동 START 가 필요합니다.'
          : '장전 브리핑 2단계가 아직 실행 중입니다 — 자동 기동하지 않습니다. 수동 START 가 필요합니다.')
    const pending =
      deferReason === AUTO_START_PREMARKET_DEFER_REASON
        ? '장전 브리핑(2단계)'
        : deferReason === AUTO_START_ROLLOVER_DEFER_REASON
          ? '익일 라인 재배치 또는 상태 동기화 작업'
          : deferReason === AUTO_START_POSTMARKET_DEFER_REASON
            ? '장후 정산'
            : '계획 편성'
    // 후보 BK — detail 은 pid 가 섞일 수 있어(편성 락) 로그로만 남긴다. 본문은 사유 라벨.
    console.log(`[gui] 데몬 자동 START ${key} 지연 상한 상세 — ${detail}`)
    await sendAutoStartNotification(
      roots,
      `🚨 데몬 자동 START 실패 — 지연 상한 도달\n` +
        `지금은 손절 감시가 돌지 않습니다 — 자동 기동하지 않습니다.\n` +
        `→ ${pending}이 끝나면 수동 START 하세요\n\n` +
        `사유: ${deferReason} (${deadline} 상한)\n` +
        `${key}`,
    )
    return 'blocked'
  }

  if (blocked) {
    autoStartDeferredKey = null
    autoStartOutcome = { key, label: blocked.reason }
    // 후보 BK — detail 은 경로·pid 가 섞여(.env 경로 · 재배치 pid) 로그로만 남긴다. 본문은 사유 라벨.
    console.log(`[gui] 데몬 자동 START ${key} 게이트 차단 — ${blocked.reason} · ${blocked.detail}`)
    await sendAutoStartNotification(
      roots,
      `🚨 데몬 자동 START 차단 — 기동 안 됨\n` +
        `기동 조건이 막혀 이 PC 의 데몬이 뜨지 않았습니다.\n` +
        `→ GUI 에서 사유를 해소한 뒤 수동 START 하세요\n\n` +
        `사유: ${blocked.reason}\n` +
        `${key}`,
    )
    return 'blocked'
  }
  autoStartDeferredKey = null

  // U-1: 항상 실거래(--dry-run 없음). 스펙 결정 · state 파일 분기 방지.
  const result = startDaemon(roots, false)
  if ('error' in result) {
    autoStartOutcome = { key, label: '기동 실패' } // ⛔ result.error 금지 — 경로·pid 가 섞인다
    console.log(`[gui] 데몬 자동 START ${key} spawn 실패 — ${result.error}`)
    // 후보 BK — result.error 원문(경로·pid)은 위 로그가 소유한다.
    await sendAutoStartNotification(
      roots,
      `🚨 데몬 자동 START 실패 — 실행 시작 실패\n` +
        `이 PC 의 데몬이 뜨지 않았습니다.\n` +
        `→ GUI 로그를 확인한 뒤 수동 START 하세요\n\n` +
        `${key}`,
    )
    return 'failed'
  }
  autoStartOutcome = null

  // ★ **기동 확인 뒤에만 성공을 알린다 (후보 BC R1).** spawn 직후 "성공" 을 보내면 계좌 잠금·
  //   다른 PC 가드로 몇 초 만에 끝난 데몬을 성공으로 알리고 배지도 STARTED 로 남는다 — 거짓
  //   성공이 진짜 경보(데몬이 보낸 거부 알림)의 무게를 깎는다. 슬롯은 위에서 이미 소비됐다 —
  //   ⛔ 여기서 재시도·재기동을 만들지 마라(실패 복구는 사람의 수동 START 다).
  //   `child !== c` = 'error' 이벤트로 정리된 자식('exit' 가 안 올 수 있다 · 새 자식은 c 가 끝나야만 생긴다).
  const c = child
  const endedEarly = !c || (await waitForExit(c, autoStartBootConfirmMs)) || child !== c
  if (endedEarly) {
    const code = c?.exitCode ?? null
    // 기동 실패가 아닌 종료 3갈래 — 거짓 경고 금지(경보 채널이 손절 채널이다).
    //   ① GUI STOP ② exit 0 = 의도된 종료(웹 원격 STOP · 신호) — 부팅 거부는 전부 exit 1 이다
    //   ③ 새 자식이 이미 감시 중('error' 로 정리된 c 뒤 수동 START) — "감시가 돌지 않는다" 가 거짓이다.
    if ((c && stopRequestedChild === c) || code === 0 || (child !== null && child !== c)) {
      console.log(`[gui] 데몬 자동 START ${key} — 확인 창 안에 의도된 종료/새 기동 (exit ${code})`)
      return 'started'
    }
    autoStartOutcome = { key, label: '기동 직후 종료' }
    // 그 사이 새 자식(수동 START)이 없을 때만 배지를 되돌린다 — 있으면 STARTED 가 사실이다.
    if (child === null) lastGuiStartedDate = null
    console.log(`[gui] 데몬 자동 START ${key} — 기동 직후 종료 (exit ${code})`)
    // ⛔ 로그 꼬리·stderr·경로를 싣지 마라 — 사유 원문은 데몬이 보낸 직전 알림과 GUI 로그가 소유한다.
    await sendAutoStartNotification(
      roots,
      `🚨 데몬 자동 START 실패 — 기동 직후 종료\n` +
        `지금은 손절 감시가 돌지 않습니다.\n` +
        `→ 직전 데몬 알림 또는 GUI 로그의 사유를 해소한 뒤 수동 START 하세요\n\n` +
        `종료 코드 ${code ?? '알 수 없음'} · 기동 ${Math.round(autoStartBootConfirmMs / 1000)}초 안에 종료 · ${key}`,
    )
    return 'failed'
  }

  // 성공. 모드를 알림에 담는다(스펙 §③-2). .env 를 다시 읽어 실제 모드를 확인한다
  // — `checkStartBlocked` 를 통과한 시점에서는 paper 뿐이지만, 미래 live 가 열리면 문구가
  // 자동으로 바뀌어야 한다(스펙 §⑦ live: 관문).
  // ⛔ "오늘 계획" 줄을 되살리지 마라 (BG-3 · 2026-10-08 사용자 판정) — 자동 START(`AUTO_START_TIMES`)가 2단계
  // (`STAGE_TIMES[1]`)보다 앞이라 기동 시점에는 늘 계획이 없다. 그날 매매 여부는 2단계 성공·실패 알림이 소유한다.
  let mode: 'paper' | 'live' = 'paper'
  try {
    const text = readEnvText(roots.data)
    if (text !== null) mode = modeOf(text)
  } catch {
    /* 판독 실패는 알림 문구에서만 무시 — checkStartBlocked 를 이미 통과했다 */
  }
  // 후보 BK §4.4 — 자동 START 는 늘 드라이런 아님(U-1)이라 모드 어휘는 모의투자 / ⚠️ 실투자 둘뿐 · pid 는 로그로.
  const modeLine = mode === 'live' ? '⚠️ 실투자' : '모의투자'
  console.log(`[gui] 데몬 자동 START ${key} 성공 (pid ${result.pid})`)
  await sendAutoStartNotification(
    roots,
    `✅ 데몬 자동 START 성공 — 손절 감시 가동\n` +
      `${modeLine} · 기동 확인 ${Math.round(autoStartBootConfirmMs / 1000)}초 생존\n` +
      `${key}`,
  )
  return 'started'
}

/**
 * 핸들러가 던지면 렌더러의 invoke가 reject된다. 응답 계약을 유지하려고 여기서 접는다.
 * `settings.ts`도 같은 것을 쓴다 — 두 벌이면 응답 형태가 갈라진다.
 */
export function guard<T>(fn: () => T): T | { error: string; code: 500 } {
  try {
    return fn()
  } catch (e) {
    return { error: e instanceof Error ? e.message : '제어 요청 중 알 수 없는 오류', code: 500 }
  }
}

export async function registerDaemonControl(roots: Roots): Promise<void> {
  // 창을 만들기 전에 실패해야 한다. 요약 함수 없이 뜬 창은 포지션이 영구히 비어 보인다.
  const summarizePositions = await loadSummarize(roots.repo)
  // 휴장일 판정·트리거 함수는 `engine/calendar.mjs` + `schedule.ts` 하나뿐이다
  // (스펙 §② 재사용). 여기서 자체 구현하면 브리핑과 데몬의 휴일 판정이 갈라진다.
  const cal = await loadCalendar(roots.repo)

  ipcMain.handle(CHANNELS.status, () => guard(() => buildStatus(roots, summarizePositions, cal)))

  ipcMain.handle(CHANNELS.start, (_event, payload: unknown) =>
    guard(() => {
      // 기본값으로 메우지 않는다 — 모드를 추측하면 드라이런이 실거래가 된다.
      const dryRun = (payload as { dryRun?: unknown } | null)?.dryRun
      if (typeof dryRun !== 'boolean') {
        return { error: 'dryRun(boolean)이 필요합니다.', code: 400 }
      }
      return startDaemon(roots, dryRun)
    }),
  )

  ipcMain.handle(CHANNELS.stop, () => guard(() => stopDaemon(roots)))

  // ── 자동 START (S1) ────────────────────────────────────────────────────────
  // 브리핑과 **같은 `dueTrigger`** 를 쓴다(스펙 §⑤ 회귀 항목) — 휴장일 판정을 복제하면
  // 갈라진다. 20초 폴링도 브리핑과 같은 값이다.
  //
  // `checkStartBlocked` 는 반드시 통과해야 한다(스펙 §⑦ · 우회로 금지). live 는 이 게이트가
  // 차단하므로 자동 기동은 사실상 paper 만 나간다 — 스펙 불변식 3 의 "이미 live 로 설정된
  // 사용자" 시나리오는 GUI 가 live 를 허용하게 된 뒤에야 열린다.
  setInterval(() => void tickAutoStart(roots, cal), AUTO_START_POLL_MS)

  // ── 데몬 무응답 감시 (2026-08-25) ──────────────────────────────────────────
  // 같은 20초 폴링을 쓴다 — 타이머를 하나 더 세울 이유가 없다.
  //
  // ★ **데몬이 hang 이면 스스로는 알릴 수 없다.** 클라우드 감시자(v7)는 임계 5분 + Supabase
  //   설정이 전제인 선택 기능이고, GUI 는 로컬 `.env` 의 봇 토큰으로 3분에 알린다. 대신
  //   GUI 가 떠 있어야만 동작한다 — 둘은 커버 범위가 다르고 서로를 대체하지 않는다.
  setInterval(
    () => void tickHangWatch(roots, summarizePositions, cal),
    AUTO_START_POLL_MS,
  )

  // 매 호출마다 파일을 다시 읽는다. 렌더러 번들에 복사된 사본을 쓰면 장후 정산으로 파일이
  // 갱신돼도 화면은 빌드 시점에 멈춘다(국면·관심종목·체결이 전부 정지 화면).
  // 부재는 null — 렌더러의 기존 "스냅샷 없음" 표시가 그대로 산다.
  //
  // ★ **`roots.data`다 — `roots.repo`가 아니다**(단계 2.5 S1). 옛 경로는 코드 루트의
  //   `frontend/public/state/`였는데, 웹이 스냅샷을 git으로 읽던 시절의 잔재였다. 설치본에는
  //   `frontend/`가 없고 코드 루트는 NSIS가 지우는 영역이라 런타임 산출물이 살 곳이 아니다.
  //   `settle-day.mjs`의 쓰기 경로(`statePath`)와 **같은 루트를 봐야 한다** — 어긋나면 정산은
  //   성공하는데 화면만 옛 값에서 멈춘다.
  ipcMain.handle(CHANNELS.snapshot, () =>
    guard(() => readJsonFile(resolve(roots.data, 'state', 'snapshot.json'))),
  )
}
