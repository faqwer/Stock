# 스펙: 데몬 제어 GUI를 Electron 데스크톱 앱으로 이관

**상태:** 작성 완료 · 사용자 승인 대기 · 구현 미착수 · **작성:** 2026-08-05 · **기획:** trading-planner

---

## 목적

방금 완성된 데몬 제어·관측 레이어(vite dev 플러그인 `frontend/devServer/localControl.ts`)를 **개인용 Electron 데스크톱 앱으로 옮긴다.** 웹 대시보드(Vercel)는 데몬 제어 코드가 완전히 사라진 **read-only 관측 전용**으로 남는다. HTTP 미들웨어를 IPC로 바꾸면 CSRF·CORS·loopback 방어 대부분이 원리적으로 불필요해지고, 대시보드 실행이 `npm run dev` 없이 `.exe` 더블클릭 하나로 끝난다.

## 확정 결정 (사용자, 재논의 대상 아님)

1. **런타임 = Electron.** Tauri·PWA 반려.
2. **웹 대시보드(Vercel) 유지 + 데몬 제어 코드 완전 제거.** 웹은 스냅샷 관측 전용.
3. **배포 = 개인용 `.exe` 단독 실행.** 코드사이닝·자동 업데이트·다중 사용자 없음(사용자 본인 PC 1대).

## 범위 밖 (스펙에 넣지 않는다 = 만들지 않는다)

| 항목 | 이유 |
|---|---|
| 자동 업데이트(`electron-updater`) | 개인용 1대, 수동 재빌드로 충분. 업데이트 서버 인프라 필요 |
| Windows 코드사이닝 | 인증서 $200~$500/년 — **비용 반려 확정**(제0원칙). SmartScreen 첫 실행 경고는 감수 |
| 다중 사용자·계정 | 개인용 1대 전제. 사용자 전환 UI 없음 |
| 클라우드 동기화·원격 접근 | 로컬 전용이 설계 전제. 외출 중 즉시성은 카톡이 담당 |
| 모바일(Android/iOS) | Electron 대상 밖. 모바일 관측은 웹 대시보드로 |
| macOS/Linux 빌드 | 사용자 환경은 Windows 11 단일. 크로스빌드 시간 낭비 |
| 앱 내 장전 브리핑 실행 버튼 | 기존 스펙(§범위 밖)과 동일 — LLM 토큰 예산 위협 |
| 앱 내 `settle-day` / `rollover-lines` 실행 버튼 | 기존 스펙(§범위 밖)과 동일 — 후보 E-1 재현 |
| 앱 내 로그 파일 뷰어·검색·필터 | 기존 스펙과 동일 — 최근 60줄로 충분 |
| dev 편의(HMR·리액트 개발 도구) 통합 | 개인용이라 개발 세션에는 여전히 `npm run dev`가 가능. Electron dev-serve 모드는 만들지 않는다 |
| **웹 대시보드의 장중 실시간 포지션 갱신** | 웹은 스냅샷 read-only로 후퇴한다 — **§C-2 확인 필요 참조** |

---

## 이관 대상 vs 삭제 대상

방금 완성된 [`WORK-2026-08-05-daemon-gui.md`](WORK-2026-08-05-daemon-gui.md) 산출물의 재배치 지도다. **재발명 금지.**

### A. 재사용 (거의 그대로 이관)

| 파일 | 이관 위치 | 변경 |
|---|---|---|
| `frontend/devServer/localControl.ts` (433줄) | `gui/main/daemonControl.ts` | HTTP 미들웨어 껍데기를 IPC 핸들러로 교체. **spawn·하트비트·상태 판정·live 차단 로직은 무변경.** §안전 완화책 이관 표 참조 |
| `frontend/src/components/DaemonControl.tsx` + `.module.css` | `gui/renderer/components/DaemonControl.tsx` + `.module.css` | 그대로. `fetch('/api/local/...')`를 `window.daemon.*()` 호출로 교체(1:1 매핑) |
| `frontend/src/hooks/useDaemon.ts` | `gui/renderer/hooks/useDaemon.ts` | fetch → `window.daemon.invoke()`. **폴링 5초 유지**(§아키텍처 결정 4 근거) |
| `engine/summary.mjs` | **이동 없음** — 그대로 참조 | 순수 함수. Electron main·웹·CLI 어느 쪽에서도 import 가능. 이관의 회귀 방어선 |
| `engine/daemon.mjs`의 하트비트(§B-2) · `spawn` 계약(§A-1) | **변경 0** | Electron main이 spawn 방식·인자·env를 기존과 동일하게 넘기면 데몬 코드 diff 0 |
| `state/daemon-status.json` 스키마(§B-2) · 실행 상태 판정 3분기(§B-3) · 응답 계약(§B-4) | 그대로 | JSON 페이로드는 HTTP→IPC 전송으로만 바뀐다 |

### B. 삭제 (웹에서)

| 파일 | 조치 |
|---|---|
| `frontend/devServer/localControl.ts` | **삭제.** Electron 이관 완료 후 |
| `frontend/devServer/` 디렉터리 | 비었으면 삭제 |
| `frontend/vite.config.ts`의 `localControlApi()` plugin import·등록 | **삭제** (2줄) |
| `frontend/src/components/DaemonControl.tsx` + `.module.css` | **이동**(삭제 후 `gui/`로) |
| `frontend/src/hooks/useDaemon.ts` | **이동**(삭제 후 `gui/`로) |
| `frontend/src/App.tsx`의 `<DaemonControl>` 렌더 | **삭제** |
| `frontend/src/App.tsx`의 라이브 오버레이 병합(useMemo ≈10줄) | **삭제 or 축소** — §C-2 확인 필요 |
| `frontend/src/App.tsx`의 드라이런 배너 판정 | **삭제**(웹 스냅샷은 S-3로 실거래만 배포) |
| `docs/ARCHITECTURE.md` §3의 `frontend/devServer/` 서브트리 | **삭제 후 `gui/` 서브트리로 교체** |

### C. 유지 (변화 없음)

- `frontend/api/quote.ts`, `frontend/api/*` 기타 함수 — Vercel 서버리스는 그대로
- `frontend/public/state/snapshot.json` — 장후 커밋 흐름 그대로
- 웹의 스냅샷 뷰(`ReportView`·`PositionsTable`·`FillLog`·`StockDetail` 등) — 데몬 오버레이만 제거되면 동작 그대로
- `engine/`·`scripts/` 전부 — GUI 이관과 무관

---

## 아키텍처 결정 (요청 항목 1~9)

### 1. Electron이 React를 어떻게 로드하나

**결정: (a) `vite build` 산출물을 파일에서 로드.**

- 빌드 명령: `cd gui/renderer && npx vite build` → `gui/renderer/dist/index.html` 생성
- Electron main: `mainWindow.loadFile('gui/renderer/dist/index.html')`
- dev 편의(HMR)는 이 스펙 범위 밖. 개인용 1대 · 렌더러 수정 빈도 낮음 · 재빌드 시간 짧음.
- **`electron-builder` 설정에 renderer dist 포함 필수.** 빌드 스크립트 순서: `vite build` → `electron-builder`.

### 2. 웹과 Electron이 React 코드를 어떻게 공유하나

**결정: (b) `DaemonControl` 계열을 `gui/`로 분리, 웹은 import 자체를 하지 않는다.**

근거 — 사다리 2번(이미 있나) + 3번(표준):
- (a) 조건부 import(같은 `frontend/src` 재사용)는 **웹 번들에 데몬 제어 코드가 dead branch로 남을 위험**이 있다. 방금 완성된 스펙 §A-2가 "배포본에 존재할 수 없음"을 3중으로 잠갔는데, 조건부 import는 트리셰이킹 신뢰에 의존해 그 원칙을 약화시킨다.
- (c) 완전 분리(`gui/src` vs `frontend/src` 각자 독립)는 스냅샷 렌더 컴포넌트(`ReportView` 등)를 복제하게 만든다. Electron 앱이 관측+제어 둘 다 하려면 **스냅샷 뷰가 필요**한데, 이를 두 벌 두면 표시 로직이 조용히 갈라진다(§B-5 원칙을 프론트에서 다시 어긴다).

**따라서:**
- **웹 전용:** `frontend/src/` — `DaemonControl`·`useDaemon`이 사라진 형태
- **Electron 전용:** `gui/renderer/src/` — 자체 `App.tsx`가 `frontend/src/`의 뷰 컴포넌트를 **상대경로 import**해 재사용 + `DaemonControl` 추가 렌더
- 공유되는 것은 파일 시스템 상의 컴포넌트 파일뿐(패키지·workspace 없음). Electron `vite.config.ts`의 `resolve.alias`로 `@shared` → `../../frontend/src`.
- **Electron 빌드에서만 `DaemonControl`이 트리에 들어간다.** 웹 빌드는 `gui/`를 절대 참조하지 않는다.

### 3. state 파일 경로를 어떻게 아나

**결정: 환경변수 `STOCK_REPO_ROOT` + 부재 시 최초 실행 다이얼로그 + 결과를 앱 `userData`에 저장.**

- **1순위:** `process.env.STOCK_REPO_ROOT` (사용자가 명시)
- **2순위:** `app.getPath('userData')/config.json`에 저장된 경로
- **3순위:** 최초 실행 시 `dialog.showOpenDialog({ properties: ['openDirectory'] })`로 선택 요청 → `config.json` 저장
- 경로 검증: 선택된 디렉터리에 `engine/daemon.mjs`가 존재해야 함(존재하지 않으면 재선택 요구)
- 하드코딩(`C:\code\Stock`) **금지** — 사용자 환경 이전·리네이밍에 취약, 다른 PC 재설치 불가

**`.env` 로드:**
- daemon spawn 시 인자로 `--env-file=${repoRoot}/.env` 그대로 전달 (기존 §A-1 계약 무변경)
- Electron main 자체는 `.env`를 로드할 필요 없음(제어 로직에서 `TRADING_MODE`만 확인하면 되고, 이건 spawn 후 자식이 처리)
- **live 사전 검사(§A-4)를 위해 Electron main이 `.env`를 read-only로 파싱해야 함** — `dotenv` 사용 or 수동 파싱(짧으면 수동). 이건 개발자 판단.

### 4. IPC 채널 설계

**결정: 3채널, 요청/응답 형태로 매핑.**

| 기존 HTTP | Electron IPC | 페이로드 |
|---|---|---|
| `GET /api/local/status` | `daemon:status` (invoke) | 응답: §B-4 그대로 |
| `POST /api/local/daemon/start` | `daemon:start` (invoke) | 요청 `{ dryRun: boolean }`, 응답 `{ pid, dryRun } \| { error }` |
| `POST /api/local/daemon/stop` | `daemon:stop` (invoke) | 응답 `{ stopped: true } \| { error }` |

- **`ipcMain.handle` + `ipcRenderer.invoke`** (비동기 요청/응답). Node의 표준 IPC, 별도 의존성 0.
- **`contextBridge`로 `window.daemon` 노출.** `preload.ts`가 안전한 API 표면만 열고 Node/`ipcRenderer` 원객체는 렌더러에 노출하지 않는다(§불변식 신규).
- **`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`** — Electron 보안 기본값 세 가지 모두 켠다.
- **preload 표면:**
  ```
  window.daemon = {
    status(): Promise<StatusResponse>,
    start(dryRun: boolean): Promise<StartResponse>,
    stop(): Promise<StopResponse>,
  }
  ```
- 렌더러에서 임의 채널명·페이로드로 IPC를 던질 경로가 없어야 한다(preload가 유일한 통로).

**폴링 vs push 결정: 폴링 유지(5초).**
근거: (a) 서버 push(하트비트 변경 시 IPC send)는 하트비트 파일 감시(`fs.watch`)를 추가해야 하고 Windows에서 `fs.watch` 신뢰성이 낮다. (b) 5초 폴링은 IPC라 네트워크 왕복이 없고 완전히 저비용. (c) 기존 훅 로직을 그대로 재사용해 회귀 위험 0. push 최적화는 요청되지 않았다(YAGNI).

### 5. 웹에서 삭제할 것 목록

§이관 대상 vs 삭제 대상 §B 표 그대로. **핵심 삭제 원칙:** `frontend/`에 데몬 관련 코드가 **한 줄도 남지 않아야 한다.** 검증은 `grep -r "daemon\|DaemonControl\|useDaemon\|localControl" frontend/src frontend/api frontend/vite.config.ts` = **0건**.

### 6. 후보 C(장중 스냅샷 갱신) 재판단 — **확인 필요**

방금 스펙이 후보 C를 인프라 추가 없이 해소했다는 기록(백로그 완료 이력)이 있다. Electron 이관 후 **웹 대시보드에서 장중 실시간 포지션 갱신이 사라진다면** 그 해소가 부분적으로 되돌아간다.

**세 가지 선택지 — 사용자 결정 필요:**

| 안 | 내용 | 영향 |
|---|---|---|
| **A. 웹 후퇴 (기본 제안)** | 웹은 순수 장후 스냅샷 뷰로 후퇴. 장중 관측은 Electron 앱에서만 | 후보 C가 백로그로 되돌아옴. 외출 중 웹 접속은 어제 데이터 |
| **B. 웹에도 라이브 오버레이 유지** | 별도 API가 필요 — Vercel 함수 or 정적 파일 갱신 방식. **비용·인프라 추가 필수**(제0원칙 승인 대상) | 후보 C 해소 유지. 하지만 이관의 취지(웹 = read-only)와 충돌 |
| **C. Electron이 스냅샷 파일을 정기적으로 git push** | 데몬 가동 중 15분마다 `state/snapshot.dryrun.json` 대신 `snapshot.json` 갱신·push → Vercel 재배포 | 개인 리포에 커밋 폭증. **S-3(드라이런 배포 금지)와 충돌.** 반려 후보 |

**기획자 권고: A(웹 후퇴).**
근거:
- 확정 결정 2 "웹 = read-only 관측 전용"은 라이브 오버레이가 없는 상태를 자연스럽게 함의한다.
- 사용자가 실제로 외출 중 스냅샷을 필요로 한다는 요청은 없었다(백로그 확인). 카톡이 실시간 알림을 담당한다.
- 후보 C는 백로그에 되돌리고, 실제 불편이 관측되면 그때 재판단한다.
- 이 선택을 스펙에 못박기 전 사용자 확인 요망.

### 7. 패키징·배포

**결정: `electron-builder` + NSIS installer (Windows only, x64).**

- 사다리 2번(사실상 표준): `electron-builder`.
- **NSIS installer** (`.exe`): 일반 사용자 워크플로우와 일치, 시작 메뉴 등록. Portable(unpacked directory)은 `.exe` 하나로 이동시키기 편하지만 사용자가 이미 개인 PC 1대 고정이라 이점 없음.
- 아이콘·이름은 개발자 판단(기본값 무방).
- **코드사이닝 없음** 확정 → 첫 실행 시 Windows SmartScreen 경고("게시자를 알 수 없음"). 사용자가 "추가 정보" → "실행"을 눌러 실행. 반복 실행 시에는 뜨지 않는다.
- **자동 업데이트 없음** 확정 → 개발자가 재빌드하면 사용자가 새 `.exe`를 수동 설치.

### 8. 비용 (제0원칙 점검)

| 항목 | 금액 | 승인 대상? |
|---|---|---|
| Electron 프레임워크 | 무료(MIT) | 아니오 |
| `electron-builder` | 무료(MIT) | 아니오 |
| Windows 코드사이닝 인증서 | $200~$500/년 | **반려 확정**(사용자 결정) |
| Vercel 사용 | 무변경 | 해당 없음 |
| LLM 호출 증감 | 0회/일 | 해당 없음 |
| KIS 호출 증감 | 0건/일(로컬 파일 읽기만) | 해당 없음 |
| 신규 유료 인프라 | 없음 | 해당 없음 |

**비용: 0원.**

### 9. 불변식 이관 — §안전 완화책 이관 표 참조

---

## IPC 계약 (엔드포인트 → IPC 매핑)

| 기존 HTTP | Electron IPC 채널 | 요청 | 응답 |
|---|---|---|---|
| `GET /api/local/status` | `daemon:status` | — | 기존 §B-4 응답 객체 그대로 |
| `POST /api/local/daemon/start` | `daemon:start` | `{ dryRun: boolean }` | `{ pid, dryRun }` \| `{ error, code: 409 }` |
| `POST /api/local/daemon/stop` | `daemon:stop` | — | `{ stopped: true }` \| `{ error, code: 409 }` |

**입력 검증:**
- `daemon:start`의 `dryRun`이 boolean이 아니면 **거부**(기존 400 대응). 기본값으로 메우지 않음.
- **채널명 whitelist**: preload가 3개만 노출. 그 외 채널은 존재하지 않음.

**에러 표현:**
- HTTP status code 대신 응답 객체의 `code` 필드로 구분(409·400·405 등). 렌더러의 표시 로직 회귀 최소화.

**호출 빈도:**
- `daemon:status` — 렌더러 훅이 5초 주기로 호출
- `daemon:start`·`daemon:stop` — 사용자 버튼 조작 시(수 초에 1회 미만)

---

## 파일 트리

### Before (현재)

```
Stock/
├── engine/
├── scripts/
├── state/
├── logs/
├── frontend/
│   ├── src/
│   │   ├── App.tsx                              # DaemonControl 렌더 + 라이브 오버레이 병합
│   │   ├── components/DaemonControl.tsx         # 삭제 대상
│   │   ├── components/DaemonControl.module.css  # 삭제 대상
│   │   └── hooks/useDaemon.ts                   # 삭제 대상
│   ├── devServer/localControl.ts                # 삭제 대상 (433줄)
│   ├── vite.config.ts                           # localControlApi() 등록 제거
│   └── ...
└── docs/
```

### After (이관 완료 후)

```
Stock/
├── engine/                                       # 무변경
├── scripts/                                      # 무변경
├── state/                                        # 무변경 (daemon-status.json 여전히 데몬이 쓴다)
├── logs/                                         # 무변경
├── frontend/
│   ├── src/
│   │   ├── App.tsx                              # DaemonControl·오버레이 제거
│   │   ├── components/                          # DaemonControl.* 삭제됨
│   │   └── hooks/                               # useDaemon.ts 삭제됨
│   ├── vite.config.ts                           # localControlApi() 등록 제거
│   └── ... (기타 뷰 컴포넌트 무변경)
├── gui/                                          # 신규 최상위
│   ├── main/
│   │   ├── index.ts                             # Electron 앱 진입
│   │   ├── daemonControl.ts                     # 구 localControl.ts 이관 (spawn·하트비트·상태 판정)
│   │   ├── config.ts                            # repoRoot 결정 (env → userData → 다이얼로그)
│   │   └── preload.ts                           # contextBridge로 window.daemon 노출
│   ├── renderer/
│   │   ├── index.html
│   │   ├── src/
│   │   │   ├── App.tsx                          # 자체 App - frontend/src 뷰 재사용 + DaemonControl 추가
│   │   │   ├── components/DaemonControl.tsx     # 이관됨
│   │   │   ├── components/DaemonControl.module.css
│   │   │   └── hooks/useDaemon.ts               # fetch → window.daemon.invoke()
│   │   ├── vite.config.ts                       # resolve.alias '@shared' → '../../frontend/src'
│   │   └── tsconfig.json
│   ├── package.json                             # electron·electron-builder·react 재사용 devDep
│   ├── electron-builder.yml
│   └── tsconfig.json
└── docs/
```

**신규 파일 상한: 9개 이내** (main 4 + renderer 5 + 빌드 설정 몇 개). 이관 파일 3개(`DaemonControl.*` 2개 + `useDaemon.ts`)는 신규가 아니라 이동으로 카운트.

**폐기 파일 명시:**
- **즉시 삭제:** `frontend/devServer/localControl.ts`, `frontend/src/components/DaemonControl.tsx`+`.module.css`, `frontend/src/hooks/useDaemon.ts` (Electron 앱이 첫 정상 기동 확인된 후 같은 커밋에서)
- **동일 커밋에서 정리:** `frontend/vite.config.ts`의 plugin 등록 2줄, `frontend/src/App.tsx`의 관련 라인들
- **비었으면 삭제:** `frontend/devServer/` 디렉터리

---

## 안전 완화책 이관 표 (기존 §A → Electron)

| 기존 조항 | Electron에서 | 근거 |
|---|---|---|
| **A-1 spawn 계약** | **유효 · 무변경** | 데몬 기동 방식은 동일. Electron main이 `process.execPath`·인자·env·`detached:true`·`unref()`를 그대로 수행 |
| **A-2 배포본 유출 3중 방어** | **개념 변형 · 여전히 유효** | Vercel에는 데몬 코드가 물리적으로 존재하지 않음(별 리포지토리·별 빌드). §검증에서 grep 검증. `apply:'serve'`·`frontend/api/` 규칙은 자동으로 만족(제어 코드가 아예 없음) |
| **A-3 loopback + Host + Origin + CSRF 헤더 (4중)** | **3개 폐기, 1개 새 형태로** | IPC는 격리된 채널(같은 프로세스 트리, 외부 네트워크 접근 불가). loopback·Host·Origin 검사 불필요. CSRF의 개념적 대체는 **preload 표면 whitelist**(§신규 불변식) |
| **A-4 live 기동 2중 차단** | **유효 · 무변경** | Electron main도 사전 검사(loadEnv + process.env) + spawn env 명시. 방식만 vite loadEnv에서 수동 파싱(or `dotenv`)으로 |
| **A-5 제어 서버는 state/에 쓰지 않음** | **유효 · 강화** | Electron main도 `state/`에 쓰지 않음. `userData/config.json`(repoRoot 저장)은 앱 설정이지 상태 아님 |
| **A-6 자식 출력 파일 리디렉션** | **유효 · 무변경** | 파이프 금지, `logs/daemon-YYYY-MM-DD.log`에 append. Electron 프로세스가 죽어도 데몬은 계속 로그 씀 |
| **A-7 detached + unref** | **유효 · 무변경** | Electron 앱 종료 후에도 데몬 지속. "고아 데몬" 관리 방식 동일 |
| **A-8 vite root 경로 계산** | **폐기** | vite 번들 임시 파일 문제가 사라짐(Electron main은 정상 Node 실행). `import.meta.url` or `app.getAppPath()`로 계산 |

**신규 안전 조항 (Electron 특유):**

| # | 규칙 | 이유 |
|---|---|---|
| **E-1** | `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` | 렌더러가 임의 shell 명령·파일 시스템 접근 불가 |
| **E-2** | preload는 `window.daemon` 3개 함수만 노출. `ipcRenderer` 원객체·`fs`·`child_process` 절대 노출 금지 | 렌더러 코드 사고·XSS(만에 하나)가 시스템 명령으로 번지지 않게 |
| **E-3** | `mainWindow.loadFile()`만 사용, `loadURL('http://...')` 금지 | 외부 페이지가 IPC 채널에 접근할 경로 원천 차단 |
| **E-4** | `webContents.setWindowOpenHandler`로 새 창 요청 `deny` | 외부 링크가 앱 창으로 열려 IPC 접근하는 경로 차단 |
| **E-5** | CSP 헤더 설정 (`default-src 'self'`, `script-src 'self'` 등) | 렌더러 페이지의 외부 리소스 로드 차단 |

---

## 불변식

### 데몬 계약 (기존 · 무변경)
- 데몬은 `spawn`으로만 기동한다. Electron main 어디에도 `engine/daemon.mjs` import 없음
- Electron에서 `TRADING_MODE=live` 데몬은 어떤 경로로도 기동되지 않는다
- Electron은 자신이 spawn한 자식만 정지한다 (owner === 'gui'만)
- 하트비트 쓰기 실패가 틱을 중단시키지 않는다 (`engine/daemon.mjs` 무변경)
- 리스크 판정 로직 무변경 — `engine/risk.mjs`·`executor.mjs` diff 0

### state 격리 (기존 · 무변경)
- Electron main은 `state/`에 쓰지 않는다
- KIS 호출 증감 0건 (모든 조회는 로컬 파일)
- 드라이런 포지션은 배지 없이 표시되지 않는다

### Electron 특유 (신규)
- **렌더러 프로세스는 `contextIsolation`·`nodeIntegration:false`·`sandbox:true`로 격리된다**
- **preload가 유일한 main↔renderer 통로다** (`window.daemon` 3개 함수만)
- **외부 URL 로드 금지** — `loadFile`만
- **웹 대시보드 코드베이스에 데몬 제어 관련 코드가 0줄이다** (`grep` 검증)

### 폐기된 불변식 (IPC 전환으로 원리적으로 불필요)
- ~~loopback 바인딩 검증~~ (IPC는 네트워크 없음)
- ~~Host 헤더 DNS 리바인딩 차단~~ (헤더 없음)
- ~~Origin 헤더 검증~~ (헤더 없음)
- ~~`X-Local-Control` CSRF 헤더~~ (외부 요청 경로 없음)

---

## 토큰·비용 영향

- **LLM 호출 증감: +0회/일.** 순수 이관, 새 판단 경로 없음.
- **비용 증감: 0원.** Electron·electron-builder 무료, 코드사이닝 없음, 신규 인프라 없음, Vercel 사용 무변경, KIS 호출 무변경.
- **디스크:** Electron 앱 설치본 ~150MB(Chromium 포함). 개인 PC 1대라 무시 가능.
- **리포 크기:** `gui/` 신규 소스 ~500줄 예상. `frontend/`에서 삭제되는 것과 상쇄해 실증분 미미.

---

## 검증 절차

### 1. Electron 앱 기본 동작
- `npm run electron:dev`(또는 개발자가 정하는 명령)로 앱 실행 → 창이 뜨고 `DaemonControl` 패널이 표시된다
- `window.daemon`이 렌더러 devtools 콘솔에서 확인 가능, `Object.keys(window.daemon)` = `['status', 'start', 'stop']`
- `window.require`·`window.process`·`window.ipcRenderer` 모두 `undefined` (contextIsolation·nodeIntegration 검증)

### 2. IPC 계약 검증
- `window.daemon.status()` 호출 → 기존 §B-4 응답 스키마 그대로 반환
- `window.daemon.start(true)` 호출 → 데몬 spawn, `state/daemon-status.json`에 `dryRun:true` 기록
- `window.daemon.start('true')`(문자열) → 거부 응답. 기본값으로 메우지 않음
- `window.daemon.stop()` 호출 → owner==='gui'만 정지, 그 외 409

### 3. 데몬 계약 무변경
- Electron이 spawn한 데몬의 `logs/daemon-YYYY-MM-DD.log` 첫 줄과 CLI로 기동한 로그 첫 줄 비교 → **동일한 초기화 시퀀스**
- `state/positions.json` md5가 드라이런 기동 전후 무변경 (S-1 격리 유지)
- `engine/daemon.mjs` git diff = **0줄**

### 4. live 차단 (2중 방어)
- `.env`에 `TRADING_MODE=live` 임시 설정 → 앱이 `startBlocked` 표시, 두 기동 버튼 비활성, `daemon:start` 호출은 409
- `.env`에 `paper`로 원복 → 정상 기동

### 5. 정합성 3+1 경로 (기존 §검증 8 재적용)
- (a) **CLI로 데몬 기동** → Electron 앱이 `외부 기동` 표시, 정지 버튼 비활성 + `Stop-Process` 안내
- (b) **CLI에서 Ctrl+C** → 앱이 5초 내 `정지`로 전환
- (c) **Electron이 기동한 데몬을 CLI에서 강제 종료** → `lastExit`·로그에 종료 사유
- (d) **Electron 앱 재시작 후 데몬 생존** — dev 재시작 대체 시나리오. 앱 종료 → 재실행 → 데몬이 살아 있고 `외부 기동`으로 잡힌다(§A-7 동작 검증)

### 6. 웹 대시보드 유출 0건 검증
- `grep -r "daemon\|DaemonControl\|useDaemon\|localControl" frontend/src frontend/api frontend/vite.config.ts` = **0건**
- `frontend/devServer/` 디렉터리 존재하지 않음
- Vercel 배포 URL에서 데몬 관련 UI 미표시(자연스러운 결과 — 컴포넌트가 없음)
- 배포 URL에서 `/api/local/status` 요청 → **404** (엔드포인트 없음)

### 7. 웹 대시보드 회귀 검증
- Vercel 배포본이 이관 전과 동일한 스냅샷 뷰를 표시한다(포지션·체결·관심종목 카드)
- 드라이런 배너가 표시되지 않는다(S-3 이후 실거래 스냅샷만 배포되므로 자연)
- `npx tsc -p frontend --noEmit` → 오류 0

### 8. Electron 빌드
- `npm run electron:build`(개발자 결정) → `dist/*.exe` 생성
- 다른 폴더로 옮겨 실행 → 정상 기동
- 최초 실행 시 repoRoot 선택 다이얼로그 → 유효 경로 선택 → `userData/config.json` 저장 확인
- 2회차 실행 → 다이얼로그 뜨지 않고 저장된 경로 사용

### 9. 회귀 방어
- `node scripts/test-gate.mjs` → **기존 55건 전건 통과** (이관은 프론트+새 프로세스만 건드림)
- `npx tsc -p gui --noEmit` → 오류 0

---

## 리뷰 관점 (code-reviewer)

- **`live:`** — `engine/risk.mjs`·`executor.mjs`·`daemon.mjs` diff = 0인가. Electron이 `TRADING_MODE=live` 데몬을 띄울 경로가 하나라도 있는가
- **`order:`** — 데몬 기동이 `spawn`인가(main 코드 어디에도 `import('.../daemon.mjs')` 없음). preload가 임의 명령 실행 경로를 열지 않는가
- **`secret:`** — IPC 응답에 앱키·계좌번호·잔고 절대액이 실리지 않는가. `.env` 원문이 렌더러로 넘어가지 않는가
- **`race:`** — Electron main이 `state/`에 쓰지 않는가. spawn 중복 방지 게이트(기존 §B-3 로직)가 그대로인가
- **`atomic:`** — 하트비트는 여전히 `writeJSON`(tmp→rename)인가(데몬 무변경이므로 자동 만족)
- **`bug:`** — preload 함수 시그니처와 main 핸들러 시그니처가 일치하는가. 렌더러의 fetch→IPC 교체 시 응답 스키마 파싱 회귀 없는가
- **`guess:`** — Electron 보안 옵션(sandbox·contextIsolation) 기본값을 문서로 확인하고 명시했는가
- **`yagni:`/`shrink:`** — 신규 파일 9개 이내인가. React·electron 외 새 의존성이 들어오지 않았는가(`electron-updater`·`electron-log`·`electron-store` 등 통합 유혹)
- **Electron 특유:**
  - **preload 표면 whitelist:** `window.daemon` 3개 함수만 노출. `ipcRenderer`·`fs`·`child_process` 절대 노출 금지
  - **`nodeIntegration: true` 설정이 존재하는가** — 있으면 차단
  - **`loadURL('http://...')` 사용처가 있는가** — 있으면 차단
  - **`webSecurity: false` 있는가** — 있으면 차단
  - CSP 헤더가 설정되었는가

**§안전 완화책 이관 표의 유효 항목들과 신규 E-1~E-5는 `yagni:`/`shrink:` 대상이 아니다.**

---

## 잔여 리스크·백로그로 미룰 것

### 리스크
- **첫 실행 SmartScreen 경고.** 사용자가 "추가 정보 → 실행" 클릭. 반복 실행 시에는 안 뜸.
- **자동 업데이트 없음.** 새 버전 배포 시 사용자에게 새 `.exe`를 직접 전달·설치해야 함.
- **웹 대시보드 장중 데이터 후퇴 (§C-2 A안 채택 시).** 외출 중 웹 접속은 어제 스냅샷. 카톡 알림이 실시간성 담당.
- **하트비트 파일이 모드 공유** (기존과 동일) — §C-4 안내는 마지막 세션 기준.

### 백로그로 미룰 것
- **후보 C 재개** (§C-2 A안 채택 시). 웹 라이브 오버레이가 실제 필요해지면 그때 판단.
- **후보 E-1**(rollover-lines 동시 쓰기 근본 수정) — 이관과 무관, 여전히 열려 있음.
- **후보 F**(무감시 포지션 지속 시간 제한) — 이관과 무관, live 전환 시 함께 판단.
- **macOS/Linux 빌드** — 사용자 환경이 확장되면.
- **push 기반 IPC**(fs.watch 신뢰성 개선 시). 폴링으로 실제 병목 관측되면.

---

## 배정

| 작업 | 담당 |
|---|---|
| Electron 앱 스캐폴딩(main·preload·renderer 진입) · `daemonControl.ts` 이관 · IPC 핸들러 · repoRoot 결정 로직 · live 사전 검사 · electron-builder 설정 | **trading-engineer** |
| 렌더러 App.tsx (스냅샷 뷰 재사용 + DaemonControl) · `useDaemon.ts` IPC 전환 · CSS/테마 이관 · 웹 App.tsx에서 데몬 관련 삭제 | **dashboard-designer** |
| `frontend/`의 데몬 관련 파일 삭제 · vite.config.ts 정리 · `docs/ARCHITECTURE.md` §3 트리 갱신 | **trading-engineer** (같은 커밋으로 묶기 위해) |
| 구현 리뷰 (§리뷰 관점 전부) | **code-reviewer** |
| 커밋·배포 (**사용자 요청 시에만**) | **git-release-manager** |

**개발 세션 지침 (다음 세션이 열어야 할 파일 상한 = 5~7개):**
- 세션 1(스캐폴딩): `gui/package.json`, `gui/main/index.ts`, `gui/main/preload.ts`, `gui/main/config.ts`, `gui/renderer/vite.config.ts`, `gui/renderer/index.html`, `gui/electron-builder.yml`
- 세션 2(제어 로직 이관): `gui/main/daemonControl.ts`(기존 `frontend/devServer/localControl.ts` 참조), `gui/renderer/src/hooks/useDaemon.ts`, `gui/renderer/src/components/DaemonControl.tsx`, `gui/renderer/src/App.tsx`
- 세션 3(웹 정리): `frontend/src/App.tsx`, `frontend/vite.config.ts`, `frontend/devServer/` 삭제, `frontend/src/components/DaemonControl.*` 삭제, `frontend/src/hooks/useDaemon.ts` 삭제, `docs/ARCHITECTURE.md` §3

각 세션 종료 후 커밋(리뷰 후) — 하나의 거대 세션 반대(CLAUDE.md 개발 세션 예산).

---

## 승인 요청 시 사용자 확인 사항

1. **§C-2 (후보 C 재판단):** A안(웹 후퇴)이 맞는가? B안(웹에 라이브 유지)을 원하면 별도 인프라 비용·범위가 커진다.
2. **§7 배포 형태:** NSIS installer(.exe)인가 Portable(폴더)인가? 기획자 권고는 NSIS.
3. **§3 repoRoot 결정 방식:** env → userData → 다이얼로그 3단 폴백이 맞는가? 하드코딩 원할 경우 사유 요청.

승인 시 `CLAUDE.md` 최상단 진행 링크를 이 문서로 교체한다. **오늘은 스펙 문서만.**

---

*본 문서의 모든 산출물은 정보 제공 목적이며 투자 자문이 아니다. 모의투자 성과는 실거래를 보장하지 않는다.*
