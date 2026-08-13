# WORK — 단계 2.5: 설치본 전환 (git 경로 폐기 + 경로 정리)

> **상위 설계:** [`SystemDesign.md`](../SystemDesign.md) §3.4(로컬 설정 UI) · §3.5(데이터 루트) · §8.4(데몬 배포) · §12 단계 2.5
> **선행 단계:** 단계 2 완료 — [`archive/WORK-2026-08-11-mobile-web-viewer.md`](WORK-2026-08-11-mobile-web-viewer.md). **웹 데이터 경로가 Supabase로 이관을 마쳤다.** 이 단계가 지우는 git 경로에 남은 소비자가 없다.
> **작성:** 2026-08-13 · **기획:** trading-planner
> **상태:** **종결 (2026-08-13) — S1~S5 완료 + 리뷰 반영(차단 4건).** [`archive/`](./)로 옮겼다.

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
- 위치는 **데이터 루트 밖의 고정 경로** — `os.tmpdir()` 아래. 데이터 루트에 두면 지금과 같은 문제가 반복된다.
  ★ **단, "재부팅하면 사라진다"에 기대지 않는다**(초판의 전제였고 리뷰가 틀렸음을 잡았다 — §4.2). Windows의 `%LOCALAPPDATA%\Temp`는 부팅 시 비워지지 않는다.
- **기존 `daemon.pid`를 대체하지 않고 더한다.** 같은 루트의 중복 기동은 지금 방식이 이미 막고 있고, 계좌 lock은 그것이 못 보는 축을 덮는다.
- stale 판정은 기존 `acquireLock`의 규칙(`process.kill(pid, 0)`)을 쓰되 **부팅 시각을 하나 더 본다.** 홀더의 `startedAt`이 부팅보다 이르면 그 프로세스는 이미 없다 — 위 항목 때문에 필요하다. 이것이 없으면 재부팅을 넘긴 잠금 + pid 재사용이 **장중에 데몬 기동을 영구히 막는다.**
- **`KIS_CANO`가 비어 있으면 계좌 lock을 건너뛴다.** 필수값이라 그 전에 기동이 막히지만, 잠금이 기동을 막는 새 이유가 되면 안 된다(기존 pid lock이 여전히 살아 있다).
  같은 원칙을 **잠금 파일을 만들지 못한 경우**(EACCES·ENOSPC 등)에도 적용한다 — 통과시키되 `⚠️`로 시끄럽게 알린다. 초판은 이 갈래를 던지게 두어 자기 원칙과 어긋나 있었다(§4.2).

### 3.4 `rollover-lines` GUI 배선

설치본에서 사용자가 `STOCK_ROOT`를 직접 걸고 CLI를 치게 두면, **코드 루트의 빈 `state/`에 재배치가 돌고 실보유 손절선은 갱신되지 않는다.**

**★ 초판이 뒤집은 판단 하나.** `DaemonControl`의 기존 주석은 "데몬 가동 중 실행하면 재배치가 유실되므로(후보 E-1) **버튼을 만들지 않는다**"였다. 그런데 **버튼을 안 만든다고 위험이 사라지지 않았다** — CLI에는 가드가 아예 없고, 화면은 그 명령을 복사해 가라고 안내하고 있었다. 설치본은 `STOCK_ROOT`까지 사용자 몫이라 위험이 하나 더 늘었다. 그래서 반대로 갔다: **버튼이 가드를 소유한다.**

- GUI 버튼으로 흡수한다 — 데몬·장전 브리핑과 같은 spawn 계약(`STOCK_ROOT` 주입).
- **명령 목록에서 `rollover-lines`를 뺀다.** 같은 일을 하는 두 경로를 나란히 두면 사용자가 **가드 없는 쪽**을 고를 수 있다. `settle-day`는 아직 버튼이 없어 목록에 남는다.
- **`dryRun`은 IPC 필수 인자다**(`daemon:start`와 같은 방침). 추측하면 드라이런 테스트가 실보유 손절선을 재배치한다. 오늘 기동 이력이 없으면 짝을 알 수 없으므로 **버튼 자체를 비활성**으로 둔다.
- **어느 파티션을 건드리는지 누르기 전에 보인다** — `대상: 드라이런 포지션 / 실거래 포지션` 배지. 실거래는 경고색이다.
- 스크립트의 stderr(손절선 없이 남은 포지션 경보)도 화면 출력에 **붙여서** 보여준다. exit code는 0이라 stdout만 보면 그 경보가 사라진다.
- **드라이런 짝을 화면이 정한다.** 워크플로우 C의 "드라이런으로 돌린 날은 1~3 전부 드라이런"을 사람이 기억하게 두지 않는다. `daemon-status.json`의 마지막 모드를 읽어 기본값을 맞춘다.
- 스크립트 쪽에도 **데이터 루트를 출력**한다. `rollover-lines.mjs:51`이 포지션 0건일 때만 파일 경로를 찍는데, **정상 실행에서도 어느 루트에 썼는지 보여야** 사용자가 잘못된 루트를 알아챈다.

---

## 4. 작업 분해

**순서 원칙: 설치본을 만들기 전에 설치본에서 깨질 것을 먼저 고친다.** S4의 실기 기동이 검증 지점이므로, 그 앞의 셋은 개발 모드에서 각각 완결된다.

| # | 세션 | 담당 | 산출물 | 검증 |
|---|---|---|---|---|
| **S1** | `snapshot.json` 데이터 루트 이동 (§3.2) — **완료**(`1c64d4b`) | trading-engineer | `settle-day.mjs`·`daemonControl.ts` 경로 · `frontend/public/state/` 제거 · **옛 경로 문구 5곳** 갱신(그중 `useSnapshot.ts`의 것은 주석이 아니라 사용자에게 보이는 오류 메시지였다) · `.gitignore` 주석 | 드라이런·실거래 양쪽 `settle-day` 실행 → 각각 `state/` 아래 저장 확인. GUI 재기동 후 스냅샷 뷰 육안 확인(사용자). 코드에 옛 경로 참조 0건 |
| **S2** | 계좌 단위 데몬 잠금 (§3.3) ★ — **완료** | trading-engineer | `engine/accountLock.mjs`(순수 모듈 · `dir` 주입 가능) + `daemon.mjs` 배선(`acquireLock()` **다음**) · `scripts/test-account-lock.mjs` 36건 | **실측 통과** — 서로 다른 `STOCK_ROOT`로 드라이런 데몬 2회 기동 → 두 번째가 거부됐다(아래 §4.1). stale 재사용·정상 해제까지 확인 |
| **S3** | `.git` 검증 제거 + 코드 루트 결정 (§3.1) — **완료** | trading-engineer | `config.ts`의 `invalidReason`·`warn`·다이얼로그 문구 · `app.isPackaged` → `process.resourcesPath` 분기 · `daemonControl.ts` 헤더 주석(코드 루트 목록에서 `frontend/` 제거 + **쓰지 않는다** 명시) | `build:main`·`build:renderer` 통과. **개발 모드 기동 그대로**(`repoRoot = S:\wd\Stock`). `.git` 검증 grep 0건(설명 주석만 남았다). `roots.repo` 사용처가 전부 읽기임을 확인 — 설치본의 `resources/`는 쓰기 대상이 아니다 |
| **S4** | `extraResources` 패키징 + **설치본 실기 기동** — **완료** | trading-engineer | `electron-builder.yml`에 `engine/`·`scripts/`·`supabase/` · **`daemon.mjs`의 `state/` mkdir**(아래 실측이 찾은 결함) · `schema.mjs`의 마이그레이션 부재 경고 | **실측 통과** — 아래 §4.3. 인스톨러 78MB(동봉 코드 494KB) |
| **S5** | `rollover-lines` GUI 배선 (§3.4) — **완료** | trading-engineer + dashboard-designer | `gui/main/rollover.ts`(IPC `rollover:run` · 데몬 가동 중 거부) · `hooks/useRollover.ts`(폴링 없음) · `DaemonControl`의 "익일 라인 재배치" 섹션(미리보기/실행 + 대상 파티션 배지) · `rollover-lines.mjs`가 정상 완료에도 쓴 파일 경로 출력 | 격리 루트에 합성 포지션을 넣어 완료 경로 실행 — 손절 67200 → 72520 **상향만**, 출력에 대상 파일 경로. 빌드 2종·회귀 5종 통과. GUI 육안 확인(사용자) |
| **REV** | 각 세션 종료 시 리뷰 | code-reviewer | 차단 항목이 있으면 해당 세션으로 | — |

**S2는 `engine/`의 기동 경로를 건드리므로 `code-reviewer`가 예외 없이 붙는다**(CLAUDE.md 워크플로우 D).

**병렬화:** S1·S2·S3은 서로 독립이다. S4는 셋 다 끝난 뒤. S5는 S4와 독립이지만 설치본에서 의미가 커진다.

### 4.1 S2 실측 결과 (2026-08-13) — **통과**

기본 데이터 루트에 드라이런 데몬을 띄운 뒤, **다른 `STOCK_ROOT`로** 같은 `.env`를 써서 한 번 더 띄웠다:

```
2026-08-13T05:49:21.398Z fatal: Error: 같은 계좌에 데몬이 이미 실행 중입니다
  (pid 37900, mode=paper, 계좌 ****5678). 데이터 폴더가 달라도 계좌가 같으면 함께 잠깁니다
  — 먼저 뜬 데몬을 끄고 다시 시도하세요.
```

**이 조합은 2.5 이전에는 통과했다.** `state/daemon.pid`가 각 루트 안에 있어 서로를 보지 못했다.

함께 확인한 것:

- **두 번째 데몬이 남긴 `daemon.pid`가 없다.** 계좌 잠금이 던지는 시점에 pid 락은 이미 잡혀 있는데, `acquireLock`이 등록해 둔 `process.on('exit')`이 돌아 정리된다 — 순서가 뒤바뀌면 두 번째 루트에 유령 pid 파일이 남는다.
- **강제 종료 후 재기동이 막히지 않는다.** `Stop-Process -Force`는 exit 핸들러를 돌리지 않아 잠금 파일이 남지만, 다음 기동이 `계좌 잠금 stale 감지 (pid …), 재사용`으로 통과했다. 기존 `daemon.pid`와 **같은 줄에서 같은 판정**이 나온다.
- **정상 종료(SIGTERM)는 잠금을 지운다.** 재기동 후 종료 시 남은 잠금 0건.
- **계좌번호가 마스킹된다**(`****5678`). GUI가 데몬 stdout을 로그 파일로 캡처하므로 원문이 남으면 안 된다.
- **거부 메시지가 홀더의 데이터 폴더를 알려준다**(`데이터 폴더 S:\wd\Stock`). 이 잠금이 존재하는 이유가 "루트가 다른 두 데몬"이라, pid만 주면 사용자가 어느 쪽을 끌지 모른 채 작업관리자를 뒤진다.

### 4.3 S4 실측 결과 (2026-08-13) — **결함 1건을 찾았고, 그것이 이 세션의 값이다**

#### ★ 설치본이 기동조차 못 했다 — `state/`가 없으면 pid 락이 ENOENT

```
fatal: ENOENT: no such file or directory,
  open 'C:\Users\...\StockDaemon\state\daemon.pid'
  at acquireLock (...resources/engine/daemon.mjs:152)
```

`acquireLock`이 pid 파일을 **raw `writeFileSync`** 로 쓴다. `writeJSON`·`appendJSONL`은 스스로 `mkdirSync`를 하지만 이 경로만 아니었고, **그것이 데몬의 첫 쓰기**라 빈 데이터 루트에서는 여기서 죽는다.

- **개발 모드에서는 영영 드러나지 않는다** — 리포에 `state/`가 이미 있다. 빈 데이터 루트를 처음 쓰는 설치본에서만 난다.
- **S2의 교차 루트 실측도 이걸 가리고 있었다.** 임시 루트를 만들 때 `mkdir -p "$TMPROOT/state"`를 함께 해버려서, 그때 드러났을 결함을 테스트가 덮었다. **빈 루트는 진짜로 비워야 한다.**
- 조치: `acquireLock`이 `mkdirSync(dirname(PID_FILE), { recursive: true })`를 먼저 한다.
- 재현·회귀 확인(오프라인, 설치본 불필요):
  ```bash
  rm -rf /tmp/fresh && mkdir -p /tmp/fresh      # state/를 만들지 않는다
  STOCK_ROOT=/tmp/fresh node --env-file=.env engine/daemon.mjs --dry-run
  ```

#### ★ 마이그레이션 부재가 정상과 구분되지 않았다

`loadMigrations`는 디렉터리가 없으면 `[]`를 돌려준다. DB가 이미 최신이면 **미러는 평소처럼 활성화되고 로그도 똑같다** — `extraResources`에서 `supabase/`를 빠뜨려도 다음 스키마 변경 때까지 아무도 모른다(그때는 웹이 없는 컬럼을 읽는다). `ensureSchema`가 목록이 비면 `⚠️`로 알리게 했다. **"적용할 것이 없다"와 "적용할 목록을 못 찾았다"는 다른 이야기다.**

#### 통과 항목

| 확인 | 결과 |
|---|---|
| 패키징 모드 코드 루트(S3) | `REPO_ROOT = ...\win-unpacked\resources` — `.git` 검증이 남아 있었다면 여기서 거부됐다 |
| **마이그레이션 경로** | `loadMigrations()` 기본 경로에서 **4개 전부** 로드. 로그만으로는 증명이 안 돼(위 참조) 패키징된 `paths.mjs`·`schema.mjs`를 직접 import해 확인했다 |
| 두 루트 분리 | 코드 `resources\`, 데이터 `%LOCALAPPDATA%\StockDaemon`. **설치 폴더 안의 런타임 데이터 0건** |
| 데몬 기동(드라이런) | 정상. `state/`에 `daemon.pid`·`daemon-status.json`·`daily-risk.dryrun.json`·`mirror-cursor.json` 생성 |
| 계좌 잠금(S2) | 이전 CLI 실행이 남긴 stale을 `계좌 잠금 stale 감지 (pid …), 재사용`으로 통과 |
| 스냅샷 경로(S1) | 패키징된 `settle-day.mjs` + 설치 데이터 루트로 드라이런·실거래 양쪽 저장 확인 |
| 시크릿 유출 | 인스톨러에 `.env`·`state/`·`logs/`·`cache/`·`*.pid` **0건**. 실키 패턴은 `test-env-config.mjs`의 합성 픽스처뿐 |

**GUI 중지는 Windows에서 exit 핸들러를 돌리지 않는다** — `daemon.pid`와 계좌 잠금이 둘 다 남는다. 기존 동작이고(`daemonControl.ts:454` 주석이 이미 인정한다) 양쪽 다 stale 재사용으로 흡수된다. 두 잠금이 **같은 방식으로** 동작하는 것을 실물로 확인했다.

### 4.4 2.5 전체 리뷰 반영 (`code-reviewer`) — **차단 4건, 전부 S5**

S1·S3·S4는 차단 0건이었다. **넷 다 S5가 새로 만든 위험이거나 S5가 노출을 키운 것이다** — CLI를 원클릭 버튼으로 바꾸면 "손이 많이 가서 자연히 안 일어나던 일"이 쉬워진다는 것을 놓쳤다.

| 차단 | 왜 위험한가 | 조치 |
|---|---|---|
| ★★ **재배치가 멱등이 아니다** | 실행할 때마다 `holdingDays`가 +1이고, 그것이 `holdingDays > 5 && pnlPct < 2` 조건으로 **익일 시초가 전량 청산(eodExit)** 을 예약한다. CLI 시절엔 명령을 두 번 타이핑해야 했다 | `rolledOverAt`(지금까지 쓰기만 하고 **읽는 곳이 0건**이었다)을 읽어 같은 날 재실행을 거부. `--force`로만 통과 |
| **저장됐는데 화면은 "실패"** | 손절선 없는 포지션 경보가 `exit 1`이라 GUI가 실패로 접었다 → 사용자가 다시 누른다 → 위 결함 발동 | 종료 코드 3분화: `0=정상 · 1=실패(저장 안 됨) · 2=저장됨+경보`. 화면은 2를 `⚠️ 손절선 없는 포지션 있음`으로 표시 |
| **역방향 가드 부재** | 재배치가 도는 중 데몬 START가 통과했다. 데몬이 틱마다 `positions.json`을 덮어써 **손절선 상향이 유실**된다(후보 E-1). `premarket`은 프로브로 막는데 `rollover`만 없었다 | `setRolloverProbe()` 추가 — 양방향 배타 |
| **파티션이 조용히 누락** | 대상을 `daemon-status.json` 하나로 정했는데 그건 **오늘 마지막 기동 모드**다. 오전 실거래 → 오후 드라이런 테스트를 한 날엔 드라이런만 재배치하고 **실보유는 손대지 않은 채 "완료"** 로 끝난다. CLI 안내도 목록에서 뺐으므로 남은 경로가 없었다 | `rollover:status` 신설 — 두 파티션의 포지션 수·오늘 재배치 여부를 모두 보고. 반대편에 포지션이 남으면 경고 + 실행 버튼 |

**멱등성 결함은 실측으로 재현했다** (보유 4일 · 수익 +0.71% 포지션):

```
정상 1회  (4→5)   eodExit=null
두 번 클릭 (5→6)   eodExit=null
다음 날    (6→7)   eodExit=STALE_POSITION   ← 하루 일찍 청산 예약
```

함께 반영한 권고: main도 짝 맞추기를 검사(렌더러 비활성만 믿지 않는다) · `preview` boolean 필수(미지정을 "저장함"으로 접지 않는다) · 재배치 출력 `tail` 12→60줄(종목별 변경 내역이 본문이다) · `at` 표시 · `config.ts`의 `frontend/` 잔재 · 인스톨러에서 `test-*.mjs` 제외.

**이월:** 후보 N(익절가가 호가단위를 무시해 KIS가 주문을 거부한다)은 이번 커밋의 결함이 아니지만 **S5가 이 경로를 원클릭으로 만들어 노출을 키웠다** — 백로그에 그 사실을 적었다.

### 4.2 S2 리뷰 반영 (`code-reviewer`, 차단 0건)

차단은 없었지만 **전제가 틀린 것 하나**를 포함해 다섯 건을 고쳤다.

| 지적 | 조치 |
|---|---|
| ★ **`os.tmpdir()`이 재부팅으로 비워진다는 전제가 Windows에서 틀리다.** `%LOCALAPPDATA%\Temp`는 부팅 시 안 지워진다 → 강제 종료로 남은 잠금이 재부팅을 넘고, 그 pid를 무관한 프로세스가 재사용하면 **장중에 데몬이 영영 기동을 거부한다** | `isStale()`이 **부팅 시각**을 함께 본다 — 홀더의 `startedAt`이 부팅보다 이르면 그 프로세스는 이미 없다. `startedAt`이 없는 구버전 파일은 `isAlive` 하나로 판정(안전 방향) |
| stale 정리의 TOCTOU — 둘이 같은 stale을 보면 A의 `wx` 성공 뒤 B의 `unlink`가 그것을 지우고 B도 성공할 수 있다 | `wx` 성공 **직후 홀더를 재확인**한다. 우리 pid가 아니면 루프를 한 번 더 돈다 |
| `EEXIST` 외 쓰기 오류(EACCES·ENOSPC)로 기동이 막힌다 — 이 모듈 자신의 fail-open 원칙과 비대칭 | `{ degraded: true }`로 통과하되 **⚠️로 시끄럽게 알린다**(`daemon_logs`까지 올라간다). 같은 루트의 중복은 `daemon.pid`가 여전히 막는다 |
| **배선 회귀가 없다** — `daemon.mjs`의 호출 한 줄을 지워도 전건 통과한다 | 소스에서 호출 존재와 **순서**(pid 락 다음)를 검사한다. 호출을 실제로 지워 2건이 깨지는 것까지 확인했다 |
| 해시가 기밀 경계로 오해될 수 있다(8자리 계좌는 무염 sha256으로 초 단위 역산) | 주석에 한계를 명시 — `ls` 우회일 뿐이다 |

권고 중 **`skipped` 분기 제거**(no-op `release`가 있으므로 호출부가 분기할 이유가 없다)와 payload 클로저 인라인도 반영했다. 테스트의 `undefined` 케이스는 남겼다 — `''`와 같은 분기지만 `String(cano ?? '')`의 `?? ''`가 빠지면 `"undefined"`라는 문자열 계좌가 되어 잠금이 조용히 갈린다.

회귀는 27건 → **36건**이 됐다.

---

## 5. 리스크·검증

### 5.1 매매 무영향

- `engine/`에 붙는 것은 **S2의 잠금 하나**다. 손절·익절·주문 판정 함수는 건드리지 않는다.
- 잠금은 **기동 시점에만** 동작한다 — 틱 루프 안에 들어가지 않는다. 장중에 잠금 실패로 데몬이 멈추는 경로를 만들지 않는다.
- 회귀 5종(`test-gate` 114 · `test-supabase-mirror` 117 · `test-env-config` 79 · `test-account-lock` 36 · `test-glossary` 14) 전건 통과가 매 세션 조건이다.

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
