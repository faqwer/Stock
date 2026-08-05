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
} as const

export interface DaemonApi {
  status(): Promise<unknown>
  start(dryRun: boolean): Promise<unknown>
  stop(): Promise<unknown>
}

const daemon: DaemonApi = {
  status: () => ipcRenderer.invoke(CHANNELS.status),
  // dryRun 검증은 main 핸들러가 한다(§IPC 계약: boolean이 아니면 거부, 기본값으로 메우지 않음).
  // 프리로드에서 캐스팅·보정하면 잘못된 값이 정상 요청으로 둔갑한다.
  start: (dryRun) => ipcRenderer.invoke(CHANNELS.start, { dryRun }),
  stop: () => ipcRenderer.invoke(CHANNELS.stop),
}

contextBridge.exposeInMainWorld('daemon', daemon)
