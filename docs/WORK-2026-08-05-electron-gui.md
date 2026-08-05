# 스펙: 데몬 제어 GUI를 Electron 데스크톱 앱으로 이관 + 웹 스냅샷 온디맨드 푸시

**상태: 결정 완료 · 구현 착수 가능** · **작성:** 2026-08-05 · **개정:** 2026-08-05(사용자 결정 3건 반영 + 웹 푸시 신규 절) · **기획:** trading-planner

---

## 목적

데몬 제어·장중 실시간 관측을 **개인용 Electron 데스크톱 앱**으로 옮기고, 웹 대시보드(Vercel)는 데몬 제어 코드가 물리적으로 사라진 **read-only 관측 전용**으로 남긴다. 웹의 스냅샷은 **Electron이 밀어올린다**(수동 버튼 + 장전·장후 자동 2회).

HTTP 미들웨어를 IPC로 바꾸면 CSRF·CORS·loopback 방어 대부분이 원리적으로 불필요해지고, 대시보드 실행이 `npm run dev` 없이 `.exe` 더블클릭 하나로 끝난다.

## 확정 결정 (사용자, 재논의 대상 아님)

1. **런타임 = Electron.** Tauri·PWA 반려.
2. **웹 대시보드(Vercel) 유지 + 데몬 제어 코드 완전 제거.** 웹은 스냅샷 관측 전용. Vercel 배포를 폐기하지 않는다.
3. **웹의 데몬 컨트롤러는 "숨김"이 아니라 "물리적 제거".** 조건부 렌더·플래그·dead branch 금지. `grep` 0건이 완료 조건(§5·§검증 6).
4. **웹 갱신은 Electron이 밀어올린다 (신규 기능).** 트리거 3종 — (a) 사용자가 "웹 갱신" 버튼 클릭, (b) 장 시작 전 자동 1회, (c) 장 마감 후 자동 1회. → §웹 스냅샷 푸시
5. **배포 = NSIS installer** (§7). 개인용 1대, 코드사이닝·자동 업데이트 없음.
6. **repoRoot = 3단 폴백** (§3). 검증 조건은 `engine/daemon.mjs` **+ `.git`(디렉터리 또는 워크트리·서브모듈의 파일)** 동시 존재.
7. **렌더러는 `frontend/src`의 뷰 컴포넌트를 `@shared` alias로 재사용한다** (§2).

## 범위 밖 (스펙에 넣지 않는다 = 만들지 않는다)

| 항목 | 이유 |
|---|---|
| 자동 업데이트(`electron-updater`) | 개인용 1대, 수동 재빌드로 충분. 업데이트 서버 인프라 필요 |
| Windows 코드사이닝 | 인증서 $200~$500/년 — **비용 반려 확정**(제0원칙). SmartScreen 첫 실행 경고는 감수 |
| 다중 사용자·계정 | 개인용 1대 전제. 사용자 전환 UI 없음 |
| 클라우드 동기화·원격 접근 | 로컬 전용이 설계 전제. 외출 중 즉시성은 카톡이 담당 |
| 모바일(Android/iOS) | Electron 대상 밖. 모바일 관측은 웹 대시보드로 |
| macOS/Linux 빌드 | 사용자 환경은 Windows 11 단일. 크로스빌드 시간 낭비 |
| 앱 내 장전 브리핑 실행 버튼 | LLM 토큰 예산 위협(제1원칙) |
| **앱 내 `rollover-lines` 실행 버튼** | **후보 E-1 재현.** `rollover-lines`는 `positions.json`을 read-modify-write 한다 — 데몬 가동 중 실행하면 재배치가 유실되거나 데몬 쓰기를 덮는다. **W-5로 불변식화** |
| ~~앱 내 `settle-day` 실행 버튼~~ | **범위 안으로 이동.** `scripts/settle-day.mjs`는 **상태 파일에 한 바이트도 쓰지 않는다** — `positions.json`·`trades.jsonl`·`regime.json`·`plan-*.json`을 읽기만 하고 `writeJSON`은 265행의 스냅샷 저장 1회뿐이다. E-1 위험은 `rollover-lines`에만 있고 `settle-day`에는 없다. → §웹 스냅샷 푸시 |
| 앱 내 로그 파일 뷰어·검색·필터 | 최근 60줄로 충분 |
| dev 편의(HMR·리액트 개발 도구) 통합 | 개발 세션에는 여전히 `npm run dev`가 가능. Electron dev-serve 모드는 만들지 않는다 |
| 웹 대시보드의 **상시 라이브** 포지션 갱신 | 웹은 **푸시 시점의 스냅샷**을 본다. 상시 라이브는 인프라 추가가 필요해 반려(§6) |
| git 래퍼 라이브러리(`simple-git` 등) | `child_process` + git CLI로 충분. 사다리 4번(플랫폼 기능) |

---

## 이관 대상 vs 삭제 대상

[`WORK-2026-08-05-daemon-gui.md`](WORK-2026-08-05-daemon-gui.md) 산출물의 재배치 지도다. **재발명 금지.**

### A. 재사용 (거의 그대로 이관)

| 파일 | 이관 위치 | 변경 |
|---|---|---|
| `frontend/devServer/localControl.ts` (433줄) | `gui/main/daemonControl.ts` | HTTP 미들웨어 껍데기를 IPC 핸들러로 교체. **spawn·하트비트·상태 판정·live 차단 로직은 무변경.** §안전 완화책 이관 표 참조 |
| `frontend/src/components/DaemonControl.tsx` + `.module.css` | `gui/renderer/src/components/DaemonControl.tsx` + `.module.css` | 그대로. `fetch('/api/local/...')`를 `window.daemon.*()` 호출로 교체(1:1 매핑) |
| `frontend/src/hooks/useDaemon.ts` | `gui/renderer/src/hooks/useDaemon.ts` | fetch → `window.daemon.*()`. **폴링 5초 유지**(§4 근거) |
| `engine/summary.mjs` | **이동 없음** — 그대로 참조 | 순수 함수. Electron main·웹·CLI·`settle-day` 어느 쪽에서도 import 가능. **이관의 회귀 방어선이자 화면↔스냅샷 정합성의 근거** |
| `scripts/settle-day.mjs` | **이동·수정 없음** — `spawn`으로 호출만 | 스냅샷 생성 코드를 새로 만들지 않는다(§웹 스냅샷 푸시) |
| `engine/calendar.mjs`의 `isTradingDay()` | **이동·수정 없음** — import만 | 자동 트리거의 휴장일 판정에 재사용 |
| `engine/daemon.mjs`의 하트비트(§B-2) · `spawn` 계약(§A-1) | **변경 0** | Electron main이 spawn 방식·인자·env를 기존과 동일하게 넘기면 데몬 코드 diff 0 |
| `state/daemon-status.json` 스키마(§B-2) · 실행 상태 판정 3분기(§B-3) · 응답 계약(§B-4) | 그대로 | JSON 페이로드는 HTTP→IPC 전송으로만 바뀐다 |

### B. 삭제 (웹에서) — **숨김이 아니라 물리적 제거**

| 파일 | 조치 |
|---|---|
| `frontend/devServer/localControl.ts` | **삭제.** Electron 이관 완료 후 |
| `frontend/devServer/` 디렉터리 | 비었으면 삭제 |
| `frontend/vite.config.ts`의 `localControlApi()` plugin import·등록 | **삭제** (2줄) |
| `frontend/src/components/DaemonControl.tsx` + `.module.css` | **이동**(삭제 후 `gui/`로) |
| `frontend/src/hooks/useDaemon.ts` | **이동**(삭제 후 `gui/`로) |
| `frontend/src/App.tsx`의 `<DaemonControl>` 렌더 | **삭제** |
| `frontend/src/App.tsx`의 라이브 오버레이 병합(useMemo ≈10줄) | **삭제** (§6 확정 — 웹은 푸시된 스냅샷만 렌더한다) |
| `frontend/src/App.tsx`의 드라이런 배너 판정 | **삭제**(S-3로 실거래 스냅샷만 배포되고, W-2가 드라이런 중 푸시를 막는다) |
| `docs/ARCHITECTURE.md` §3의 `frontend/devServer/` 서브트리 | **삭제 후 `gui/` 서브트리로 교체** |

**조건부 렌더·env 플래그·`if (import.meta.env.DEV)` 로 남기는 것을 금지한다.** 파일과 라인을 지운다.

### C. 유지 (변화 없음)

- `frontend/api/quote.ts`, `frontend/api/*` 기타 함수 — Vercel 서버리스는 그대로
- `frontend/public/state/snapshot.json` — **경로·스키마 무변경.** 갱신 주체만 "장후 수동"에서 "Electron 푸시"로 늘어난다
- 웹의 스냅샷 뷰(`ReportView`·`PositionsTable`·`FillLog`·`StockDetail` 등) — 데몬 오버레이만 제거되면 동작 그대로
- `engine/`·`scripts/` 전부 — GUI 이관과 무관, **diff 0**

---

## 아키텍처 결정

### 1. Electron이 React를 어떻게 로드하나

**결정: `vite build` 산출물을 파일에서 로드.**

- 빌드 명령: `cd gui/renderer && npx vite build` → `gui/renderer/dist/index.html` 생성
- Electron main: `mainWindow.loadFile('gui/renderer/dist/index.html')`
- dev 편의(HMR)는 범위 밖. 개인용 1대 · 렌더러 수정 빈도 낮음 · 재빌드 시간 짧음
- **`electron-builder` 설정에 renderer dist 포함 필수.** 빌드 순서: `vite build` → `electron-builder`

### 2. 웹과 Electron이 React 코드를 어떻게 공유하나

**결정: `DaemonControl` 계열을 `gui/`로 분리, 웹은 import 자체를 하지 않는다. 뷰 컴포넌트는 `@shared` alias로 재사용.**

근거 — 사다리 2번(이미 있나) + 3번(표준):
- 조건부 import(같은 `frontend/src` 재사용)는 **웹 번들에 데몬 제어 코드가 dead branch로 남을 위험**이 있다. 확정 결정 3(물리적 제거)과 정면 충돌한다.
- 완전 분리(`gui/src` vs `frontend/src` 각자 독립)는 스냅샷 렌더 컴포넌트(`ReportView` 등)를 복제하게 만든다. 두 벌 두면 표시 로직이 조용히 갈라진다(§B-5 원칙을 프론트에서 다시 어긴다).

**따라서:**
- **웹 전용:** `frontend/src/` — `DaemonControl`·`useDaemon`이 사라진 형태
- **Electron 전용:** `gui/renderer/src/` — 자체 `App.tsx`가 `frontend/src/`의 뷰 컴포넌트를 **`@shared` alias로 import**해 재사용 + `DaemonControl`·웹 푸시 패널 추가 렌더
- 공유되는 것은 파일 시스템 상의 컴포넌트 파일뿐(패키지·workspace 없음). Electron `vite.config.ts`의 `resolve.alias`로 `@shared` → `../../frontend/src`
- **Electron 빌드에서만 `DaemonControl`이 트리에 들어간다.** 웹 빌드는 `gui/`를 절대 참조하지 않는다(단방향 의존: `gui/` → `frontend/`, 역방향 금지)

### 3. state 파일 경로를 어떻게 아나

**결정: 3단 폴백 — 환경변수 → `userData/config.json` → 최초 실행 다이얼로그.**

- **1순위:** `process.env.STOCK_REPO_ROOT` (사용자가 명시)
- **2순위:** `app.getPath('userData')/config.json`에 저장된 경로
- **3순위:** 최초 실행 시 `dialog.showOpenDialog({ properties: ['openDirectory'] })`로 선택 요청 → `config.json` 저장
- **경로 검증(강화):** 선택된 디렉터리에 **`engine/daemon.mjs` 파일과 `.git`이 모두 존재**해야 한다. 하나라도 없으면 사유를 표시하고 재선택 요구.
  - **`.git`은 디렉터리 여부를 따지지 않고 존재만 확인한다** — 워크트리·서브모듈에서는 `.git`이 파일이며, 이 경우에도 git이 부모로 올라가지 않으므로 아래 목적을 똑같이 만족한다.
  - `.git`을 요구하는 이유: 웹 푸시가 `git add`·`commit`·`push`를 수행한다. 리포 루트가 아닌 디렉터리에서 git 명령을 돌리면 **상위 디렉터리의 다른 리포를 건드릴 수 있다**(git은 부모로 올라가며 `.git`을 찾는다). 이건 W-1의 전제 조건이다.
  - 1·2순위로 얻은 경로도 **같은 검증을 통과해야 한다.** 통과 못 하면 3순위로 폴백한다(env가 틀렸다고 조용히 진행하지 않는다).
- 하드코딩(`C:\code\Stock`) **금지** — 환경 이전·리네이밍에 취약, 다른 PC 재설치 불가

**`.env` 로드:**
- daemon spawn 시 인자로 `--env-file=${repoRoot}/.env` 그대로 전달 (기존 §A-1 계약 무변경)
- **live 사전 검사(§A-4)를 위해 Electron main이 `.env`를 read-only로 파싱해야 함** — 수동 파싱(짧으면) or `dotenv`. 개발자 판단. **파싱 결과를 렌더러로 넘기지 않는다**(§리뷰 `secret:`)

### 4. IPC 채널 설계

**결정: 6채널(데몬 3 + 웹 2 + 스냅샷 읽기 1), 요청/응답 형태로 매핑.**

| 기존 HTTP | Electron IPC | 페이로드 |
|---|---|---|
| `GET /api/local/status` | `daemon:status` (invoke) | 응답: §B-4 그대로 |
| `POST /api/local/daemon/start` | `daemon:start` (invoke) | 요청 `{ dryRun: boolean }`, 응답 `{ pid, dryRun } \| { error }` |
| `POST /api/local/daemon/stop` | `daemon:stop` (invoke) | 응답 `{ stopped: true } \| { error }` |
| (신규) | `web:push` (invoke) | 요청 없음, 응답 §웹 스냅샷 푸시 §응답 계약 |
| (신규) | `web:pushStatus` (invoke) | 응답 `{ running, lastPushAt, lastResult, staleToday }` |
| (신규, 세션 2 리뷰 확정) | `state:snapshot` (invoke) | 요청 없음, 응답 `frontend/public/state/snapshot.json` 파싱 결과 \| `null`(부재) |

`state:snapshot`이 필요한 이유: 렌더러는 `loadFile()`로 **빌드 산출물**을 연다. 스냅샷을 번들에 복사하면
장후 정산·웹 푸시로 파일이 갱신돼도 화면이 빌드 시점에 고정된다(국면·관심종목·체결·주문이 정지 화면).
main이 repoRoot 기준으로 매 호출 다시 읽는다 — 설치본·asar에서도 동일하게 동작한다.
`gui/renderer/vite.config.ts`는 `publicDir` 복사분 중 `state/`만 빌드 후 제거한다(favicon·icons는 유지).

- **`ipcMain.handle` + `ipcRenderer.invoke`** (비동기 요청/응답). 별도 의존성 0
- **`contextBridge`로 `window.daemon`·`window.web`·`window.snapshot` 노출.** preload가 안전한 API 표면만 열고 `ipcRenderer` 원객체는 렌더러에 노출하지 않는다
- **`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`**
- **preload 표면(전체):**
  ```
  window.daemon   = { status(), start(dryRun: boolean), stop() }
  window.web      = { push(), pushStatus() }
  window.snapshot = { read() }
  ```
- **채널명 whitelist:** 위 6개 외 경로는 존재하지 않는다. 렌더러가 임의 채널명·페이로드로 IPC를 던질 수 없다

**폴링 vs push 결정: 폴링 유지(5초).**
근거: (a) 서버 push(하트비트 변경 시 IPC send)는 `fs.watch`를 추가해야 하고 Windows에서 신뢰성이 낮다. (b) 5초 폴링은 IPC라 네트워크 왕복이 없고 저비용. (c) 기존 훅 로직 재사용으로 회귀 위험 0. push 최적화는 요청되지 않았다(YAGNI).

### 5. 웹에서 삭제할 것 목록

§이관 대상 vs 삭제 대상 §B 표 그대로. **핵심 원칙: `frontend/`에 데몬 관련 코드가 한 줄도 남지 않는다.** 숨김·플래그·조건부 렌더가 아니라 **파일·라인 삭제**다.

검증: `grep -r "daemon\|DaemonControl\|useDaemon\|localControl" frontend/src frontend/api frontend/vite.config.ts` = **0건**

### 6. 후보 C(장중 스냅샷 갱신) — **해소됨. A안도 B안도 C안도 아니다.**

**결정: 온디맨드 푸시 — 수동 버튼 + 장전·장후 자동 2회.** 웹은 상시 라이브가 아니라 **푸시 시점의 스냅샷**을 보여준다. **인프라 추가 0, 비용 0원. 후보 C는 백로그로 되돌아가지 않는다.**

| 안 | 내용 | 판정 |
|---|---|---|
| A. 웹 후퇴 | 웹은 장후 스냅샷 전용. 장중 관측은 Electron만 | **미채택.** 후보 C가 백로그로 되돌아가는 것을 사용자가 원하지 않음 |
| B. 웹에 라이브 오버레이 유지 | 별도 API·Blob·Redis 등 필요 | **미채택.** 제0원칙 승인 대상이고 웹=read-only 취지와 충돌 |
| C. 정기 자동 git push (15분 주기) | 데몬 가동 중 주기적으로 스냅샷 push | **반려 유지.** 커밋 폭증 + S-3 충돌 |
| **D. 온디맨드 푸시 (채택)** | 수동 버튼 + 08:50·15:45 자동 2회. `settle-day` spawn → 스냅샷 갱신 → 단일 파일 commit·push | **채택.** 인프라 0, 비용 0원 |

**C안 반려 사유가 D안에는 적용되지 않는 이유 (리뷰어 확인용):**

| C안 반려 사유 | D안에서 |
|---|---|
| **커밋 폭증** — 15분 주기면 장중 26건/일 | **하루 2~5건.** 자동 2회 + 사용자 수동 클릭 0~3회. 사용자 수용 확인됨 |
| **S-3 충돌** — 드라이런 스냅샷이 배포 경로에 실릴 위험 | **충돌 없음.** `--dry-run` **없이** `settle-day`를 부르므로 산출물은 항상 `frontend/public/state/snapshot.json`(실거래)이다. 드라이런 산출물 `state/snapshot.dryrun.json`은 배포 경로에 애초에 없다. 추가로 **W-2**가 드라이런 데몬 가동 중 버튼을 비활성화해 오해 자체를 차단한다 |

### 7. 패키징·배포

**결정(확정): `electron-builder` + NSIS installer (Windows only, x64).**

- 사다리 2번(사실상 표준): `electron-builder`
- **NSIS installer** (`.exe`): 시작 메뉴 등록, "프로그램 및 기능"에 표시. 일반 사용자 워크플로우와 일치
- 아이콘·이름은 개발자 판단(기본값 무방)
- **코드사이닝 없음** → 첫 실행 시 SmartScreen 경고("게시자를 알 수 없음"). "추가 정보" → "실행". 반복 실행 시에는 뜨지 않는다
- **자동 업데이트 없음** → 재빌드 후 수동 설치

### 8. 비용 (제0원칙 점검)

| 항목 | 금액 | 승인 대상? |
|---|---|---|
| Electron 프레임워크 | 무료(MIT) | 아니오 |
| `electron-builder` | 무료(MIT) | 아니오 |
| Windows 코드사이닝 인증서 | $200~$500/년 | **반려 확정**(사용자 결정) |
| **Vercel 배포 트리거 증가** | **하루 2~5건 / Hobby 한도 100건·일** | **아니오 — 한도의 5% 이내, 비용 0원** |
| **git 리포 커밋 증가** | **하루 2~5건** | **아니오 — 사용자 수용 확인됨** |
| **웹 푸시의 KIS 호출 증감** | **0건** — `settle-day`는 로컬 파일만 읽는다 | 아니오 |
| **웹 푸시의 LLM 호출 증감** | **0토큰** — 전 과정이 Node 스크립트 + git CLI | 아니오 |
| LLM 호출 증감(전체) | 0회/일 | 해당 없음 |
| 신규 유료 인프라 | 없음 | 해당 없음 |
| 신규 npm 의존성 | `electron`·`electron-builder` 2개(무료) 외 **0개** | 아니오 |

**비용: 0원.**

---

## 웹 스냅샷 푸시 (`gui/main/webPush.ts`) — **신규 절**

### 재발명 금지 — `settle-day.mjs`를 그대로 spawn한다

`scripts/settle-day.mjs`를 실측 확인했다. **이 스크립트는 상태를 한 바이트도 쓰지 않는다.**

- 읽기: `state/positions.json`, `state/trades.jsonl`, `state/regime.json`, `state/plan-*.json`
- 쓰기: **265행의 `writeJSON(SNAPSHOT_FILE, snapshot)` 단 한 번** (실거래는 `frontend/public/state/snapshot.json`, 드라이런은 `state/snapshot.dryrun.json`)

따라서 **장중 실행이 안전하다.** 장중에 돌리면 `positions`는 현재 보유, `todayRealizedPnl*`은 현재까지의 실현분이 되어 정확히 "지금 시점 스냅샷"이 나온다. `engine/summary.mjs`의 `summarizePositions()`를 GUI 화면과 공유하므로 **화면과 스냅샷이 갈라지지 않는다.**

**새 스냅샷 생성 코드를 만들지 않는다.** `webPush.ts`는 spawn + git 호출의 얇은 오케스트레이터다.

### 동작 순서 (결정론적)

1. `spawn(process.execPath, ['--env-file=.env', 'scripts/settle-day.mjs'], { cwd: repoRoot })` — **`--dry-run` 없이**
2. exit code ≠ 0 → **중단.** stderr 꼬리를 UI에 표시하고 **git 단계에 진입하지 않는다** (W-3)
3. `git add frontend/public/state/snapshot.json` — **단일 경로 리터럴만.** `-A`·`.`·와일드카드·변수 조합 금지 (W-1)
4. `git diff --cached --quiet` → exit 0(변경 없음)이면 **커밋·푸시 생략**, UI에 "변경 없음" 표시하고 종료
5. `git commit -m "chore(snapshot): 웹 갱신 YYYY-MM-DD HH:MM KST"`
6. `git push`
7. 단계별 결과를 IPC 응답으로 렌더러에 전달. 패널에 **마지막 푸시 시각 · 결과**를 표시 (W-4)

모든 git 명령은 `cwd: repoRoot`에서 실행한다(§3의 `.git` 검증이 전제).

### 응답 계약

```
{ ok: true,  result: 'pushed',    at, commit }        // 5·6 성공
{ ok: true,  result: 'unchanged', at }                 // 4에서 변경 없음 + 원격도 최신(ahead 0)
{ ok: false, result: 'settle-failed', at, stage: 'settle', exitCode, stderrTail }
{ ok: false, result: 'git-failed',    at, stage: 'add'|'diff'|'commit'|'push', exitCode, stderrTail }
{ ok: false, result: 'busy' }                          // W-6 동시 실행 가드
{ ok: false, result: 'blocked', reason }               // W-2 드라이런 데몬 가동 중
{ ok: false, result: 'unpushed-commits', at, reason }  // W-7 스냅샷 외 미푸시 커밋 존재
```

**W-7 (세션 3 리뷰에서 추가) — 푸시 범위 검사.** `git add`는 파일 단위지만 **`git push`는 브랜치
단위**다. 미푸시 로컬 커밋이 있으면 사용자가 요청한 적 없는 코드가 공개 리포로 나가고 Vercel이
그것으로 재배포한다(운영규칙 5 위반). 그래서 **settle-day를 돌리기 전에** `@{u}..HEAD`가 건드린
파일 집합을 보고, 스냅샷 경로 외의 것이 하나라도 있으면 중단한다. 업스트림이 없어도 중단한다.
스냅샷 경로만 있는 미푸시 커밋(직전 push 실패)은 통과시키고 **커밋 없이 push만 재시도**한다 —
막아 버리면 실패한 푸시를 GUI가 영영 복구하지 못한다.

**커밋에는 pathspec을 붙인다:** `git commit -m <msg> -- frontend/public/state/snapshot.json`.
pathspec이 없으면 인덱스 전체가 커밋되어 사용자가 미리 스테이징해 둔 파일이 자동 트리거 커밋에
흡수된다(리뷰 실측: `.env`·`state/positions.json`이 함께 커밋됨).

**`unchanged`와 실패를 같은 UI 표현으로 묶지 않는다** (§리뷰 `bug:`). `stderrTail`은 최근 몇 줄로 자르고, 앱키·계좌번호가 섞이면 표시하지 않는다.

### 자동 트리거

**Electron 앱의 타이머가 담당한다. `engine/daemon.mjs`에는 git 로직을 넣지 않는다** — 주문·손절 경로 근처에 배포 코드를 두지 않으며, "daemon.mjs diff 0" 불변식을 지킨다.

| 시각(KST) | 이유 |
|---|---|
| **08:50** | 워크플로우 A(08:30)가 끝나 `state/plan-YYYY-MM-DD.json`이 생긴 뒤여야 관심종목이 스냅샷에 실린다 |
| **15:45** | 워크플로우 C의 `settle-day`(15:40) 직후. 당일 정산 결과를 웹에 올린다 |

- 거래일 판정은 `engine/calendar.mjs`의 `isTradingDay()` 재사용. **휴장일 미실행**
- 트리거가 걸릴 때도 W-1~W-6이 그대로 적용된다(특히 W-2·W-6)

**한계 (명시):** 그 시각에 앱이 떠 있어야 자동 트리거가 돈다. 꺼져 있으면 그 회차는 **건너뛴다**(누락분 소급 실행 없음 — 뒤늦은 재시도는 예측 불가능한 시점의 커밋을 만든다).
→ 보완: **앱 기동 시 "오늘 아직 갱신 안 됨"을 패널에 표시**한다. 판정은 `web:pushStatus`의 `staleToday` — 오늘이 거래일이고 오늘자 성공 푸시 기록이 없으면 `true`. 사용자가 버튼 한 번으로 만회할 수 있게 한다.

### 안전 규칙 W-1~W-6

**리뷰 차단 대상이며 `yagni:`/`shrink:` 대상이 아니다.**

| # | 규칙 | 이유 |
|---|---|---|
| **W-1** | `git add`는 `frontend/public/state/snapshot.json` **단일 경로 리터럴**만. `-A`·`.`·와일드카드·사용자 입력 경로 금지 | `.env`·`state/`·`logs/` 유출 차단(운영규칙 7). 스테이징 범위가 넓어지는 순간 시크릿이 공개 리포로 나간다 |
| **W-2** | **드라이런 데몬 가동 중에는 푸시 버튼 비활성 + 사유 표시.** 자동 트리거도 같은 조건에서 건너뛴다 | 동작상으로는 안전하지만(산출물이 실거래 경로) "드라이런 결과가 웹에 올라간다"는 오해를 없앤다. S-3 경계를 UI에서도 재확인 |
| **W-3** | `settle-day` 실패 시 **git 단계 진입 금지** | 옛 스냅샷을 새 커밋으로 다시 밀어 "갱신됨"처럼 보이게 하지 않는다 |
| **W-4** | 푸시 결과(성공·변경없음·실패)를 **UI에 남긴다** | 조용한 실패가 "웹이 최신"이라는 오독을 만든다 |
| **W-5** | **`rollover-lines`는 GUI에서 실행하지 않는다** | 후보 E-1 — `positions.json` read-modify-write. 데몬 동시 쓰기로 재배치 유실 |
| **W-6** | **동시 실행 가드.** 푸시 진행 중 재클릭·자동 트리거 중복은 무시(`busy` 응답) | git index 경합(`index.lock`) 및 `settle-day` 중복 실행 방지 |
| **W-7** | **푸시 범위 검사.** 스냅샷 외의 미푸시 로컬 커밋이 있으면 중단(`unpushed-commits`). 커밋에는 pathspec을 붙인다 | `git push`의 단위는 브랜치다 — W-1이 `git add`만 좁혀서는 리뷰되지 않은 로컬 커밋이 자동 트리거로 배포된다(운영규칙 5) |

---

## IPC 계약

| 채널 | 요청 | 응답 |
|---|---|---|
| `daemon:status` | — | 기존 §B-4 응답 객체 그대로 |
| `daemon:start` | `{ dryRun: boolean }` | `{ pid, dryRun }` \| `{ error, code: 409 }` |
| `daemon:stop` | — | `{ stopped: true }` \| `{ error, code: 409 }` |
| `web:push` | — | §웹 스냅샷 푸시 §응답 계약 |
| `web:pushStatus` | — | `{ running: boolean, lastPushAt, lastResult, staleToday: boolean }` |
| `state:snapshot` | — | 스냅샷 객체 \| `null`(파일 부재) |

**입력 검증:**
- `daemon:start`의 `dryRun`이 boolean이 아니면 **거부**(기존 400 대응). 기본값으로 메우지 않음
- `web:push`·`web:pushStatus`·`state:snapshot`은 **인자를 받지 않는다.** 경로·커밋 메시지·브랜치를 렌더러가 지정할 수 없다(W-1의 전제)
- **채널명 whitelist:** preload가 위 6개만 노출. 그 외 채널은 존재하지 않음

**에러 표현:** HTTP status code 대신 응답 객체의 `code`/`result` 필드로 구분.

**호출 빈도:**
- `daemon:status` — 렌더러 훅이 5초 주기
- `web:pushStatus` — 렌더러가 5초 주기(같은 훅 틱에 묶어도 무방)
- `daemon:start`·`daemon:stop`·`web:push` — 사용자 조작 시 + 자동 트리거 2회/일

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
├── engine/                                       # 무변경 (calendar.mjs·summary.mjs를 gui가 import만)
├── scripts/                                      # 무변경 (settle-day.mjs를 gui가 spawn만)
├── state/                                        # 무변경 (daemon-status.json은 여전히 데몬이 쓴다)
├── logs/                                         # 무변경
├── frontend/
│   ├── public/state/snapshot.json               # 경로·스키마 무변경. 갱신 주체가 Electron 푸시로 늘어남
│   ├── src/
│   │   ├── App.tsx                              # DaemonControl·오버레이·드라이런 배너 제거
│   │   ├── components/                          # DaemonControl.* 삭제됨
│   │   └── hooks/                               # useDaemon.ts 삭제됨
│   ├── vite.config.ts                           # localControlApi() 등록 제거
│   └── ... (기타 뷰 컴포넌트 무변경 — gui가 @shared로 재사용)
├── gui/                                          # 신규 최상위
│   ├── main/
│   │   ├── index.ts                             # Electron 앱 진입 + 자동 트리거 타이머
│   │   ├── daemonControl.ts                     # 구 localControl.ts 이관 (spawn·하트비트·상태 판정)
│   │   ├── webPush.ts                           # 신규 — settle-day spawn + git add/commit/push
│   │   ├── config.ts                            # repoRoot 결정 (env → userData → 다이얼로그, .git 검증)
│   │   └── preload.ts                           # contextBridge로 window.daemon·window.web·window.snapshot 노출
│   ├── renderer/
│   │   ├── index.html
│   │   ├── src/
│   │   │   ├── App.tsx                          # @shared 뷰 재사용 + DaemonControl + 웹 푸시 패널
│   │   │   ├── components/DaemonControl.tsx     # 이관됨 (웹 푸시 패널 포함)
│   │   │   ├── components/DaemonControl.module.css
│   │   │   ├── hooks/useDaemon.ts               # fetch → window.daemon.*() / window.web.*()
│   │   │   └── types/daemon.d.ts                # window.daemon·web·snapshot 전역 타입
│   │   ├── vite.config.ts                       # alias '@shared' + 번들 state/ 제거(state:snapshot 사용)
│   │   └── tsconfig.json
│   ├── package.json                             # electron·electron-builder
│   ├── electron-builder.yml                     # NSIS, win x64
│   └── tsconfig.json
└── docs/
```

**신규 파일 상한: 10개 이내** (main 5 + renderer 2 + 빌드 설정 3). 이관 파일 3개(`DaemonControl.*` 2개 + `useDaemon.ts`)는 신규가 아니라 이동으로 카운트.
→ **실적(세션 1~3): main 5개**(`index.ts`·`config.ts`·`preload.ts`·`daemonControl.ts`·`webPush.ts`) **+ renderer 4개**(`index.html`·`main.tsx`·`vite-env.d.ts`·`types/daemon.d.ts`) **+ 빌드 설정 4개**(`package.json`·`tsconfig.json` 2개·`electron-builder.yml`) = 13개. 렌더러 타입 선언 2개와 tsconfig 분리가 상한 산정에서 빠져 있었다 — 기능 파일 기준으로는 상한 내다.
**신규 npm 의존성: `electron`·`electron-builder` 외 0개.** git 래퍼 라이브러리 도입 금지.

**폐기 파일 명시:**
- **삭제:** `frontend/devServer/localControl.ts`, `frontend/src/components/DaemonControl.tsx`+`.module.css`, `frontend/src/hooks/useDaemon.ts`
- **동일 커밋에서 정리:** `frontend/vite.config.ts`의 plugin 등록 2줄, `frontend/src/App.tsx`의 관련 라인들
- **비었으면 삭제:** `frontend/devServer/` 디렉터리

---

## 안전 완화책 이관 표 (기존 §A → Electron)

| 기존 조항 | Electron에서 | 근거 |
|---|---|---|
| **A-1 spawn 계약** | **유효 · 무변경** | Electron main이 `process.execPath`·인자·env·`detached:true`·`unref()`를 그대로 수행 |
| **A-2 배포본 유출 3중 방어** | **개념 변형 · 여전히 유효** | Vercel에 데몬 코드가 물리적으로 존재하지 않음. §검증 6에서 grep 검증 |
| **A-3 loopback + Host + Origin + CSRF 헤더 (4중)** | **3개 폐기, 1개 새 형태로** | IPC는 격리된 채널(외부 네트워크 접근 불가). CSRF의 개념적 대체는 **preload 표면 whitelist** |
| **A-4 live 기동 2중 차단** | **유효 · 무변경** | Electron main도 사전 검사(.env 파싱 + process.env) + spawn env 명시 |
| **A-5 제어 서버는 state/에 쓰지 않음** | **유효 · 강화** | Electron main은 `state/`에 쓰지 않는다. **웹 푸시도 예외 아님** — `settle-day`가 쓰는 것은 `frontend/public/state/snapshot.json` 하나뿐이고 이건 프론트 자산이지 엔진 상태가 아니다. `userData/config.json`은 앱 설정 |
| **A-6 자식 출력 파일 리디렉션** | **유효 · 무변경** | 데몬 spawn은 파이프 금지, `logs/daemon-YYYY-MM-DD.log`에 append. **웹 푸시의 spawn은 예외** — 단발성·수초 종료라 stdout/stderr 캡처가 필요하다(실패 사유 표시). 캡처 길이 상한을 둔다 |
| **A-7 detached + unref** | **유효 · 무변경(데몬만)** | Electron 종료 후에도 데몬 지속. **웹 푸시 자식은 detached 아님** — 앱과 생명주기를 같이 한다 |
| **A-8 vite root 경로 계산** | **폐기** | `import.meta.url` or `app.getAppPath()`로 계산 |

**신규 안전 조항 (Electron 특유):**

| # | 규칙 | 이유 |
|---|---|---|
| **E-1** | `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` | 렌더러가 임의 shell 명령·파일 시스템 접근 불가 |
| **E-2** | preload는 `window.daemon` 3함수 + `window.web` 2함수만 노출. `ipcRenderer` 원객체·`fs`·`child_process` 절대 노출 금지 | 렌더러 사고·XSS가 시스템 명령으로 번지지 않게 |
| **E-3** | `mainWindow.loadFile()`만 사용, `loadURL('http://...')` 금지 | 외부 페이지가 IPC 채널에 접근할 경로 원천 차단 |
| **E-4** | `webContents.setWindowOpenHandler`로 새 창 요청 `deny` | 외부 링크가 앱 창으로 열려 IPC 접근하는 경로 차단 |
| **E-5** | CSP 헤더 설정 (`default-src 'self'`, `script-src 'self'` 등) | 렌더러 페이지의 외부 리소스 로드 차단 |

**W-1~W-6(§웹 스냅샷 푸시)도 동급의 안전 조항이다.**

---

## 불변식

### 데몬 계약 (기존 · 무변경)
- 데몬은 `spawn`으로만 기동한다. Electron main 어디에도 `engine/daemon.mjs` import 없음
- Electron에서 `TRADING_MODE=live` 데몬은 어떤 경로로도 기동되지 않는다. **자동 트리거도 데몬을 기동시키지 않는다**
- Electron은 자신이 spawn한 자식만 정지한다 (owner === 'gui'만)
- 하트비트 쓰기 실패가 틱을 중단시키지 않는다
- 리스크 판정 로직 무변경 — `engine/daemon.mjs`·`risk.mjs`·`executor.mjs` **diff 0줄**
- **`engine/`에 git 로직이 들어가지 않는다.** 배포 코드는 `gui/main/webPush.ts`에만 존재한다

### state 격리 (기존 · 무변경)
- Electron main은 `state/`에 쓰지 않는다
- KIS 호출 증감 0건 (모든 조회는 로컬 파일)
- 드라이런 포지션은 배지 없이 표시되지 않는다
- **드라이런 산출물은 배포 경로에 오르지 않는다** (S-3) — `settle-day`를 `--dry-run` 없이 부르는 것 + W-2

### 웹 푸시 (신규)
- **`git add` 대상은 `frontend/public/state/snapshot.json` 단 하나다** (W-1)
- **`settle-day` 실패는 git 단계로 진행되지 않는다** (W-3)
- **푸시는 동시에 하나만 진행된다** (W-6)
- **스냅샷 생성 로직은 `scripts/settle-day.mjs` 하나뿐이다** — GUI에 두 번째 구현이 존재하지 않는다
- **`rollover-lines`는 GUI에서 실행되지 않는다** (W-5)

### Electron 특유 (신규)
- 렌더러는 `contextIsolation`·`nodeIntegration:false`·`sandbox:true`로 격리된다
- **preload가 유일한 main↔renderer 통로다** (5개 함수만)
- **외부 URL 로드 금지** — `loadFile`만
- **웹 코드베이스에 데몬 제어 코드가 0줄이다** — 숨김이 아니라 삭제 (`grep` 검증)
- **의존 방향은 단방향이다** — `gui/` → `frontend/`. 역참조 금지

### 폐기된 불변식 (IPC 전환으로 원리적으로 불필요)
- ~~loopback 바인딩 검증~~ / ~~Host 헤더 DNS 리바인딩 차단~~ / ~~Origin 헤더 검증~~ / ~~`X-Local-Control` CSRF 헤더~~

---

## 토큰·비용 영향

- **LLM 호출 증감: +0회/일.** 이관 + 룰 기반 푸시. 새 판단 경로 없음
- **KIS 호출 증감: 0건/일.** `settle-day`는 로컬 파일만 읽는다
- **비용 증감: 0원.** Vercel 배포 트리거 2~5건/일(Hobby 한도 100건/일의 5% 이내), 신규 인프라·유료 의존성 0
- **디스크:** Electron 설치본 ~150MB. 개인 PC 1대라 무시 가능
- **리포:** `gui/` 신규 소스 ~600줄 예상 + 스냅샷 커밋 2~5건/일

---

## 검증 절차

### 1. Electron 앱 기본 동작
- 앱 실행 → 창이 뜨고 `DaemonControl` 패널 + 웹 푸시 패널이 표시된다
- `Object.keys(window.daemon)` = `['status','start','stop']`, `Object.keys(window.web)` = `['push','pushStatus']`
- `window.require`·`window.process`·`window.ipcRenderer` 모두 `undefined`

- **다중 인스턴스 차단** — 앱이 떠 있는 상태에서 한 번 더 실행 → 두 번째 프로세스가 창을 만들지 않고 종료되고 기존 창이 포커스된다(`requestSingleInstanceLock`). 데몬이 2개 뜨는 경합의 유일한 프로세스 단위 방어선이다
- **CSP × vite `crossorigin`** — 세션 2에서 렌더러 번들(module script)이 처음 들어간 직후, DevTools 콘솔에 **CSP·CORS 에러 0건**인지 확인한다. vite가 붙이는 `crossorigin` 속성이 `file://`(origin `null`)에서 스크립트 로드를 막는 사례가 있다. 막히면 `build.rollupOptions`로 `crossorigin`을 제거한다

### 2. IPC 계약 검증
- `window.daemon.status()` → 기존 §B-4 응답 스키마 그대로
- `window.daemon.start(true)` → 데몬 spawn, `state/daemon-status.json`에 `dryRun:true`
- `window.daemon.start('true')`(문자열) → 거부. 기본값으로 메우지 않음
- `window.daemon.stop()` → owner==='gui'만 정지, 그 외 409

### 3. 데몬 계약 무변경
- Electron이 spawn한 데몬의 로그 첫 줄과 CLI 기동 로그 첫 줄 비교 → **동일한 초기화 시퀀스**
- `state/positions.json` md5가 드라이런 기동 전후 무변경 (S-1)
- `engine/daemon.mjs` git diff = **0줄**

### 4. live 차단 (2중 방어)
- `.env`에 `TRADING_MODE=live` 임시 설정 → `startBlocked` 표시, 두 기동 버튼 비활성, `daemon:start` 409
- `paper`로 원복 → 정상 기동

### 5. 정합성 3+1 경로
- (a) CLI로 데몬 기동 → 앱이 `외부 기동` 표시, 정지 버튼 비활성 + 안내
- (b) CLI에서 Ctrl+C → 앱이 5초 내 `정지`로 전환
- (c) Electron이 기동한 데몬을 CLI에서 강제 종료 → `lastExit`·로그에 종료 사유
- (d) 앱 종료 → 재실행 → 데몬 생존, `외부 기동`으로 잡힘 (§A-7)

### 6. 웹 데몬 코드 물리적 제거 검증 — **숨김이 아닌 제거**
- `grep -r "daemon\|DaemonControl\|useDaemon\|localControl" frontend/src frontend/api frontend/vite.config.ts` = **0건**
- **조건부 렌더·env 플래그로 남은 잔재 0건** — `import.meta.env`·`process.env` 분기 뒤에 숨은 제어 코드가 없음을 육안 확인
- `frontend/devServer/` 디렉터리 **존재하지 않음**
- 배포 URL에서 데몬 UI 미표시 + `/api/local/status` → **404**

### 7. 웹 대시보드 회귀 검증
- Vercel 배포본이 이관 전과 동일한 스냅샷 뷰 표시(포지션·체결·관심종목 카드)
- 드라이런 배너가 표시되지 않는다
- `npx tsc -p frontend --noEmit` → 오류 0

### 8. Electron 빌드
- `npm run electron:build` → NSIS `.exe` 생성, 설치 후 시작 메뉴에서 실행
- 최초 실행 → repoRoot 다이얼로그 → 유효 경로 선택 → `userData/config.json` 저장
- 2회차 실행 → 다이얼로그 없이 저장된 경로 사용
- **`.git`이 없는 디렉터리 선택 → 거부 + 사유 표시, 재선택 요구** (§3 강화 조건)
- **`STOCK_REPO_ROOT`에 잘못된 경로 지정 → 조용히 진행하지 않고 다이얼로그로 폴백**

### 9. 회귀 방어
- `node scripts/test-gate.mjs` → **기존 55건 전건 통과**
- `npx tsc -p gui --noEmit` → 오류 0
- **`engine/daemon.mjs`·`engine/risk.mjs`·`engine/executor.mjs` git diff = 0줄**

### 10. 웹 푸시 (신규)

1. **정상 푸시** — 데몬 정지 상태에서 "웹 갱신" 클릭 → `frontend/public/state/snapshot.json` mtime 갱신 + 커밋 1건 + push 성공. UI에 푸시 시각 표시
2. **변경 없음** — 연속 재클릭(내용 변화 없음) → **"변경 없음" 표시, 커밋 생성되지 않음** (`git log` 확인)
3. **스테이징 범위** — 푸시 후 `git status --porcelain` → snapshot.json 외 파일이 스테이징되지 않음 (W-1)
4. **시크릿 유출 0** — 커밋 diff에 `.env`·`state/`·`logs/` 경로 **0건** (W-1)
5. **드라이런 차단** — 드라이런 데몬 가동 중 → **버튼 비활성 + 사유 표시** (W-2)
6. **settle-day 실패** — 강제 실패(예: `plan` 파일 손상) → **git 단계 미진입, 커밋 0건**, UI에 실패 표시 (W-3)
7. **push 실패** — 네트워크 차단으로 재현 → UI에 **실패**로 표시되고 "최신"으로 보이지 않음 (W-4)
8. **동시 실행** — 푸시 진행 중 재클릭 → **무시**(`busy`) (W-6)
9. **배포 반영** — Vercel 재배포 트리거 확인 + 배포 URL 스냅샷 갱신(약 1분)
10. **무쓰기 실증** — `state/positions.json` md5가 푸시 전후 **무변경** (`settle-day`가 상태를 쓰지 않음)
11. **자동 트리거** — 시스템 시각을 08:50/15:45로 맞추거나 트리거 함수를 직접 호출해 1회 동작 확인. **휴장일에는 미실행**
12. **stale 표시** — 오늘 푸시 기록 없는 상태로 앱 기동 → "오늘 아직 갱신 안 됨" 표시. 푸시 후 사라짐

---

## 리뷰 관점 (code-reviewer)

### 기존
- **`live:`** — `engine/risk.mjs`·`executor.mjs`·`daemon.mjs` diff = 0인가. Electron이 `TRADING_MODE=live` 데몬을 띄울 경로가 하나라도 있는가. **자동 트리거 타이머가 데몬을 기동시키는 경로를 열지 않는가**
- **`order:`** — 데몬 기동이 `spawn`인가(main 어디에도 `import('.../daemon.mjs')` 없음). preload가 임의 명령 실행 경로를 열지 않는가
- **`secret:`** — IPC 응답에 앱키·계좌번호·잔고 절대액이 실리지 않는가. `.env` 원문이 렌더러로 넘어가지 않는가. **`stderrTail`에 시크릿이 섞이지 않는가**
- **`race:`** — Electron main이 `state/`에 쓰지 않는가. spawn 중복 방지 게이트가 그대로인가
- **`atomic:`** — 하트비트가 여전히 `writeJSON`(tmp→rename)인가
- **`bug:`** — preload 시그니처와 main 핸들러 시그니처가 일치하는가. fetch→IPC 교체 시 응답 스키마 파싱 회귀 없는가
- **`guess:`** — Electron 보안 옵션 기본값을 문서로 확인하고 명시했는가
- **`yagni:`/`shrink:`** — 신규 파일 10개 이내인가. `electron`·`electron-builder` 외 새 의존성이 없는가(`electron-updater`·`electron-log`·`electron-store` 통합 유혹)

### 웹 푸시 (신규)
- **`secret:`** — **`git add` 인자가 단일 경로 리터럴인가.** 변수·글롭·`-A`·`.`가 섞이지 않았는가. 커밋 대상이 렌더러 입력으로 결정될 여지가 있는가
- **`race:`** — **푸시 중복 실행 가드가 있는가**(W-6). 자동 트리거와 수동 클릭이 겹칠 때 git index 경합 경로가 있는가
- **`live:`** — 자동 트리거가 `TRADING_MODE=live` 데몬을 기동시키는 경로를 열지 않는가. `settle-day` spawn에 `--dry-run`이 조건부로 붙는 경로가 있는가(있으면 S-3 위반)
- **`bug:`** — **`settle-day` 실패가 성공으로 보고되는 경로가 있는가.** exit code를 확인하는가. **"변경 없음"과 "실패"가 같은 UI로 표시되지 않는가**(W-4)
- **`yagni:`** — **git 라이브러리(`simple-git` 등) 도입 금지.** `child_process` + git CLI로 충분. 스냅샷 생성 코드를 GUI에 다시 구현하지 않았는가(`settle-day` spawn이어야 함)
- **`atomic:`** — 스냅샷 쓰기가 `settle-day`의 `writeJSON`(tmp→rename)에 그대로 위임되는가. GUI가 직접 파일을 쓰지 않는가

**§안전 완화책 이관 표의 유효 항목, E-1~E-5, W-1~W-6은 `yagni:`/`shrink:` 대상이 아니다.**

---

## 잔여 리스크·백로그로 미룰 것

### 리스크
- **첫 실행 SmartScreen 경고.** "추가 정보 → 실행". 반복 실행 시 안 뜸
- **자동 업데이트 없음.** 새 버전은 재빌드 후 수동 설치
- **웹은 푸시 시점의 스냅샷이다.** 상시 라이브가 아니므로 마지막 푸시 이후의 장중 변동은 웹에 없다. 실시간이 필요하면 Electron 앱, 즉시성은 카톡이 담당
- **자동 트리거는 앱이 켜져 있어야 돈다.** 꺼져 있으면 그 회차는 건너뛴다 → `staleToday` 표시로 수동 만회
- **커밋 이력에 스냅샷 커밋이 하루 2~5건 섞인다.** 사용자 수용 확인됨
- **하트비트 파일이 모드 공유** (기존과 동일)

### 백로그로 미룰 것
- ~~**후보 C 재개**~~ → **§6에서 온디맨드 푸시로 해소. 백로그로 되돌아가지 않는다**
- **후보 E-1**(rollover-lines 동시 쓰기 근본 수정) — 여전히 열려 있음. W-5가 GUI 경로만 막았을 뿐 CLI 동시 실행 위험은 남는다
- **후보 F**(무감시 포지션 지속 시간 제한) — live 전환 시 함께 판단
- **macOS/Linux 빌드** — 환경 확장 시
- **push 기반 IPC**(fs.watch 신뢰성 개선 시) — 폴링 병목이 실제로 관측되면
- **자동 트리거 누락분 소급 실행** — 실제 불편이 관측되면

---

## 배정

| 작업 | 담당 |
|---|---|
| Electron 스캐폴딩 · `daemonControl.ts` 이관 · IPC 핸들러 · repoRoot 결정 · live 사전 검사 · `webPush.ts` · 자동 트리거 · electron-builder 설정 | **trading-engineer** |
| 렌더러 `App.tsx`(@shared 뷰 재사용) · `DaemonControl` IPC 전환 · 웹 푸시 패널 UI · CSS/테마 이관 · 웹 `App.tsx`에서 데몬 관련 삭제 | **dashboard-designer** |
| `frontend/` 데몬 관련 파일 삭제 · `vite.config.ts` 정리 · `docs/ARCHITECTURE.md` §3 트리 갱신 | **trading-engineer** |
| 구현 리뷰 (§리뷰 관점 전부) | **code-reviewer** |
| 커밋·배포 (**사용자 요청 시에만**) | **git-release-manager** |

### 세션 분할 (4세션)

**각 세션 종료 시 `code-reviewer` → 차단 항목 해소 → 사용자 요청 시 커밋.** 하나의 거대 세션 반대(CLAUDE.md 개발 세션 예산).

| 세션 | 담당 | 대상 파일 |
|---|---|---|
| **1. Electron 스캐폴딩** | engineer | `gui/package.json`, `gui/main/index.ts`, `gui/main/preload.ts`, `gui/main/config.ts`, `gui/renderer/vite.config.ts`, `gui/renderer/index.html`, `gui/electron-builder.yml` — E-1~E-5 보안 옵션, repoRoot 3단 폴백(**`.git` 검증 포함**) |
| **2. 제어 로직 이관** | engineer + designer | `gui/main/daemonControl.ts`(구 `frontend/devServer/localControl.ts` 참조), `gui/renderer/src/hooks/useDaemon.ts`, `gui/renderer/src/components/DaemonControl.tsx`, `gui/renderer/src/App.tsx` |
| **3. 웹 푸시** | engineer + designer | `gui/main/webPush.ts`, IPC 2채널 추가(`web:push`·`web:pushStatus`), preload `window.web`, 자동 트리거 타이머(08:50·15:45 + `isTradingDay`), 푸시 패널 UI — **W-1~W-6 전부** |
| **4. 웹 정리** | engineer | `frontend/devServer/` 삭제, `frontend/vite.config.ts` 정리, `frontend/src/components/DaemonControl.*`·`hooks/useDaemon.ts` 삭제, `frontend/src/App.tsx`에서 오버레이·드라이런 배너 제거, `docs/ARCHITECTURE.md` §3 트리 갱신 |

---

## 사용자 결정 기록 (2026-08-05 · 확정 · 재논의 대상 아님)

| # | 결정 사항 | 결과 |
|---|---|---|
| 1 | **§6 후보 C 재판단** | **제3의 안 채택 — 온디맨드 푸시**(수동 버튼 + 08:50·15:45 자동 2회). A안(웹 후퇴)·B안(라이브 유지, 비용 발생)·C안(정기 push) 모두 미채택. **인프라 0, 비용 0원. 후보 C는 백로그로 되돌아가지 않는다** |
| 2 | **§7 배포 형태** | **NSIS installer** (planner 권고 채택). Portable 미채택 |
| 3 | **§3 repoRoot 결정 방식** | **3단 폴백** (planner 권고 채택). **단 검증 강화 — `engine/daemon.mjs` + `.git` 동시 존재 확인** |
| 4 | 웹 대시보드 존치 | **Vercel 배포 유지.** read-only 관측 전용 |
| 5 | 웹의 데몬 제어 코드 | **물리적 제거.** 숨김·조건부 렌더·플래그 금지. `grep` 0건이 완료 조건 |

**착수 가능. 세션 1부터 진행한다.**

---

*본 문서의 모든 산출물은 정보 제공 목적이며 투자 자문이 아니다. 모의투자 성과는 실거래를 보장하지 않는다.*
