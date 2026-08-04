# 스펙: 데몬 제어·관측 GUI (로컬 대시보드 확장)

**상태:** 구현·리뷰·재리뷰·차단 수정 완료(`bc431d4`, `edf907d`) · **브라우저 육안 검증(§검증 11)과 정합성 3경로(§검증 8 나머지)는 다음 장중** · **작성:** 2026-08-05 · **기획:** trading-planner

## 재리뷰 결과 (2026-08-04, code-reviewer 재실행)

이전 세션의 리뷰 차단 1건이 유실돼 재리뷰. 같은 차단 재발견 + 비차단 1건 추가.

- **차단 (`bug:`, `edf907d`로 해소):** 라이브 오버레이가 "포지션 파일 부재"와 "정말 0종목"을 구분 못 함. 서버가 부재 시에도 `positions: []`를 반환하고 클라이언트 가드 `!live?.positions`가 빈 배열을 truthy로 처리해 병합이 항상 실행 → 드라이런 첫 기동 직후·최초 설치 등 실제 경계에서 스냅샷의 실보유 포지션이 화면에서 사라짐. 서버가 부재 시 `positions: null`로 명시 신호하고, 클라이언트 타입을 `PositionInfo[] | null`로, 배너 조건에 null 안전 가드 추가.
- **비차단 (`bug:` 경등급, `edf907d`로 해소):** spawn `'error'` 이벤트 시 `'exit'`가 뒤따르지 않을 수 있는데(ENOENT 등) `logFd`·`child` 정리를 안 해 fd 누수 + 이후 `buildStatus`가 "가동 중"으로 오판. `'error'` 핸들러에 정리 로직 추가(`'exit'` 핸들러의 null 가드가 이중 정리 방어).

## 검증 결과 (2026-08-04 실행)

| # | 항목 | 결과 |
|---|---|---|
| 1 | `GET /api/local/status` | ✅ 200. **단, vite가 이 환경에서 IPv6(`::1`)에만 바인딩해 `127.0.0.1`로는 닿지 않는다** — `localhost`로 접근한다. A-3의 loopback 허용 목록에 `::1`이 있어 통과 |
| 2 | §A-3 방어 실증 | ✅ `Host: evil.com`→403 · 교차 `Origin`→403 · `X-Local-Control` 없는 POST→403 · `GET /daemon/start`→405 · `POST /status`→405 · `dryRun` 누락/문자열/숫자→400 · 깨진 JSON→400 · 미지 경로→404 |
| 3 | 드라이런 기동 | ✅ spawn 성공 · `daemon-status.json`에 `dryRun:true, mode:"paper"` · `logs/daemon-2026-08-04.log` 생성 · **`state/positions.json`이 생성되지 않음**(S-1 격리 유지) |
| 4 | 공유 함수 실증 | ✅ `/api/local/status`의 `positions`와 `snapshot.dryrun.json`의 `positions`가 **바이트·필드 순서까지 동일**. 합계도 일치 |
| 5 | live 차단 | ✅ `.env`에 `TRADING_MODE=live` → `startBlocked` 반환, POST start **409**. 원복 후 `null`(md5 대조로 원복 확인) |
| 6 | `--env-file` 우선순위 | ✅ 실측 완료 — §A-4에 기록 |
| 7 | 배포 유출 | ✅ `frontend/api/` 신규 0건 · `apply:'serve'` 존재 · `src/`에서 제어 코드 import 0건 · **`daemon.mjs`를 import하는 프론트 코드 0건** |
| 8 | 외부 기동 인식 | ✅ 실제 Windows pid 주입 → `owner:'external'`, `dryRun:null`(하트비트 pid 불일치 → 모드 불명), start/stop 모두 **409** |
| 9 | `test-gate.mjs` | ✅ 55건 전건 통과 |
| 10 | `tsc --noEmit` | ✅ 오류 0 |
| 11 | 브라우저 육안(3테마·반응형·배너) | ⏸ **미완료** |

**구현 중 발견해 고친 것 2건**
1. 잘못된 JSON 본문에 **500(서버 오류)**을 반환했다. 클라이언트 오류를 서버 고장으로 보고하면 원인 추적이 엉뚱한 곳으로 간다 → **400**으로 수정.
2. `logTail`을 `owner === 'gui'`일 때만 채웠다. **자식이 즉시 죽었을 때가 바로 로그를 봐야 할 때**인데 그 순간 비어버린다(§C-2의 "조용한 실패를 만들지 않는다"에 반한다) → 가동 여부와 무관하게 채우도록 수정. CLI 기동 데몬의 로그는 `logFilePath`가 없어 자연히 빈 배열이다.

**검증 8의 나머지 3경로(CLI 기동 중 상태 전환·GUI 기동 후 외부 강제 종료·dev 재시작 후 생존)는 실행 시각이 15:40 이후라 데몬이 1틱 만에 정상 종료되어 관측할 수 없었다.** 장중에 재확인한다.

---

**선행 문서:** [`WORK-2026-08-04-position-detail-decision.md`](WORK-2026-08-04-position-detail-decision.md) §B-1 — 이 스펙은 그 문서가 이미 검증한 "로컬 브라우저" 구조(신선도 10~60초 · KIS 추가 호출 0건 · 배포·커밋 0회 · 비용 0원)를 그대로 쓴다. 재조사하지 않는다.

---

## 목적

데몬을 **켜고·끄고·살아 있는지 보는 일**을 터미널 대신 기존 대시보드에서 하고, 그 부산물로 장중 포지션을 실시간에 가깝게 본다.

## 확정된 결정 (사용자, 재논의 대상 아님)

1. **형태 = 기존 `frontend/` 확장.** 별도 앱·Electron·TUI 반려. `vite.config.ts`의 `devQuoteApi()` 플러그인 패턴을 재사용한다. 신규 인프라 0, 새 npm 의존성 0.
2. **범위 = 관측 + 데몬 제어.** 기동·종료·상태 표시 + 장중 포지션 갱신까지.
3. **`TRADING_MODE=live` 기동은 GUI에서 금지.** 드라이런·paper만. live는 CLI 전용.

## 범위 밖 (스펙에 넣지 않는다 = 만들지 않는다)

| 항목 | 이유 |
|---|---|
| 장전 브리핑(워크플로우 A) 실행 버튼 | LLM 에이전트 호출이라 토큰 예산에 직접 닿는다. 버튼 하나가 8회 예산을 두 배로 만들 수 있다 |
| `settle-day` · `rollover-lines` 실행 버튼 | **후보 E-1**(데몬 가동 중 동시 쓰기로 재배치 유실)을 밟기 쉽게 만든다. 대신 §C-4의 **명령 문자열 안내**로 대체한다 |
| 주문 수동 개입(강제 청산·손절선 편집) | 리스크 판정을 UI가 우회하는 경로. §6.1을 흔든다 |
| 데몬 재시작 버튼 · `--once` 토글 · 폴링 주기 설정 UI | 요청되지 않았다 |
| 로그 파일 뷰어·검색·필터 | 기동 실패 원인 확인에는 최근 60줄이면 충분하다(§B-3) |
| 원격 접근(외출 중 제어) | 로컬 전용이 이 설계의 전제다. 외출 중 즉시성은 카카오톡이 담당한다 |

---

## 변경 대상

| 파일 | 변경 | 담당 |
|---|---|---|
| `frontend/devServer/localControl.ts` | **신규** — dev 전용 플러그인. 상태 조회 + 기동 + 정지 3개 엔드포인트, §A 안전장치 전부 | trading-engineer |
| `engine/summary.mjs` | **신규** — `positionSummary()`의 순수 매핑을 추출(`summarizePositions(positions)`). 파일 I/O·경로 계산 **금지**(§A-8) | trading-engineer |
| `frontend/src/hooks/useDaemon.ts` | **신규** — 5초 폴링 + 기동/정지 액션 + 버튼 비활성 판정(§C-2) | trading-engineer |
| `frontend/src/components/DaemonControl.tsx` + `.module.css` | **신규** — 상태 패널·버튼·로그 꼬리·장후 명령 안내 | dashboard-designer |
| `frontend/vite.config.ts` | 플러그인 import + `plugins` 배열에 등록 (2줄) | trading-engineer |
| `engine/daemon.mjs` | 하트비트 기록(§B-2). **틱 루프 1곳 + 기동 시 1회.** 주문·리스크 경로 diff 0 | trading-engineer |
| `scripts/settle-day.mjs` | `positionSummary()` 본문을 `summarizePositions()` 호출로 교체(동작 무변경) | trading-engineer |
| `frontend/src/App.tsx` | 패널 배치 + 라이브 오버레이 병합(§C-3) + 드라이런 배너 | dashboard-designer |
| `docs/ARCHITECTURE.md` | §3 트리에 `state/daemon-status.json`·`frontend/devServer/` 추가, §4에 하트비트 스키마 1절 | trading-engineer |

**신규 파일 상한: 4개(+ CSS 1개).** 라우터·상태관리 라이브러리·새 npm 의존성 **0개**. `frontend/api/`에는 **파일을 만들지 않는다**(§A-2).

---

## A. 안전 완화책 (전부 필수 — 간결성 대상 아님)

### A-1. 데몬은 `spawn`으로만 띄운다. `import`는 금지

`daemon.mjs:949`의 가드(`process.argv[1] === fileURLToPath(import.meta.url)`)는 **import만으로 주문 루프가 기동해 실주문 사고가 났던 이력**의 결과다. 제어 서버는 이 가드를 우회하지 않는다.

| 규칙 | 값 |
|---|---|
| 방식 | `child_process.spawn` — **`import('../../engine/daemon.mjs')` 절대 금지** |
| 실행 파일 | `process.execPath` (문자열 `'node'` 금지 — PATH·버전 의존 제거) |
| 인자 | `['--env-file=<repoRoot>/.env', '<repoRoot>/engine/daemon.mjs', ...(dryRun ? ['--dry-run'] : [])]` |
| cwd | `repoRoot` = `resolve(server.config.root, '..')` (§A-8) |
| env | `{ ...process.env, TRADING_MODE: 'paper' }` — **명시적으로 덮어쓴다** |
| stdio | `['ignore', logFd, logFd]` — **파이프 금지**(§A-6) |
| 기타 | `detached: true`, `windowsHide: true`, 이후 `child.unref()` (§A-7) |

spawn된 프로세스에서는 `process.argv[1]`이 데몬 경로와 일치하므로 `main()`이 정상 기동한다 — 가드를 만족시키는 것이지 우회하는 것이 아니다.

### A-2. 배포본 유출 차단 — 3중

| # | 수단 | 검증 방법 |
|---|---|---|
| 1 | 플러그인에 **`apply: 'serve'`** — `vite build`에 포함되지 않는다(`devQuoteApi`와 동일 패턴) | 코드 리뷰 + §검증 7 |
| 2 | **`frontend/api/`에 파일을 만들지 않는다.** Vercel 서버리스 함수는 이 디렉터리에서만 생성된다 → 배포본에 제어 엔드포인트가 **존재할 수 없다** | `git status`에 `frontend/api/` 신규 파일 0개 |
| 3 | UI는 **`import.meta.env.DEV`** 로 감싼다. 빌드 시 `false`로 치환되어 죽은 분기가 된다 | 배포 URL에서 패널 미표시 |

3에서 CSS 모듈이 트리셰이킹되지 않고 번들에 남을 수 있다 — **허용한다.** 보안 경계는 2번(엔드포인트 부재)이고, 미사용 CSS는 무해하다. 이것을 없애려고 동적 import를 도입하지 않는다.

> 로컬 `npm run build`는 금지(운영규칙 6)이므로 번들 grep으로 확인하지 않는다. 2번이 빌드 없이 확인 가능한 경계라서 이것을 1차 방어로 둔다.

### A-3. localhost 바인딩 + CSRF·DNS 리바인딩 차단

이 엔드포인트는 **주문 엔진을 켤 수 있다.** `vite --host`로 LAN에 열리거나, 사용자가 방문한 아무 웹페이지가 `fetch('http://localhost:5173/api/local/daemon/start')`를 던지면 제3자가 데몬을 기동시킬 수 있다. 아래 4개는 미들웨어 **자체**에 둔다(vite 설정에 의존하지 않는다).

| # | 검사 | 실패 시 |
|---|---|---|
| 1 | `req.socket.remoteAddress` ∈ `{127.0.0.1, ::1, ::ffff:127.0.0.1}` | 403 |
| 2 | `Host` 헤더의 호스트명 ∈ `{localhost, 127.0.0.1, [::1]}` — DNS 리바인딩 차단 | 403 |
| 3 | `Origin` 헤더가 **없거나** `http://localhost:<port>` / `http://127.0.0.1:<port>` 와 정확히 일치 | 403 |
| 4 | POST 요청은 **`X-Local-Control: 1` 헤더 필수.** CORS 응답 헤더를 일절 내보내지 않으므로 교차 출처 요청은 preflight 단계에서 차단된다 | 403 |

메서드 규칙: 상태 조회는 GET, 기동·정지는 POST. 그 외 메서드는 **405**. 어떤 실패 응답에도 `.env` 값·경로·시크릿을 담지 않는다.

### A-4. live 기동 차단 — 2중 (Node의 `--env-file` 우선순위와 무관하게 성립)

| 층 | 규칙 |
|---|---|
| **사전 검사** | 기동 요청 처리 전에 `loadEnv(mode, repoRoot, 'TRADING_')`(vite 기본 제공, `KIS_` 주입 선례와 동일)와 `process.env.TRADING_MODE`를 읽는다. **둘 중 하나라도 소문자 `'live'`면 두 버튼 모두 비활성**이고 요청은 409. 사유를 `startBlocked.reason`으로 내려 UI에 그대로 띄운다 |
| **spawn env** | `TRADING_MODE: 'paper'`를 명시적으로 넣는다(§A-1) |

> **실측 완료(2026-08-04).** Node `--env-file`은 **이미 설정된 환경변수를 덮어쓰지 않는다** — 셸 env가 이긴다.
> ```
> .env에 TRADING_MODE=live 를 넣고:
>   node --env-file=… -e "…"                      → live    (셸 미설정이면 파일값)
>   TRADING_MODE=paper node --env-file=… -e "…"   → paper   (셸이 이긴다)
> ```
> 따라서 spawn 시 주는 `TRADING_MODE: 'paper'`가 `.env`의 `live`를 **실제로 이긴다.** 2중 방어의 두 번째 층이 실효성 있음이 확인됐다. 그래도 사전 검사를 1차로 둔다 — Node 버전이 이 동작을 바꾸더라도 설계가 답에 의존하지 않아야 한다.

추가로 `.env` 파일이 없으면 기동 요청은 409(사유 표시). `--env-file` 실패로 자식이 즉시 죽는 것보다 먼저 알린다.

### A-5. 제어 서버는 `state/`에 한 바이트도 쓰지 않는다

읽기 전용이다. 상태 파일의 유일한 쓰기 주체는 데몬(자식 프로세스)이다. 이 불변식이 있으면 **제어 서버는 후보 E-1의 동시 쓰기 경쟁에 원리적으로 참여할 수 없다.** 유일한 쓰기는 `logs/`의 로그 파일 열기다(`logs/`는 `.gitignore` 12행에 이미 포함).

### A-6. 자식 출력은 파이프가 아니라 **파일**로 받는다

파이프를 쓰면 dev 서버가 죽는 순간 자식의 `process.stdout.write`가 EPIPE로 터져 **손절 감시 데몬이 뷰어와 함께 죽는다.** 감시 프로세스의 수명이 뷰어에 묶이면 안 된다.

- 제어 서버가 `logs/daemon-YYYY-MM-DD.log`(KST 날짜)를 append 모드로 열어 그 fd를 stdout·stderr에 넘긴다.
- 자식 종료 시 fd를 닫는다(핸들 누수 방지).
- 상태 응답의 `logTail`은 이 파일의 **마지막 8KB**를 읽어 줄 단위로 자른 뒤 **최근 60줄**, 각 줄 **500자**로 컷한다.
- CLI로 띄운 데몬의 출력은 이 파일에 없다 → `logTail`은 빈 배열이고 UI는 "외부 기동 — 로그는 해당 터미널에서 확인"을 표시한다.

### A-7. 뷰어를 닫아도 데몬은 계속 돈다 (의도된 동작)

`detached: true` + `unref()`. 근거: **멈춤은 안전이 아니라 손절 상실이다**(E-3에서 이미 채택한 판단). 대시보드 탭을 닫았다고 보유 포지션이 무감시가 되면 안 된다.

대가는 "고아 데몬"이다. 아래로 관리한다.

- 기동 확인 대화상자에 **"대시보드를 닫아도 데몬은 계속 동작합니다"** 를 명시한다.
- dev 서버를 재시작하면 그 데몬은 `owner: 'external'`로 잡히고, UI가 pid와 **정지 명령 문자열**(`Stop-Process -Id <pid>`)을 띄운다.

### A-8. `vite.config.ts` 경로 계산은 `server.config.root`에서 얻는다

vite는 설정 파일을 esbuild로 번들해 임시 파일로 실행한다. 그 번들에 `import.meta.url`을 쓰는 모듈이 끌려 들어가면 **경로가 임시 파일 기준으로 바뀐다.** 그래서:

- repoRoot = `resolve(server.config.root, '..')` — cwd·임시 파일 위치와 무관하다.
- 제어 플러그인은 **`engine/state.mjs`를 import하지 않는다**(그 모듈이 `import.meta.url`로 ROOT를 계산한다). 상태 파일 경로는 위 repoRoot에서 조립하고 `node:fs`로 직접 읽는다.
- `engine/summary.mjs`는 **순수 함수만** 담는다(경로·fs 금지) → 번들되어도 안전하다.
- 기존 `vite.config.ts`의 `loadEnv` 경로 계산은 **건드리지 않는다**(동작 중이며 이 스펙의 범위가 아니다).

---

## B. 데이터·API 계약

### B-1. 엔드포인트 3개 — 전부 `/api/local/*` (dev 전용)

| 메서드 | 경로 | 요청 | 응답 |
|---|---|---|---|
| GET | `/api/local/status` | — | §B-4 상태 객체 (포지션·합계·로그 포함) |
| POST | `/api/local/daemon/start` | `{ "dryRun": true \| false }` | 202 `{ pid, dryRun }` / 409 `{ error }` |
| POST | `/api/local/daemon/stop` | — | 202 `{ stopped: true }` / 409 `{ error }` |

- `dryRun`이 boolean이 아니면 **400**(기본값으로 메우지 않는다 — `positionsPath(dryRun)`의 "기본값 없음" 원칙과 같다).
- 폴링은 `/api/local/status` **1개 · 5초 주기**. 엔드포인트를 나누어 타이머를 늘리지 않는다.
- **KIS 호출 0건.** 이 서버는 로컬 파일만 읽는다.

### B-2. `state/daemon-status.json` — 신규 상태 파일 (하트비트)

```json
{
  "pid": 12345,
  "dryRun": true,
  "mode": "paper",
  "startedAt": "2026-08-05T08:50:02+09:00",
  "lastTickAt": "2026-08-05T10:12:30+09:00"
}
```

| 항목 | 규칙 |
|---|---|
| 쓰기 주체 | `engine/daemon.mjs` **단독** |
| 쓰기 시점 | ① `acquireLock()` 직후 1회 ② 틱 루프의 `const tickStart = Date.now()` **직후 매 틱**(5초) |
| 쓰기 방식 | `writeJSON`(tmp → rename, §4.5) |
| 실패 처리 | **try/catch로 감싸고 로그만 남긴다. 하트비트 실패가 틱을 중단시키면 안 된다** — 관측이 감시를 죽이는 구조는 금지 |
| 삭제 | **하지 않는다.** 종료 후에도 남아야 장후 모드 안내(§C-4)가 가능하다 |
| 드라이런 분리 | **하지 않는다(1개 파일).** ⓐ 이 파일은 **어떤 판정에도 입력되지 않는다**(GUI 표시 전용, risk·rollover·settle-day 어느 것도 읽지 않는다) ⓑ `daemon.pid` 공유로 두 모드는 애초에 동시 실행이 불가능하다(E-2) ⓒ 분리하면 "마지막 세션이 어느 쪽이었나"를 알 수 없어 §C-4가 깨진다 |

`state/`는 gitignore 대상이므로 커밋·배포되지 않는다.

### B-3. 실행 상태 판정 규칙 (결정론)

```
1. 우리 자식(child)이 있고 child.exitCode === null
     → running: true, owner: 'gui', pid: child.pid
2. 아니면 state/daemon.pid의 숫자를 읽어 process.kill(pid, 0) 성공(EPERM도 "존재"로 간주)
     → running: true, owner: 'external', pid
3. 그 외 → running: false, owner: null
```

- `mode`·`dryRun`·`startedAt`·`lastTickAt`은 `daemon-status.json`에서 읽되 **`status.pid === 판정된 pid`일 때만 신뢰한다.** 불일치하면 `dryRun: null`(모드 불명)로 내려보낸다.
- `heartbeatStale` = `running && (now - lastTickAt > 120초)`. **틱은 limiter 대기로 수십 초가 걸릴 수 있으므로 60초가 아니라 120초다**(오경보는 진짜 경보를 죽인다).
- `pendingCount` = 대상 포지션 파일에서 `p.pendingOrder`가 있는 포지션 수.
- 정지는 **owner가 `'gui'`일 때만 허용**한다. 외부 기동 데몬은 정지하지 않는다 — pid 재사용 시 무관한 프로세스를 죽일 수 있다. (하트비트 신선도로 신원을 확인해 외부 데몬도 정지시키는 안은 **반려**: 데몬이 죽은 직후 pid가 재활용되면 stale 하트비트가 그 프로세스를 데몬으로 오인한다.)
- 정지 동작: `child.kill('SIGTERM')`. **Windows에는 실제 시그널이 없어 즉시 강제 종료된다** — 데몬의 SIGTERM 핸들러(PID 락 해제)가 돌지 않아 `daemon.pid`가 남을 수 있다. `acquireLock()`이 stale 락을 재사용하도록 이미 만들어져 있으므로 **정상 동작이며 UI는 이를 오류로 표시하지 않는다.**

### B-4. `/api/local/status` 응답 (계약)

```jsonc
{
  "running": true,
  "owner": "gui",              // 'gui' | 'external' | null
  "pid": 12345,
  "dryRun": true,              // null이면 모드 불명(외부 기동 + 하트비트 불일치)
  "mode": "paper",
  "startedAt": "...", "lastTickAt": "...",
  "heartbeatStale": false,
  "pendingCount": 0,
  "startBlocked": null,        // { reason: 'TRADING_MODE=live' | '.env 없음', detail: string }
  "lastExit": null,            // { code, signal, at } — 자식이 죽었을 때만
  "positions": [ /* summarizePositions()의 rows — 스냅샷 positions와 같은 형태 */ ],
  "totalUnrealizedPct": 0.42,
  "positionsCount": 3,
  "positionsUpdatedAt": "2026-08-05T10:12:30+09:00",   // positions 파일의 updatedAt
  "positionsSource": "dryrun", // 'dryrun' | 'real'
  "serverTime": "2026-08-05T10:12:34+09:00",
  "logTail": ["...", "..."]
}
```

**어느 포지션 파일을 읽는가 (결정론):**

```
1. 우리 자식이 살아 있으면 → 그 자식의 dryRun
2. 아니면 daemon-status.json이 있고 lastTickAt이 오늘(KST)이면 → 그 파일의 dryRun
3. 그 외 → false (state/positions.json)
```

파일이 없으면 `positions: []`, `positionsUpdatedAt: null`. **오류로 취급하지 않는다.**

### B-5. `summarizePositions()` 공유 — 중복 매핑을 만들지 않는다

`scripts/settle-day.mjs`의 `positionSummary()` 본문(행 매핑 + `normalizeRationale` + 합계 계산)을 `engine/summary.mjs`로 옮기고, 인자로 `positions` 배열을 받는 **순수 함수**로 만든다. 반환 형태는 현재와 동일: `{ positions, totalUnrealizedPct, positionsCount }`.

- `settle-day.mjs`는 `summarizePositions(positionsData.positions ?? [])` 호출로 교체 — **출력 무변경**(§검증 4가 이를 실측한다).
- 제어 서버도 같은 함수를 쓴다. 재구현하면 필드가 하나 추가될 때 장중 화면과 장후 화면이 조용히 갈라진다.
- **함께 옮기지 않는 것:** `todayTrades`·`todayFills`·실현손익 집계. 이들은 §4.4의 필터 등식(`dryRun` 경계, `filledQty > 0`, `side === 'sell'`)에 의존하므로 제어 서버가 재현하면 두 집계가 어긋난다. **장중 화면에서 이 값들은 장후 스냅샷 값을 그대로 둔다.**

---

## C. UI 스펙

### C-1. 배치

`App.tsx` 헤더 바로 아래에 `DaemonControl` 패널 1개. `import.meta.env.DEV`가 `false`면 렌더하지 않는다. 상태 조회가 실패하면(=배포본·서버 미가동) 패널 전체를 숨긴다 — **오류 배너를 띄우지 않는다**(Vercel에서는 없는 것이 정상이다).

표시 항목: 상태 뱃지 · 모드 · pid · 경과 시간 · 마지막 틱 · 버튼 3개 · 로그 꼬리(접기 기본) · 장후 명령 안내.

| 상태 | 뱃지 | 문구 |
|---|---|---|
| 정지 | ○ 회색 | `데몬 정지` |
| GUI 기동 중 | ● 녹색 | `가동 중 · 드라이런` / `가동 중 · 모의(paper)` |
| 외부 기동 중 | ▲ 노랑 | `외부 기동(CLI) · pid N` |
| 하트비트 지연 | ▲ 노랑 | `하트비트 지연 — 마지막 틱 HH:MM:SS` |
| 기동 불가 | ✕ 적색 | `startBlocked.reason` 그대로 |

### C-2. 버튼 3개와 비활성 규칙

| 상태 | `드라이런 기동` | `모의(paper) 기동` | `정지` |
|---|---|---|---|
| 정지 | 활성 | 활성(**확인 대화상자**) | 비활성 |
| GUI 기동 중 | 비활성 `이미 가동 중` | 비활성 `이미 가동 중` | 활성(**확인 대화상자**) |
| 외부 기동 중 | 비활성 `외부 데몬 가동 중(pid N)` | 동일 | 비활성 + `Stop-Process -Id N` 안내 |
| `startBlocked` | 비활성 + 사유 | 비활성 + 사유 | — |
| 상태 조회 실패·요청 진행 중 | 비활성 | 비활성 | 비활성 |

- 확인 대화상자는 `window.confirm`(의존성 0).
  - paper 기동: **"실제 모의계좌 주문이 나갑니다. 대시보드를 닫아도 데몬은 계속 동작합니다."**
  - 정지: **"즉시 종료됩니다."** + `pendingCount > 0`이면 **"미체결 주문 N건 — 정지하면 취소 요청이 나가지 않습니다."**
- 요청 진행 중에는 모든 버튼을 비활성으로 두어 연타를 막는다(서버의 409는 최종 방어선이지 1차 방어가 아니다).
- 기동 실패(409/400)는 응답 `error`를 패널에 그대로 표시한다. 자식이 즉시 죽었으면 `lastExit`와 `logTail`이 원인을 보여준다 — **조용한 실패를 만들지 않는다.**

### C-3. 장중 라이브 오버레이 (후보 C 해소)

`useDaemon()`이 5초마다 받는 `positions`를 스냅샷 위에 덮는다.

| 필드 | 처리 |
|---|---|
| `positions` 배열 | **통째로 교체.** 오늘 새로 진입한 종목이 배열에 없던 문제까지 함께 풀린다 |
| `portfolio.positionsCount` · `portfolio.totalUnrealizedPct` | 응답의 값으로 교체 |
| `todayTrades` · `todayFills` · `todayRealized*` · `watchlist` · `regime` | **스냅샷 값 유지**(§B-5). 라벨은 "장후 기준" |
| 상태 조회 실패·`positions` 없음 | 병합하지 않는다. 기존 동작 그대로 |

- 병합 함수는 `App.tsx` 안의 `useMemo` 한 곳(≈10줄). **새 파일·새 상태관리 도구를 만들지 않는다.**
- `StockDetail`의 종목 조회도 **병합된 배열**을 쓴다 → 상세 뷰의 손절선·트레일링선이 장중 갱신값을 반영한다.
- 포지션 섹션 헤더에 기준 시각 표기: 가동 중이면 `장중 실시간 · HH:MM:SS 기준`, 정지 상태면 `마지막 기록 HH:MM:SS`. **`positionsUpdatedAt` 기준으로 표시한다** — 브라우저 fetch 시각을 쓰면 낡음이 숨는다(상세 뷰 A-5와 같은 규칙).
- **드라이런 혼재 경고(필수):** `positionsSource === 'dryrun'`이면 대시보드 최상단에 **드라이런 배너**를 띄우고 포지션 섹션에 `DRY RUN` 뱃지를 단다. 배포 스냅샷은 실거래 전용(S-3)이므로, 드라이런 포지션을 실거래 체결내역 옆에 아무 표시 없이 얹으면 **가짜 보유를 실보유로 오독한다.** 기존 `dryRunBadge` 스타일을 재사용한다.

### C-4. 드라이런 짝 실수 방지 — 실행이 아니라 안내로 막는다

데몬 모드와 장후 스크립트 플래그가 어긋나면 테스트가 실보유의 손절선을 바꾼다(§4.3). GUI는 그 스크립트를 **실행하지 않고**, 사람이 플래그를 고르지 않게 만든다.

- 오늘(KST) 하트비트가 있으면 그 `dryRun` 값에서 **명령 문자열을 파생해 그대로 표시**하고 복사 버튼을 단다(`navigator.clipboard`, 의존성 0).

| `dryRun` | 표시 문자열 |
|---|---|
| `true` | `node --env-file=.env scripts/settle-day.mjs --dry-run`<br>`node --env-file=.env scripts/rollover-lines.mjs --dry-run` |
| `false` | `node --env-file=.env scripts/settle-day.mjs`<br>`node --env-file=.env scripts/rollover-lines.mjs` |

- 오늘 기동 이력이 없으면 **명령을 표시하지 않는다**(`오늘 데몬 기동 이력 없음`). 근거 없는 명령을 띄우면 그것이 새 실수의 원천이 된다.
- 데몬이 **가동 중이면** 명령 옆에 경고를 붙인다: **"데몬 가동 중에는 실행하지 마십시오 — 재배치가 유실됩니다(후보 E-1)."**

### C-5. 테마·반응형

3테마(라이트·다크·엑셀) 필수. 색은 `index.css`의 기존 CSS 변수만 쓴다 — **새 색상 하드코딩·새 변수 추가 금지.** 좁은 화면에서 버튼이 줄바꿈되고 가로 스크롤을 만들지 않는다. 로그 꼬리는 `overflow:auto` 고정 높이(모노스페이스), 기본 접힘.

---

## 불변식

- **데몬은 `spawn`으로만 기동한다.** 제어 서버가 `engine/daemon.mjs`를 import하는 코드가 존재하면 차단.
- **제어 엔드포인트·제어 UI는 배포본에 존재하지 않는다.** `frontend/api/` 신규 파일 0개, 플러그인 `apply: 'serve'`.
- **제어 서버는 `state/`에 쓰지 않는다.** 상태 파일의 쓰기 주체는 데몬뿐이다.
- **GUI에서 `TRADING_MODE=live` 데몬은 어떤 경로로도 기동되지 않는다.**
- **GUI는 자신이 spawn한 자식만 정지한다.**
- **하트비트 쓰기 실패가 틱을 중단시키지 않는다.** 관측이 감시를 죽이지 않는다.
- **리스크 판정 로직 무변경.** `engine/risk.mjs`·`executor.mjs` diff **0**. §6.1 우선순위 무변경. 손절선을 바꾸는 UI 경로 없음.
- **KIS 호출 증감 0건.** 이 스펙의 모든 조회는 로컬 파일 읽기다.
- **드라이런 포지션은 배지 없이 표시되지 않는다.**

## 토큰·비용 영향

- **LLM 호출 증감: +0회/일.** 전부 결정론적 코드다. 에이전트를 부르는 버튼이 없다(범위 밖 표).
- **비용 증감: 0원.** 신규 인프라 0, 새 의존성 0, Vercel 함수 0개 추가, 배포 횟수 증가 0회. 폴링은 **로컬 파일 읽기**라 KIS·Vercel 어느 한도도 건드리지 않는다(제0원칙 "호출량 증가"에 해당하지 않음).
- 디스크: 하트비트 파일 1개(≈200B, 매 틱 rewrite) + 로그 파일(`logs/`, gitignore). 리포 증가 **0B**.

## 후보 E-1 · E-2 판단

| 항목 | 판단 | 근거 |
|---|---|---|
| **E-1** (데몬 가동 중 `rollover-lines` 동시 쓰기) | **완화 — 단 근본 수정 아님** | ⓐ GUI에 재배치·정산 **버튼을 넣지 않는다**(범위 밖) → 새 실행 경로 0 ⓑ 제어 서버는 `state/`에 쓰지 않는다(§A-5) → 경쟁 참여 불가 ⓒ **가동 여부가 상시 화면에 보이는 것**이 E-1의 실제 원인(사용자가 데몬이 떠 있는 줄 모름)을 줄인다 ⓓ §C-4가 가동 중일 때 경고를 띄운다. 근본 수정(`rollover-lines`가 PID 락을 확인하고 거부)은 **백로그 E-1로 남긴다** |
| **E-2** (`daemon.pid` 모드 공유) | **완화** | 지금은 "드라이런 데몬이 떠 있으면 실거래 데몬 기동이 알 수 없는 이유로 실패"한다. GUI에서는 기동 버튼이 **사유와 함께 비활성**(`외부 데몬 가동 중 pid N`)이 되어 실패가 예측 가능해진다. 상호배제 자체는 KIS 한도가 계좌 단위라 **올바른 동작이므로 바꾸지 않는다** |

## 배정

| 작업 | 담당 |
|---|---|
| 제어 플러그인(§A 전체·§B) · `engine/summary.mjs` 추출 · `settle-day` 교체 · 데몬 하트비트 · `useDaemon.ts` · SSOT 갱신 | **trading-engineer** |
| `DaemonControl` 패널·버튼·확인 대화상자 문구·로그 꼬리·라이브 오버레이 병합·드라이런 배너·3테마 | **dashboard-designer** |
| 구현 리뷰(아래 관점) | **code-reviewer** |
| 커밋·배포 (**사용자 요청 시에만**) | **git-release-manager** |

훅(`useDaemon.ts`)을 엔지니어가 맡는 이유: 버튼 비활성 판정과 확인 대화상자 게이트가 **안전 규칙**이라 표시 계층과 분리해 잠근다.

승인 시 `CLAUDE.md` 최상단 진행 링크를 이 문서로 교체한다.

## 검증 절차 (구현자가 순서대로 실행)

1. `cd frontend && npm run dev` → `curl http://127.0.0.1:5173/api/local/status` 200, `running:false`, `positions:[]` 또는 실제 파일값.
2. **§A-3 방어 실증(단일 PC에서 전부 가능):**
   - `curl -H "Host: evil.com" http://127.0.0.1:5173/api/local/status` → **403**
   - `curl -X POST -H "Origin: http://evil.com" -H "X-Local-Control: 1" .../api/local/daemon/start` → **403**
   - `X-Local-Control` 헤더 없는 POST → **403**
   - `GET /api/local/daemon/start` → **405**
   - `npm run dev -- --host` 후 LAN IP로 접근 → **403**
3. **드라이런 기동 버튼** → `state/daemon.pid` 생성 · `state/daemon-status.json`에 `dryRun:true` · `logs/daemon-*.log` 생성.
   **`state/positions.json`의 md5가 무변경**이고 `positions.dryrun.json`만 갱신되는지 확인(S-1 검증 패턴).
4. **공유 함수 실증:** 데몬 **정지** 상태에서 `node --env-file=.env scripts/settle-day.mjs --dry-run` 실행 → `state/snapshot.dryrun.json`의 `positions` 배열과 `/api/local/status`의 `positions` 배열이 **필드·순서까지 동일**한지 대조. (드라이런 fixture를 썼다면 검증 후 원복.)
5. **live 차단:** `.env`에 `TRADING_MODE=live` 임시 설정 → status가 `startBlocked` 반환, 두 기동 버튼 비활성, POST start가 **409**. 원복.
6. **`--env-file` 우선순위 실측(문서 기록용):**
   `TRADING_MODE=paper node --env-file=.env -e "console.log(process.env.TRADING_MODE)"` (`.env`에 `live`를 넣은 상태) → 출력값을 §A-4에 기록. **결과와 무관하게 5번이 막는다.**
7. **배포 유출:** `git status`에 `frontend/api/` 신규 파일 0개 · 플러그인에 `apply:'serve'` 존재 · (배포 후) Vercel URL에서 패널 미표시 + `/api/local/status` **404**.
8. **정합성 경로 4개:**
   - CLI로 데몬 기동 → GUI가 `외부 기동`, 정지 버튼 비활성 + `Stop-Process` 안내
   - CLI에서 Ctrl+C → GUI가 5초 내 `정지`로 전환
   - GUI로 기동한 데몬을 CLI에서 강제 종료 → `lastExit`와 로그에 종료 사유 표시
   - GUI로 기동한 뒤 **dev 서버를 재시작** → 데몬이 살아 있고 `외부 기동`으로 잡히는지(§A-7)
9. `node scripts/test-gate.mjs` → **55건 전건 통과(회귀 없음)**. `summarizePositions` 추출은 순수 함수 이동이므로 4번의 바이트 대조가 회귀 방어를 겸한다.
10. `frontend/node_modules/.bin/tsc -p frontend --noEmit` → 오류 0. **로컬 `npm run build` 금지**(운영규칙 6).
11. 육안: 3테마 전환 · 좁은 화면 가로 스크롤 없음 · 드라이런 배너 표시 · 포지션 기준 시각이 `positionsUpdatedAt`을 따르는지.

## 리뷰 관점 (code-reviewer)

- `live:` — `engine/risk.mjs`·`executor.mjs` diff **0**인가. `daemon.mjs` 변경이 하트비트 2곳뿐인가. 하트비트 실패가 틱을 죽이지 않는가
- `order:` — 데몬 기동이 `spawn`인가(import 경로가 어디에도 없는가). `TRADING_MODE`가 `live`로 갈 수 있는 경로가 하나라도 있는가
- `secret:` — 응답 본문·로그 꼬리에 앱키·계좌번호·잔고 절대액이 실리지 않는가. 제어 코드가 클라이언트 번들·`frontend/api/`로 새지 않는가
- `race:` — 제어 서버가 `state/`에 쓰지 않는가. 자식 spawn이 중복될 수 있는가(409 게이트)
- `atomic:` — 하트비트가 `writeJSON`(tmp→rename)을 쓰는가
- `bug:` — 상태 판정 3분기(§B-3)에 pid 재사용·하트비트 불일치 처리가 있는가. 드라이런 포지션이 배지 없이 렌더될 경로가 있는가
- `guess:` — `--env-file` 우선순위·Windows 시그널 동작을 추측으로 쓰지 않고 실측·명시했는가
- `yagni:`/`shrink:` — 신규 파일 4개(+CSS 1) 이내인가. 라우터·상태관리·새 의존성이 들어오지 않았는가. 범위 밖 표의 항목이 슬쩍 들어오지 않았는가
- 단, **§A 전체(안전장치)와 §C-3 드라이런 배너는 `yagni:`/`shrink:` 대상이 아니다**

## 잔여 리스크

- **로컬 전용이다.** 외출 중에는 제어·관측이 불가능하다(설계 의도, 카카오톡이 대체). 원격 접근은 인증·터널이 필요해 별건이다.
- **Windows 정지는 강제 종료다.** 데몬의 정리 루틴이 돌지 않아 `daemon.pid`가 남을 수 있다 — `acquireLock`의 stale 처리로 흡수된다.
- **고아 데몬.** dev 서버를 재시작하면 GUI에서 정지할 수 없다(pid 안내로 대체). 손절 감시 유지를 위해 의도적으로 택한 대가다.
- **후보 E-1 근본 미해결.** `rollover-lines`가 PID 락을 확인하지 않는 문제는 그대로다.
- **CLI 기동 데몬의 로그는 GUI에 보이지 않는다**(파일 리디렉션은 GUI 기동 세션에만 적용).
- 하트비트 파일이 모드를 공유하므로, 하루에 드라이런·실거래를 모두 돌리면 §C-4 안내는 **마지막 세션 기준**만 보여준다.

---

*본 문서의 모든 산출물은 정보 제공 목적이며 투자 자문이 아니다. 모의투자 성과는 실거래를 보장하지 않는다.*
