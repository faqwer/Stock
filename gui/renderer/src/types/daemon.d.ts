import type { DaemonStatus, IpcError } from '../hooks/useDaemon'

/**
 * `gui/main/preload.ts`가 `contextBridge.exposeInMainWorld('daemon', ...)`로 노출하는
 * 전역 표면의 렌더러측 타입. 채널명·시그니처의 단일 출처는 preload.ts이고, 이 파일은
 * 그 계약을 렌더러 쪽에서 타입으로만 반영한다(값은 없다 — 런타임 코드 생성 없음).
 *
 * `DaemonApi`(preload.ts)는 `Promise<unknown>`으로 느슨하게 선언돼 있다 — main과 렌더러가
 * 같은 tsc 그래프에 있지 않기 때문이다(gui/tsconfig.json은 main만, gui/renderer/tsconfig.json은
 * renderer만 컴파일한다). 여기서 실제 응답 스키마(§B-4 DaemonStatus)로 좁혀 렌더러 쪽 타입
 * 안전성을 확보한다 — 필드가 어긋나면 이 파일을 고치기 전까지 컴파일이 깨진다.
 */
export {}

declare global {
  interface Window {
    daemon: {
      status(): Promise<DaemonStatus | IpcError>
      start(dryRun: boolean): Promise<{ pid: number | undefined; dryRun: boolean } | IpcError>
      stop(): Promise<{ stopped: true } | IpcError>
    }
  }
}
