import { contextBridge, ipcRenderer } from 'electron'

/**
 * 렌더러에 열어주는 유일한 통로(§E-2). `ipcRenderer` 원객체·`fs`·`child_process`·`process`는
 * 절대 노출하지 않는다. 여기 없는 채널은 렌더러에서 존재하지 않는다(채널명 whitelist).
 *
 * 채널명·시그니처의 단일 출처는 이 파일이다. sandbox:true 프리로드는 로컬 모듈을 require할 수
 * 없어(Electron 제약) main과 상수 객체를 런타임에 공유할 수 없다. 대신 main 쪽(세션 2의
 * daemonControl.ts)이 `typeof import('./preload').CHANNELS` 로 **타입만** 가져다 못을 박는다
 * — 채널명이 어긋나면 런타임이 아니라 컴파일이 깨진다.
 *
 * ⚠️ main에서 `import { CHANNELS } from './preload'`(값 import)를 절대 하지 말 것.
 *    main 프로세스가 이 파일을 실행하게 되고, 거기엔 contextBridge가 없어 기동 즉시 크래시한다.
 *    반드시 `typeof import('./preload')` 타입 위치로만 참조한다(컴파일 후 require가 남지 않는다).
 */
export const CHANNELS = {
  status: 'daemon:status',
  start: 'daemon:start',
  stop: 'daemon:stop',
  webPush: 'web:push',
  webPushStatus: 'web:pushStatus',
  snapshot: 'state:snapshot',
  premarketRun: 'premarket:run',
  premarketStatus: 'premarket:status',
} as const

export interface DaemonApi {
  status(): Promise<unknown>
  start(dryRun: boolean): Promise<unknown>
  stop(): Promise<unknown>
}

/**
 * 웹 배포 표면. **두 함수 모두 인자를 받지 않는다** — 경로·커밋 메시지·브랜치를 렌더러가
 * 지정할 수 있으면 W-1(단일 경로 스테이징)이 무너진다. 대상은 main이 상수로 못 박는다.
 *
 * `push()`의 `result`: `pushed` | `unchanged` | `settle-failed` | `git-failed` | `busy` |
 * `blocked` | `unpushed-commits`. 성공 2종(`pushed`·`unchanged`)과 실패를 같은 표현으로
 * 묶지 않는다 — 실패를 "최신"으로 읽히게 하면 안 된다(W-4).
 */
export interface WebApi {
  push(): Promise<unknown>
  pushStatus(): Promise<unknown>
}

/**
 * 리포의 `frontend/public/state/snapshot.json`을 매 호출마다 다시 읽는다.
 * 렌더러 번들에 복사된 사본을 쓰면 빌드 시점에 화면이 고정된다(장후 정산·웹 푸시가 반영 안 됨).
 * 경로는 main이 repoRoot 기준으로 고정한다 — 여기도 인자가 없다.
 */
export interface SnapshotApi {
  read(): Promise<unknown>
}

/**
 * 장전 브리핑(국면 판정 → 종목 선발 → 계획 생성 → 검증). **두 함수 모두 인자를 받지 않는다** —
 * 날짜·경로·모드를 렌더러가 지정할 수 있으면 검증 게이트를 우회할 수 있다(W-1의 정신).
 *
 * `run()`의 `result`: `done` | `failed` | `busy` | `blocked`. 데몬 가동 중에는 `blocked`다 —
 * 장중에 계획·국면 파일이 갈아치워지면 진입 판정과 손절폭이 바뀐다.
 *
 * **이 표면으로는 주문이 나가지 않는다.** 데몬 기동은 `daemon.start()`뿐이고, 그것은 사용자가
 * 직접 눌러야 한다(인간 관문).
 */
export interface PremarketApi {
  run(): Promise<unknown>
  status(): Promise<unknown>
}

const daemon: DaemonApi = {
  status: () => ipcRenderer.invoke(CHANNELS.status),
  // dryRun 검증은 main 핸들러가 한다(§IPC 계약: boolean이 아니면 거부, 기본값으로 메우지 않음).
  // 프리로드에서 캐스팅·보정하면 잘못된 값이 정상 요청으로 둔갑한다.
  start: (dryRun) => ipcRenderer.invoke(CHANNELS.start, { dryRun }),
  stop: () => ipcRenderer.invoke(CHANNELS.stop),
}

const web: WebApi = {
  push: () => ipcRenderer.invoke(CHANNELS.webPush),
  pushStatus: () => ipcRenderer.invoke(CHANNELS.webPushStatus),
}

const snapshot: SnapshotApi = {
  read: () => ipcRenderer.invoke(CHANNELS.snapshot),
}

const premarket: PremarketApi = {
  run: () => ipcRenderer.invoke(CHANNELS.premarketRun),
  status: () => ipcRenderer.invoke(CHANNELS.premarketStatus),
}

contextBridge.exposeInMainWorld('daemon', daemon)
contextBridge.exposeInMainWorld('web', web)
contextBridge.exposeInMainWorld('snapshot', snapshot)
contextBridge.exposeInMainWorld('premarket', premarket)
