# WORK — 단계 2.5: 설치본 전환 (git 경로 폐기 + 경로 정리)

> **상위 설계:** [`SystemDesign.md`](SystemDesign.md) §3.4(로컬 설정 UI) · §3.5(데이터 루트) · §8.4(데몬 배포) · §12 단계 2.5
> **선행 단계:** 단계 2 완료 — [`archive/WORK-2026-08-11-mobile-web-viewer.md`](archive/WORK-2026-08-11-mobile-web-viewer.md). **웹 데이터 경로가 Supabase로 이관을 마쳤다.** 이 단계가 지우는 git 경로에 남은 소비자가 없다.
> **작성:** 2026-08-13 · **기획:** trading-planner
> **상태:** **확정 — 착수 가능**

---

## 0. 이 단계의 불변식

1. **매매 로직에 한 줄도 붙지 않는다.** 손절·익절·주문 판정은 그대로다. 이 단계가 건드리는 것은 **파일이 어디 있는가**뿐이다.
2. **개발 모드 동작이 바뀌지 않는다.** 리포에서 `node --env-file=.env engine/daemon.mjs`로 띄우는 현재 방식이 끝까지 그대로 돌아야 한다 — 설치본은 **추가되는** 실행 형태이지 대체가 아니다.
3. **어느 커밋에서도 GUI 빌드가 깨지지 않는다**(단계 2 S2a의 교훈). `build:renderer`·`build:main`이 매 세션 통과한다.
4. **데이터 루트는 설치 폴더 밖에 남는다.** 이 단계가 그 경계를 흐리면 재설치 한 번에 손절선이 사라진다(§3.5).

---

## 1. 경계

**하는 것**

- `resolveRepoRoot`의 `.git` 검증 제거 + 패키징 모드의 코드 루트 결정
- `electron-builder.yml`에 `engine/`·`scripts/`·**`supabase/`** `extraResources` 추가
- `snapshot.json`을 코드 루트(`frontend/public/state/`)에서 **데이터 루트**(`state/`)로 이동
- **계좌 단위 데몬 잠금**(사용자 결정 2026-08-13)
- `rollover-lines`의 GUI 배선

**안 하는 것**

- **자동 업데이트**(`electron-updater`). §8.4가 미결로 남긴 항목이고 배포 채널(GitHub Releases 등) 결정이 선행이다 — 백로그로 넘긴다.
- **코드사이닝.** 기존 결정대로 SmartScreen 경고를 감수한다(비용 반려).
- `frontend/` 변경. 웹은 Supabase만 읽으며 이 단계와 무관하다.

---

## 2. 현재 사실 (2026-08-13 실측)

스펙이 가정으로 굴러가지 않게 코드에서 확인한 것들이다.

| 사실 | 위치 | 의미 |
|---|---|---|
| **Node.js 별도 설치가 필요 없다** | `daemonControl.ts:367` — `spawn(process.execPath, …)` + `ELECTRON_RUN_AS_NODE=1` | Electron 바이너리가 곧 Node다. 설치본의 최대 걸림돌로 보이던 것이 이미 풀려 있다 |
| **`extraResources`가 아예 없다** | `gui/electron-builder.yml` | 지금 인스톨러는 `dist/main`·`renderer/dist`·`package.json`만 담는다. **설치본은 리포 클론 없이는 아무것도 못 한다** |
| `.git` 검증이 살아 있다 | `config.ts:50` | 유일한 근거였던 `webPush.ts`는 S9에서 사라졌다. **지금은 설치본 기동만 막는 잔재다** |
| 마이그레이션을 코드 루트에서 읽는다 | `engine/mirror/schema.mjs:24` — `join(REPO_ROOT,'supabase','migrations')` | `engine/`이 `resources/engine/`로 가면 `supabase/`도 `resources/` 아래여야 한다 |
| **실거래 스냅샷이 코드 루트에 쓰인다** | `settle-day.mjs:57` — `new URL('../frontend/public/state/snapshot.json', import.meta.url)` | 설치본에는 `frontend/`가 없다 → **정산이 스냅샷 저장에서 실패한다.** 드라이런은 이미 `state/snapshot.dryrun.json`이라 무사하다 |
| GUI가 같은 경로를 읽는다 | `daemonControl.ts:515` | 스냅샷 뷰의 유일한 소스 |
| PID lock이 데이터 루트 안에 있다 | `daemon.mjs:72` — `statePath('daemon.pid')` | 루트가 다른 두 데몬이 서로를 못 본다 |
| 계좌번호는 `KIS_CANO` | `.env.example:31` | 계좌 단위 잠금의 키로 쓸 값 |

**★ 다섯 번째 줄이 이 단계의 진짜 차단 항목이다.** `.git` 검증만 풀고 패키징하면 설치본이 **기동은 하는데 장후 정산에서 죽는다** — 그것도 하루가 끝난 뒤에.

---

## 3. 설계 결정

### 3.1 코드 루트 — 패키징 모드는 `process.resourcesPath`

```
app.isPackaged  →  process.resourcesPath   (resources/engine, resources/scripts, resources/supabase)
개발 모드        →  기존 3단 폴백 그대로 (STOCK_REPO_ROOT → config.json → 디렉터리 선택)
```

- **패키징 모드에서는 묻지 않는다.** 코드가 어디 있는지 앱이 이미 안다 — 디렉터리 선택 다이얼로그를 띄우면 사용자가 엉뚱한 폴더를 고를 여지만 생긴다.
- **`engine/daemon.mjs` 존재 검증은 남긴다.** `.git`만 뺀다. 패키징이 잘못돼 `extraResources`가 빠지면 **조용히 도는 대신 기동 시점에 잡혀야 한다.**
- `warn()`의 안내 문구에서 `.git` 언급을 함께 지운다(`config.ts:129`·`:165`) — 안 지우면 사용자가 없는 조건을 맞추려 한다.

### 3.2 `snapshot.json` → `state/snapshot.json`

**데이터 루트로 옮긴다.** 드라이런이 이미 `state/snapshot.dryrun.json`이므로 대칭이 맞고, `statePath()` 한 줄로 끝난다.

- `settle-day.mjs:56-57`의 삼항을 `statePath(DRY_RUN ? 'snapshot.dryrun.json' : 'snapshot.json')`으로.
- `daemonControl.ts:515`의 읽기를 `roots.data` 기준으로.
- **`frontend/public/state/`는 디렉터리째 지운다.** gitignore라 리포에는 없지만 로컬에 남아 있으면 다음 사람이 "왜 안 갱신되지"를 겪는다.
- 폐기(스냅샷을 없애고 GUI가 `state/`를 직접 집계)는 **채택하지 않았다.** `settle-day`의 집계(오늘 체결·실현손익·포트폴리오)가 다른 데 없어서 GUI 뷰를 통째로 다시 써야 한다 — 위치 문제를 푸는 데 그만한 값이 없다.

### 3.3 계좌 단위 데몬 잠금 ★ (사용자 결정 2026-08-13)

**2.5가 이 위험을 새로 만든다.** 지금까지 설치본이 없어 데이터 루트가 사실상 하나였는데, 2.5 이후에는 **설치본 GUI(`%LOCALAPPDATA%\StockDaemon`)와 리포 CLI(리포 루트)가 서로 다른 루트**를 쓴다. 둘 다 같은 KIS 계좌에 붙으므로 **같은 종목에 주문이 두 번 나갈 수 있다.**

| | 지금 | 2.5 이후 |
|---|---|---|
| lock 파일 | `<데이터 루트>/state/daemon.pid` | **유지** + 아래 계좌 lock 추가 |
| 서로 다른 루트의 두 데몬 | 못 본다 | **두 번째가 거부된다** |

- lock 키는 **`KIS_CANO`**(+`TRADING_MODE`). 모의와 실전은 다른 계좌이므로 함께 잠글 이유가 없다.
- 위치는 **데이터 루트 밖의 고정 경로** — `os.tmpdir()` 아래. 데이터 루트에 두면 지금과 같은 문제가 반복된다. 재부팅으로 사라져도 되는 값이라 tmpdir이 맞다(토큰 캐시와 같은 판단, §3.5).
- **기존 `daemon.pid`를 대체하지 않고 더한다.** 같은 루트의 중복 기동은 지금 방식이 이미 막고 있고, 계좌 lock은 그것이 못 보는 축을 덮는다.
- stale 판정은 기존 `acquireLock`과 **같은 규칙**(`process.kill(pid, 0)` → `ESRCH`면 재사용). 규칙이 둘로 갈리면 한쪽만 stale로 보는 상태가 생긴다.
- **`KIS_CANO`가 비어 있으면 계좌 lock을 건너뛴다.** 필수값이라 그 전에 기동이 막히지만, 잠금이 기동을 막는 새 이유가 되면 안 된다 — **fail-open이 맞는 유일한 자리다**(기존 pid lock이 여전히 살아 있다).

### 3.4 `rollover-lines` GUI 배선

설치본에서 사용자가 `STOCK_ROOT`를 직접 걸고 CLI를 치게 두면, **코드 루트의 빈 `state/`에 재배치가 돌고 실보유 손절선은 갱신되지 않는다.**

- GUI 버튼으로 흡수한다 — 데몬·장전 브리핑과 같은 spawn 계약(`STOCK_ROOT` 주입).
- **드라이런 짝을 화면이 정한다.** 워크플로우 C의 "드라이런으로 돌린 날은 1~3 전부 드라이런"을 사람이 기억하게 두지 않는다. `daemon-status.json`의 마지막 모드를 읽어 기본값을 맞춘다.
- 스크립트 쪽에도 **데이터 루트를 출력**한다. `rollover-lines.mjs:51`이 포지션 0건일 때만 파일 경로를 찍는데, **정상 실행에서도 어느 루트에 썼는지 보여야** 사용자가 잘못된 루트를 알아챈다.

---

## 4. 작업 분해

**순서 원칙: 설치본을 만들기 전에 설치본에서 깨질 것을 먼저 고친다.** S4의 실기 기동이 검증 지점이므로, 그 앞의 셋은 개발 모드에서 각각 완결된다.

| # | 세션 | 담당 | 산출물 | 검증 |
|---|---|---|---|---|
| **S1** | `snapshot.json` 데이터 루트 이동 (§3.2) | trading-engineer | `settle-day.mjs` 경로 · `daemonControl.ts:515` 읽기 · `frontend/public/state/` 제거 · 주석 갱신(`App.tsx` 스냅샷 로딩 설명이 옛 경로를 적고 있다) | 개발 모드에서 `settle-day --dry-run`·실거래 양쪽 실행 → GUI 스냅샷 뷰가 그대로 뜬다. `frontend/`에 `snapshot` grep 0건 |
| **S2** | 계좌 단위 데몬 잠금 (§3.3) ★ | trading-engineer | `engine/` 잠금 모듈 + `daemon.mjs` 배선 · 거부 메시지에 **상대 pid와 계좌**를 찍는다 | **회귀 테스트 신설** — 같은 계좌 두 번째 기동 거부 · 다른 계좌는 통과 · stale lock 재사용 · `KIS_CANO` 없으면 skip. 드라이런 데몬을 서로 다른 `STOCK_ROOT`로 두 번 띄워 실측 |
| **S3** | `.git` 검증 제거 + 코드 루트 결정 (§3.1) | trading-engineer | `config.ts`의 `invalidReason`·`warn`·다이얼로그 문구 · `app.isPackaged` 분기 | `build:main` 통과. 개발 모드 기동이 그대로. `gui/`에 `.git` 검증 grep 0건 |
| **S4** | `extraResources` 패키징 + **설치본 실기 기동** | trading-engineer | `electron-builder.yml`에 `engine/`·`scripts/`·`supabase/` | **이 단계의 본 검증이다.** NSIS 빌드 → 설치 → 기동 → 데몬 START → 드라이런 1틱 → 장후 정산 → 미러가 Supabase에 붙는지(마이그레이션 경로 확인). 데이터가 `%LOCALAPPDATA%\StockDaemon`에 생기는지 |
| **S5** | `rollover-lines` GUI 배선 (§3.4) | trading-engineer + dashboard-designer | 버튼 + IPC + 드라이런 짝 기본값 · 스크립트의 루트 출력 | 드라이런 재배치를 GUI로 실행 → `positions.dryrun.json`만 바뀐다. 실거래 파일 무변경 확인 |
| **REV** | 각 세션 종료 시 리뷰 | code-reviewer | 차단 항목이 있으면 해당 세션으로 | — |

**S2는 `engine/`의 기동 경로를 건드리므로 `code-reviewer`가 예외 없이 붙는다**(CLAUDE.md 워크플로우 D).

**병렬화:** S1·S2·S3은 서로 독립이다. S4는 셋 다 끝난 뒤. S5는 S4와 독립이지만 설치본에서 의미가 커진다.

---

## 5. 리스크·검증

### 5.1 매매 무영향

- `engine/`에 붙는 것은 **S2의 잠금 하나**다. 손절·익절·주문 판정 함수는 건드리지 않는다.
- 잠금은 **기동 시점에만** 동작한다 — 틱 루프 안에 들어가지 않는다. 장중에 잠금 실패로 데몬이 멈추는 경로를 만들지 않는다.
- 회귀 4종(`test-gate` 114 · `test-supabase-mirror` 117 · `test-env-config` 79 · `test-glossary` 14) 전건 통과가 매 세션 조건이다.

### 5.2 실패 모드

| 실패 | 결과 | 방어 |
|---|---|---|
| `extraResources`에 `supabase/`를 빠뜨림 | 미러가 새 스키마를 영영 적용 못 하고 부트스트랩 상태로 멈춘다 | S4 검증에 마이그레이션 확인을 명시 |
| `.git` 검증만 지우고 스냅샷 경로를 안 옮김 | 설치본이 기동은 하고 **장후 정산에서 죽는다** | S1을 S3·S4보다 앞에 뒀다 |
| 계좌 lock이 tmpdir 정리로 사라짐 | 두 번째 데몬이 통과한다 | 기존 `daemon.pid`가 같은 루트는 여전히 막는다. 서로 다른 루트 + tmp 정리가 동시에 나야 하는 좁은 창 |
| 설치본과 리포가 **다른 버전**의 `engine/`을 실행 | 사용자가 어느 쪽을 돌렸는지 모른다 | 기동 로그에 코드 루트를 찍는다(이미 `[gui] repoRoot =`가 있다 — 설치본에서도 나오는지 S4에서 확인) |

### 5.3 롤백

S4 이전 세션은 전부 개발 모드에서 되돌릴 수 있다. S4는 인스톨러 산출물만 만들고 리포 코드는 `electron-builder.yml` 한 파일이라 revert가 가볍다.

---

## 6. 비용 (제0원칙)

**추가 비용 0.** 유료 인프라·플랜 전환·유료 의존성 없음. NSIS·electron-builder는 기존 devDependency이고, 계좌 lock은 `node:fs`·`node:os`만 쓴다. KIS 호출량 변화 없음(오히려 중복 데몬을 막아 줄어드는 방향).

**보류한 것 중 비용이 붙는 것:** 자동 업데이트(배포 채널 필요) · 코드사이닝(인증서 유료). 둘 다 이 단계 밖이며 열려면 사용자 승인이 선행이다.

---

## 7. 이 단계가 끝나면 닫히는 것

- SystemDesign §12 "2.5단계에서 함께 닫을 항목" 3건 전부(`rollover-lines` GUI · `supabase/` extraResources · PID lock)
- 백로그 **후보 E-2**(`daemon.pid` 모드 공유) — §3.3이 계좌 축을 덮으면서 함께 정리된다
- 단계 2 스펙 §17.2

**남는 것:** 후보 E-1(rollover 동시 쓰기)은 별개다 — 같은 루트에서 데몬과 재배치가 같은 파일을 쓰는 문제라 잠금 축이 다르다.

---

## 면책

이 문서는 개인용 모의투자 자동화 도구의 배포 형태에 관한 기술 스펙이며, 투자 자문이 아니다. 모의투자 성과는 실거래를 보장하지 않는다.
