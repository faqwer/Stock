import { join } from 'node:path'

import { app, BrowserWindow, dialog, Menu, Tray } from 'electron'

import {
  markTrayHintShown,
  readTrayHintShown,
  resolveDataRoot,
  resolveRepoRoot,
  type Roots,
} from './config'
import { registerCandles } from './candles'
import { registerMarketPulse } from './marketPulse'
import { registerSectorMap } from './sectorMap'
import { registerKeyExpiry } from './keyExpiry'
import { registerOperatingRules } from './operatingRules'
import { registerDailyRisk } from './dailyRisk'
import { registerSignals } from './signals'
import { registerFills } from './fills'
import { registerPnlCalendar } from './pnlCalendar'
import { registerBoard } from './board'
import { daemonRunState, quitConfirmSpec, registerDaemonControl, stopDaemonForQuit } from './daemonControl'
import { registerPremarket } from './premarket'
import { registerSectorDaily } from './sectorDaily'
import { registerNightPick } from './nightPick'
import { registerMarketOpenProbe } from './marketOpenProbe'
import { registerPostmarket } from './postmarket'
import { registerBacktestCollect } from './backtestCollect'
import { registerKeepAwake } from './keepAwake'
import { registerRollover } from './rollover'
import { registerSync } from './sync'
import { registerSettings } from './settings'
import { consumeInstallRequest, registerLoginItem } from './loginItem'
import { registerStrategies } from './strategies'
import { loadMaskTargets } from './childProc'
import { pruneLogs } from './logSink'

// 렌더러 빌드 산출물. 개발 실행(gui/)과 패키징(asar) 모두 이 상대 위치가 유지된다.
const RENDERER_HTML = join(__dirname, '..', '..', 'renderer', 'dist', 'index.html')

// 앱 인스턴스는 하나만 허용한다. 두 인스턴스가 각자 데몬을 spawn하면 in-memory 가드도
// 엔진의 PID lock(check-then-write)도 경합을 막지 못해 **데몬 2개**가 뜨고,
// 같은 손절 신호로 중복 매도가 나간다.
if (!app.requestSingleInstanceLock()) app.quit()

// 후보 AR ⓐ — 트레이·창 수명 주기의 모듈 상태 (R1). 지역 변수면 GC 로 트레이 아이콘이
// 사라지고, quitting 은 close 핸들러와 before-quit/session-end 핸들러가 함께 봐야 한다.
let tray: Tray | null = null
let quitting = false

// 트레이 없이 앱을 끝내려는 진짜 종료 의도(R2-1). close 핸들러가 이 경우 숨기지 않는다.
app.on('before-quit', () => {
  quitting = true
})

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1200,
    height: 820,
    webPreferences: {
      preload: join(__dirname, 'preload.js'),
      // E-1: 세 옵션 모두 명시한다. Electron 기본값에 기대지 않는다(버전마다 바뀐 이력이 있다).
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  // E-4: 새 창(target=_blank·window.open)은 전부 거부. 외부 페이지가 IPC에 닿을 경로를 막는다.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  // E-3의 보강: 링크 클릭 등으로 **현재 창**이 외부 문서로 이동하는 것도 막는다.
  // setWindowOpenHandler는 새 창만 막고 top-level 네비게이션은 막지 못한다.
  win.webContents.on('will-navigate', (event) => event.preventDefault())

  // 후보 AR ⓐ R2-2 — Windows 로그오프·재시작·업데이트 재부팅에서는 숨김 가로채기가
  // 종료를 막지 않는다(§4 불변식 5). before-quit 과 같은 플래그를 쓴다.
  win.on('session-end', () => {
    quitting = true
  })

  // 후보 AR ⓐ R5 — X 는 종료가 아니라 숨김이다. 트레이가 없으면(R3-4 폴백) 오늘과 같이
  // 기본 동작(닫힘)을 허용한다 — 트레이 없이 숨기면 창도 종료 경로도 없는 유령 프로세스가 된다.
  win.on('close', (e) => {
    if (quitting) return
    const t = tray
    if (!t) return
    e.preventDefault()
    win.hide()
    if (readTrayHintShown() !== true) {
      // 문구 확정(사용자 판정) — 바꾸지 않는다.
      t.displayBalloon({
        title: 'Stock Daemon GUI',
        content: '트레이로 숨겼습니다 — 자동화는 계속 돕니다',
      })
      markTrayHintShown()
    }
  })

  // E-3: loadFile만 사용한다. loadURL('http://...')은 쓰지 않는다.
  // 실패(대개 렌더러 미빌드)를 삼키면 빈 창만 뜨고 원인을 알 수 없다 — 경로를 찍고 끝낸다.
  win.loadFile(RENDERER_HTML).catch((e: unknown) => {
    console.error(`[gui] 렌더러 로드 실패(${RENDERER_HTML}) — npm run build 를 먼저 실행하세요:`, e)
    app.quit()
  })
}

// 후보 AR ⓐ R4 — 숨긴 창을 앞으로 내는 유일한 함수. second-instance·트레이 좌클릭·
// `창 열기` 가 전부 이 함수로 수렴한다(사본 금지).
function showMainWindow(): void {
  const [win] = BrowserWindow.getAllWindows()
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

// 재진입 가드(idem) — 정지 대기(4~43초) 동안 확인이 안 보이는 것처럼 보여 사용자가 `종료`를
// 다시 누르기 쉽다. 두 번째 클릭이 stopDaemon 을 다시 부르면 daemon_commands 에 STOP 이 한
// 번 더 들어가고, 첫 STOP 으로 데몬이 이미 내려가 있으면 그 두 번째 행은 pending 으로 남는다.
// engine/commands.mjs 폴링에는 만료 필터가 없어 다음 거래일 08:55 자동 START 데몬이 그 STOP
// 을 첫 폴링에서 먹고 곧바로 내려가 그날 손절 감시가 0이 된다.
let quitInFlight = false

// 후보 AR ⓑ — 트레이 `종료` 의 유일한 click 대상(§4 R3). 항상 확인 창을 띄우고, `gui` 상태일
// 때만 데몬을 함께 내린다 — `external` 데몬은 건드리지 않고(§0-1-4) `before-quit` 에서는
// 기다리지 않는다(§2 P1 · Windows 종료 차단 방지).
async function onTrayQuit(roots: Roots): Promise<void> {
  if (quitInFlight) {
    // 무시하되 창은 보여준다 — 사용자가 "눌렀는데 반응이 없다"고 느끼지 않게.
    showMainWindow()
    return
  }
  quitInFlight = true
  // ⚠️ 전제: 종료를 취소하는 핸들러(`will-quit`·`before-quit` 의 preventDefault)가 없다.
  // 생기면 leaving 이 가드를 잡은 채 남아 트레이 `종료` 가 영구히 무반응이 된다.
  let leaving = false
  const quit = (): void => {
    leaving = true
    app.quit()
  }
  try {
    const r = await dialog.showMessageBox(quitConfirmSpec(daemonRunState(roots.data)))
    if (r.response !== 1) return
    // 확인 뒤 상태를 한 번 다시 읽는다(§0-1-5) — 대화 상자가 떠 있는 동안 상태가 바뀌었어도
    // 다시 묻지 않고 이 값으로 처리한다.
    const s = daemonRunState(roots.data)
    if (s.kind !== 'gui') {
      quit()
      return
    }
    const q = await stopDaemonForQuit(roots)
    if (q.ok) {
      quit()
      return
    }
    console.error('[gui] 트레이 종료 — 데몬 정지 실패:', q.reason)
    const r2 = await dialog.showMessageBox({
      type: 'error',
      title: 'Stock Daemon GUI 종료',
      message: '데몬을 정지하지 못했습니다 — 데몬은 아직 돌고 있을 수 있습니다.',
      detail: q.reason,
      buttons: ['취소', 'GUI 만 종료'],
      defaultId: 0,
      cancelId: 0,
    })
    if (r2.response === 1) quit()
  } finally {
    // 취소로 끝나는 경로에서만 해제한다. 종료로 가는 경로(quit())는 잡은 채 끝낸다 —
    // 종료가 진행되는 사이의 재클릭이 STOP 을 한 번 더 넣지 못하게.
    if (!leaving) quitInFlight = false
  }
}

// 두 번째 인스턴스는 조용히 죽는 대신 원래 창을 띄워 준다(더블클릭이 먹통으로 보이지 않게).
// hide() 된 창은 최소화 상태가 아니라서 옛 restore()+focus() 만으로는 보이지 않았다(§1 사실 3).
app.on('second-instance', () => {
  showMainWindow()
})

app.whenReady().then(async () => {
  // 잠금을 못 얻은 인스턴스는 여기까지 오더라도 창·다이얼로그를 만들지 않는다.
  if (!app.hasSingleInstanceLock()) return
  const repoRoot = await resolveRepoRoot()
  if (!repoRoot) {
    // 경로 없이 반쪽으로 뜨지 않는다 — 상태 파일도 데몬도 못 찾는 창은 오해만 만든다.
    console.error('[gui] 리포 경로가 결정되지 않아 종료합니다.')
    app.quit()
    return
  }
  // 데이터 루트는 설치 폴더 밖이다(§3.5). 개발 실행에서는 리포 루트와 같은 값이 나온다.
  const dataRoot = await resolveDataRoot(repoRoot)
  if (!dataRoot) {
    // 데이터 폴더 없이 뜨지 않는다 — 빈 state/로 기동한 데몬은 보유 종목을 인식하지 못한다.
    console.error('[gui] 데이터 폴더가 결정되지 않아 종료합니다.')
    app.quit()
    return
  }
  const roots: Roots = { repo: repoRoot, data: dataRoot }
  // 어느 리포·어느 데이터 폴더를 붙잡았는지 남긴다. 화면 표시는 §7.1(단계 0.5)에서 붙는다.
  console.log(`[gui] repoRoot = ${repoRoot}`)
  console.log(`[gui] dataRoot = ${dataRoot}`)
  // **어떤 자식도 spawn하기 전에** 마스킹 대상을 채운다. 자식 출력은 전부 같은 scrub을
  // 지나므로, 등록 순서에 기대지 않고 여기서 한 번 명시적으로 부른다.
  loadMaskTargets(dataRoot)
  // 30일 지난 날짜 로그를 기동 시 1회 지운다(후보 AQ 규칙 6). 실패해도 기동은 계속한다.
  // ⛔ 주기 타이머·배치 경로로 옮기지 마라 — 35분 배치 도중에 도는 삭제는 만들 이유가 없다.
  try {
    pruneLogs(dataRoot)
  } catch (e) {
    console.error('[gui] 로그 보존 정리 실패:', e instanceof Error ? e.message : e)
  }
  // 창보다 먼저 등록한다. 렌더러의 첫 폴링이 없는 채널을 때리면 invoke가 reject된다.
  // 두 루트는 여기서 한 번 결정해 넘긴다 — 아래 모듈들이 경로를 다시 계산하지 않는다.
  // 달력 오판 확인(후보 AW-1) — 달력 휴장 평일 정규장 개시 직후 거래량 변화로 개장을 확인하고,
  // 열렸으면 그날 하루만 개장일로 취급한다. 데몬 제어보다 **먼저** 등록해 재시작 직후의 재수화가
  // 다른 아침 판정보다 앞서게 한다. 데몬은 켜지 않는다(기존 자동 START 슬롯이 판정한다).
  await registerMarketOpenProbe(roots)
  await registerDaemonControl(roots)
  // 장전 브리핑 핸들러(수동 버튼) + 자동 트리거 2슬롯(`STAGE_TIMES` · 08:00·09:03). 트리거는 2026-09-22 에
  // 켜졌다(T6 · premarket.ts의 AUTO_TRIGGER_ENABLED = true). 데몬 자동 START 는 여기가
  // 아니라 daemonControl.ts 가 소유한다 — 아침 순서를 한 플래그에 묶지 않는다.
  await registerPremarket(roots)
  // 섹터 지도 아침 1장(후보 DK-2 · KRX 전 거래일 지도 · 1단계 시각부터 · 10분 간격 · 하루 ≤ 24회) — KIS 0건 · 알림 0 · 표시 전용.
  //   실패를 격리한다 — 표시 기능이 GUI(= 데몬 기동 경로)를 끄면 안 된다.
  try {
    await registerSectorDaily(roots)
  } catch (e) {
    console.error('[gui] 섹터 지도 아침 트리거 등록 실패(표시 전용 · 매매 무관):', e instanceof Error ? e.message : e)
  }
  // 종가 매수 종목 고르기(후보 HB · 거래일 15:05 하루 1회 · 전략이 꺼져 있으면 즉시 끝난다). 실패를 격리한다.
  try {
    await registerNightPick(roots)
  } catch (e) {
    console.error('[gui] 종가 매수 고르기 트리거 등록 실패(보유 감시·주문 무관):', e instanceof Error ? e.message : e)
  }
  // 익일 라인 재배치(§6.4 · 단계 2.5 S5). 설치본에서 사용자가 `STOCK_ROOT`를 직접 걸다
  // 빠뜨리면 코드 루트의 빈 state/를 재배치하고 실보유 손절선은 그대로 남는다 — GUI가 spawn을
  // 소유해 그 실수를 없앤다. 데몬 가동 중에는 거부한다(같은 파일 동시 쓰기).
  registerRollover(roots)
  // 장후 정산 자동화(후보 Y-5). 거래일 15:50~22:00 창에 `settle-day` → `rollover-lines` →
  // `kis-master` → 상태 동기화를 **한 번** 순차 실행한다. ⚠️ await — 달력을 등록 시 1회 읽는다.
  // 데몬이 살아 있으면 실행하지 않고 기다린다(STOP 권한 없음).
  await registerPostmarket(roots)
  // 백테스트 원천 수집(분봉·일봉 · 2026-11-09). 장후 패스가 끝난 뒤 하루 1회 · 매매 무관이라 실패를 격리한다.
  try {
    await registerBacktestCollect(roots)
  } catch (e) {
    console.error('[gui] 백테스트 원천 수집 등록 실패(분석 전용 · 매매 무관):', e instanceof Error ? e.message : e)
  }
  // 백테스트 탭(후보 DU · 분석 전용 · 매매 무관) — IPC 등록만(타이머 0 · 자동 실행 0). 실패를 격리한다.
  //   **모듈 로드까지 격리한다**(리뷰 권고) — 정적 import 면 backtest.ts 로드 예외가 GUI(= START 경로) 기동 자체를 막는다.
  //   ⛔ 정적 import 로 되돌리지 마라 · 다른 모듈이 './backtest' 를 import 하지 않는다(G-DU5).
  try {
    const { registerBacktest } = require('./backtest') as typeof import('./backtest')
    registerBacktest(roots)
  } catch (e) {
    console.error('[gui] 백테스트 탭 등록 실패(분석 전용 · 매매 무관):', e instanceof Error ? e.message : e)
  }
  // 거래일 절전 방지 · 아침 절전 감지 · 사용 시간 점검(후보 AY). 매매·타이머를 바꾸지 않는다 —
  // 기록·배지·알림뿐이다. ⚠️ await — 달력을 등록 시 1회 읽는다.
  //   매매와 무관한 기능이라 실패를 격리한다 — 여기서 던지면 GUI(= 데몬 기동의 유일한 경로)가 꺼진다.
  try {
    await registerKeepAwake(roots)
  } catch (e) {
    console.error('[gui] 절전 방지 등록 실패 — 절전 방지·아침 절전 감지 없이 계속:', e instanceof Error ? e.message : e)
  }
  // 상태 동기화 배지·수동 채택(후보 AU R4-3). 판독은 `state/sync-last.json` 하나 — 쓰기는
  // `--sync --adopt` spawn 뿐이고, START 경로(daemonControl.ts)와는 엮이지 않는다(R4-4).
  registerSync(roots)
  // 로컬 설정 UI(§7.1) — `.env` 편집·거래 모드·데이터 폴더. 시크릿 값은 렌더러로 나가지 않는다.
  registerSettings(roots)
  // 인증키 만료 경고(후보 DL) — 표시·알림 전용(어떤 게이트도 막지 않는다). 판독 IPC + 하루 1회 텔레그램 래치.
  //   매매와 무관한 기능이라 실패를 격리한다 — 여기서 던지면 GUI(= 데몬 기동의 유일한 경로)가 꺼진다.
  try {
    registerKeyExpiry(roots)
  } catch (e) {
    console.error('[gui] 인증키 만료 경고 등록 실패(표시 전용 · 매매 무관):', e instanceof Error ? e.message : e)
  }
  // PC 로그인 시 GUI 자동 실행(후보 AS-1 · 설정 화면 토글). 설치본 전용 · 기본 꺼짐 ·
  // 원천은 OS(Run 키) 하나뿐이라 roots 를 받지 않는다.
  registerLoginItem()
  // 전략·활성 매핑 편집 UI(§④ S3). 데몬 가동 중에는 write 가 409 로 잠긴다 —
  // 데몬이 부팅 시점의 파일을 캐시하므로 지금 저장해도 화면과 실동작이 갈라진다.
  // ⚠️ await — 시딩 상수(기본 제공 전략 키)를 등록 시 1회 읽는다. 창을 만들기 전에 끝나야
  //    첫 렌더에 "기본 제공/사용자 정의" 배지가 비지 않는다(`loadSummarize` 와 같은 규약).
  await registerStrategies(roots)
  // 캔들 조회(T-1d 세션 3) — 읽기 전용. 파일 없으면 null(차트만 빔).
  registerCandles(roots)
  // Market Pulse 조회(후보 X) — 읽기 전용. 파일 없으면 null(카드만 빔).
  registerMarketPulse(roots)
  // 섹터 히트맵(후보 DH) — 읽기 전용 · 인자 없음 · 파일 없으면 null.
  registerSectorMap(roots)
  registerOperatingRules(roots)
  registerDailyRisk(roots)
  registerSignals(roots)
  registerFills(roots)
  // 손익 달력(후보 CI) — 읽기 전용 · 실거래 파티션 고정 · Supabase 만(KIS 무관).
  registerPnlCalendar(roots)
  registerBoard(roots)
  // 후보 AR ⓐ R3 — 트레이 생성은 창을 만들기 직전. 실행 파일 아이콘을 그대로 쓴다(새
  // 리소스 0 · 설치본이 나중에 앱 아이콘을 얻으면 자동으로 따라간다).
  try {
    const icon = await app.getFileIcon(process.execPath, { size: 'small' })
    tray = new Tray(icon)
    tray.setToolTip('Stock Daemon GUI')
    tray.on('click', () => showMainWindow())
    const trayMenu = Menu.buildFromTemplate([
      { label: '창 열기', click: () => showMainWindow() },
      { label: '종료', click: () => void onTrayQuit(roots) },
    ])
    tray.setContextMenu(trayMenu)
  } catch (e) {
    // 삼키고 숨김을 켜지 않는다 — 트레이 없이 숨기면 창도 종료 경로도 없는 유령
    // 프로세스가 된다(R5 의 폴백·R6 이 이 상태를 함께 막는다).
    // new Tray() 는 성공했는데 그 뒤(setToolTip·setContextMenu 등)가 던진 경우 OS 트레이
    // 아이콘이 고아로 남을 수 있다 — destroy() 로 정리한 뒤에 null 로 되돌린다.
    tray?.destroy()
    tray = null
    console.error('[gui] 트레이 생성 실패 — X 는 종료로 동작합니다:', e instanceof Error ? e.message : e)
  }
  createWindow()
  // 설치 화면 체크박스 요청 소비(후보 AS-2 · R11). 개발 실행은 registerLoginItem 과 같은
  // isPackaged 가드로 무접촉(요청 파일을 보지도 지우지도 않는다).
  consumeInstallRequest()
}).catch((e: unknown) => {
  // 기동 중 예외를 삼키면 창도 없이 프로세스만 남는다. 사유를 남기고 종료한다.
  console.error('[gui] 기동 실패:', e)
  app.quit()
})

// Windows 전용(스펙 §범위 밖: macOS/Linux 빌드 없음).
// 후보 AR ⓐ R6 — app.quit() 이 시작한 종료(트레이 `종료`)에서는 Electron 이 이 이벤트를
// 내지 않는다. 여기가 불리는 것은 트레이 생성이 실패해 숨김을 켜지 않은 경우(R3-4 폴백)
// 뿐이고, 그때는 오늘처럼 창이 닫히면 앱이 끝나야 한다.
// spawn된 데몬은 detached라 앱 종료와 무관하게 살아 있다(§A-7, 세션 2).
app.on('window-all-closed', () => {
  if (!tray) app.quit()
})
