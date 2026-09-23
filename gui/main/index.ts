import { join } from 'node:path'

import { app, BrowserWindow } from 'electron'

import { resolveDataRoot, resolveRepoRoot, type Roots } from './config'
import { registerCandles } from './candles'
import { registerMarketPulse } from './marketPulse'
import { registerOperatingRules } from './operatingRules'
import { registerDailyRisk } from './dailyRisk'
import { registerSignals } from './signals'
import { registerFills } from './fills'
import { registerBoard } from './board'
import { registerDaemonControl } from './daemonControl'
import { registerPremarket } from './premarket'
import { registerPostmarket } from './postmarket'
import { registerRollover } from './rollover'
import { registerSettings } from './settings'
import { registerStrategies } from './strategies'
import { loadMaskTargets } from './childProc'
import { pruneLogs } from './logSink'

// 렌더러 빌드 산출물. 개발 실행(gui/)과 패키징(asar) 모두 이 상대 위치가 유지된다.
const RENDERER_HTML = join(__dirname, '..', '..', 'renderer', 'dist', 'index.html')

// 앱 인스턴스는 하나만 허용한다. 두 인스턴스가 각자 데몬을 spawn하면 in-memory 가드도
// 엔진의 PID lock(check-then-write)도 경합을 막지 못해 **데몬 2개**가 뜨고,
// 같은 손절 신호로 중복 매도가 나간다.
if (!app.requestSingleInstanceLock()) app.quit()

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

  // E-3: loadFile만 사용한다. loadURL('http://...')은 쓰지 않는다.
  // 실패(대개 렌더러 미빌드)를 삼키면 빈 창만 뜨고 원인을 알 수 없다 — 경로를 찍고 끝낸다.
  win.loadFile(RENDERER_HTML).catch((e: unknown) => {
    console.error(`[gui] 렌더러 로드 실패(${RENDERER_HTML}) — npm run build 를 먼저 실행하세요:`, e)
    app.quit()
  })
}

// 두 번째 인스턴스는 조용히 죽는 대신 원래 창을 띄워 준다(더블클릭이 먹통으로 보이지 않게).
app.on('second-instance', () => {
  const [win] = BrowserWindow.getAllWindows()
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.focus()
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
  await registerDaemonControl(roots)
  // 장전 브리핑 핸들러(수동 버튼) + 자동 트리거 2슬롯(08:30·09:03). 트리거는 2026-09-22 에
  // 켜졌다(T6 · premarket.ts의 AUTO_TRIGGER_ENABLED = true). 데몬 자동 START 는 여기가
  // 아니라 daemonControl.ts 가 소유한다 — 아침 순서를 한 플래그에 묶지 않는다.
  await registerPremarket(roots)
  // 익일 라인 재배치(§6.4 · 단계 2.5 S5). 설치본에서 사용자가 `STOCK_ROOT`를 직접 걸다
  // 빠뜨리면 코드 루트의 빈 state/를 재배치하고 실보유 손절선은 그대로 남는다 — GUI가 spawn을
  // 소유해 그 실수를 없앤다. 데몬 가동 중에는 거부한다(같은 파일 동시 쓰기).
  registerRollover(roots)
  // 장후 정산 자동화(후보 Y-5). 거래일 15:50~22:00 창에 `settle-day` → `rollover-lines` →
  // `core-monthly` 를 **한 번** 순차 실행한다. ⚠️ await — 달력을 등록 시 1회 읽는다.
  // 데몬이 살아 있으면 실행하지 않고 기다린다(STOP 권한 없음).
  await registerPostmarket(roots)
  // 로컬 설정 UI(§7.1) — `.env` 편집·거래 모드·데이터 폴더. 시크릿 값은 렌더러로 나가지 않는다.
  registerSettings(roots)
  // 전략·활성 매핑 편집 UI(§④ S3). 데몬 가동 중에는 write 가 409 로 잠긴다 —
  // 데몬이 부팅 시점의 파일을 캐시하므로 지금 저장해도 화면과 실동작이 갈라진다.
  // ⚠️ await — 시딩 상수(기본 제공 전략 키)를 등록 시 1회 읽는다. 창을 만들기 전에 끝나야
  //    첫 렌더에 "기본 제공/사용자 정의" 배지가 비지 않는다(`loadSummarize` 와 같은 규약).
  await registerStrategies(roots)
  // 캔들 조회(T-1d 세션 3) — 읽기 전용. 파일 없으면 null(차트만 빔).
  registerCandles(roots)
  // Market Pulse 조회(후보 X) — 읽기 전용. 파일 없으면 null(카드만 빔).
  registerMarketPulse(roots)
  registerOperatingRules(roots)
  registerDailyRisk(roots)
  registerSignals(roots)
  registerFills(roots)
  registerBoard(roots)
  createWindow()
}).catch((e: unknown) => {
  // 기동 중 예외를 삼키면 창도 없이 프로세스만 남는다. 사유를 남기고 종료한다.
  console.error('[gui] 기동 실패:', e)
  app.quit()
})

// Windows 전용(스펙 §범위 밖: macOS/Linux 빌드 없음) — 창을 닫으면 앱을 끝낸다.
// spawn된 데몬은 detached라 앱 종료와 무관하게 살아 있다(§A-7, 세션 2).
app.on('window-all-closed', () => app.quit())
