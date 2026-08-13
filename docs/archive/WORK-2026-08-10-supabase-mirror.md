# WORK — 단계 1: Supabase 미러 (읽기 전용)

> **상위 설계:** [`SystemDesign.md`](../SystemDesign.md) §5(데이터 모델) · §6(데몬↔Supabase 프로토콜) · §8.1(스키마 마이그레이션) · §12 단계 1
> **작성:** 2026-08-10 · **범위:** 데몬이 자기 상태를 자기 Supabase로 **단방향 push**한다. 매매 로직 변경 0.

---

## 0. 이 단계의 불변식

1. **로컬 파일이 SSOT다.** Supabase는 조회용 미러다. 클라우드가 비어 있어도, 응답하지 않아도 매매는 정상 동작해야 한다(§3.1).
2. **미러는 매매를 인질로 잡지 않는다.** push 실패·타임아웃·네트워크 단절 중 어느 것도 tick을 지연시키거나 중단시키지 않는다. 실패는 로그만 남기고 다음 주기에 재시도한다(§6).
3. **KIS 앱키·카톡 토큰·`service_role` 키는 로컬 `.env`를 벗어나지 않는다.** 클라우드에 올라가는 것은 데몬이 만들어낸 *결과*뿐이다(§2 불변식 1).
4. **드라이런은 실거래 화면을 오염시키지 않는다.** 로컬의 `*.dryrun.json` 분리에 대응하는 `dry_run` 축이 DB에도 있어야 한다(§5.4).
5. **RLS는 선택이 아니다.** `anon` 키는 공개돼도 되는 값이라는 전제가 RLS 위에 서 있다(§4.1).

---

## 1. 확정된 구현 결정

### 1.1 의존성 0 — `@supabase/supabase-js`를 쓰지 않는다

리포 루트에 `package.json`이 없다. `engine/`·`scripts/`는 지금까지 **npm 의존성 없이** 순수 Node로 돌아왔고, `engine/kis/*.mjs`도 전역 `fetch`를 직접 쓴다.

미러가 필요로 하는 것은 PostgREST에 대한 **HTTP 요청 5종**(select · upsert · insert · delete · rpc)뿐이다. SDK를 넣으면 루트에 `package.json` + `node_modules`가 생기고, Electron 패키징(`extraResources`, 단계 2.5)에 그 트리를 함께 넣어야 한다. 사다리 4번(플랫폼 기능)에서 끝난다 → **Node 20 내장 `fetch`.**

### 1.2 스키마 부트스트랩은 1회 수동, 이후는 자동 (§8.1의 한계)

§8.1은 "데몬이 기동 시 `schema_version`을 확인하고 순차 마이그레이션을 자동 적용한다"고 정한다. 그러나 **PostgREST는 DDL을 실행하지 않는다** — `service_role` 키로 접근 가능한 것은 REST 인터페이스뿐이고, 거기엔 `CREATE TABLE`이 없다.

DDL 통로를 여는 방법은 SQL을 실행할 수 있는 함수를 하나 만들어 두고 RPC로 부르는 것인데, **그 첫 함수를 만들 API가 없다.** 따라서:

| 시점 | 누가 | 무엇을 |
|---|---|---|
| 최초 1회 | 사용자 | Supabase 대시보드 → SQL Editor에 `supabase/0000_bootstrap.sql` 붙여넣고 실행 |
| 이후 매 기동 | 데몬 | `schema_version` 조회 → 밀린 마이그레이션을 `exec_sql` RPC로 순차 적용 |

부트스트랩이 안 된 프로젝트를 만나면 데몬은 **미러만 비활성화**하고 붙여넣을 파일 경로를 로그에 찍는다. 기동을 막지 않는다 — 미러는 매매의 전제가 아니다.

> **`exec_sql`은 권한 상승이 아니다.** `service_role`은 이미 RLS를 우회하는 DB 전권 키다. 다만 함수 생성 시 Postgres가 **PUBLIC에 EXECUTE를 기본 부여**하므로, 부트스트랩 SQL은 `public`·`anon`·`authenticated`에서 명시적으로 REVOKE하고 `service_role`에만 GRANT한다. **이 REVOKE를 빠뜨리면 anon 키를 아는 사람이 DB 전권을 얻는다.**

### 1.3 push는 tick 밖에서 돈다 — 코얼레싱 큐

미러 호출을 tick 안에서 `await`하면 클라우드 지연이 그대로 손절 판정 지연이 된다(`POLL_HOLDING_SEC`가 10초인데 HTTP 하나가 8초를 먹을 수 있다). §6의 "매매를 막지 않는다"를 **구조로** 보장한다.

- 데몬은 `mark*()`를 호출한다. **동기 함수이며 즉시 반환한다** — 최신 스냅샷을 슬롯에 얹고 dirty 플래그만 세운다.
- 별도 드레인 루프가 `MIRROR_FLUSH_SEC`(기본 2초)마다 dirty한 것만 push한다. 성공해야 플래그를 내린다.
- **코얼레싱이 핵심이다.** 같은 종류의 push가 밀리면 큐가 자라는 대신 **마지막 값만 남는다** — 오프라인 30분 뒤 복귀해도 밀린 요청 900건이 아니라 최신 1건을 보낸다.
- 모든 요청에 `AbortSignal.timeout()`(기본 8초)이 걸린다. 무응답 서버가 드레인 루프를 영구 점유하지 못한다.

### 1.4 주문·체결은 커서로 멱등하게 밀어올린다

`state/trades.jsonl`은 append-only다. 여기서 `orders`(주문 전송)와 `fills`(`FILL_CONFIRMED`)를 파생시킨다.

- 진행 위치를 `state/mirror-cursor.json`에 남긴다. **push 성공 시에만 전진한다** → 실패는 다음 주기에 같은 줄을 다시 보낸다.
- 재전송이 중복 행을 만들지 않도록 각 행에 `client_key`(UNIQUE)를 둔다: `` `${orderId}|${ts}` ``. 삽입은 `Prefer: resolution=ignore-duplicates`로 보낸다 → **재시도·데몬 재기동·커서 파일 소실 어느 경우에도 중복이 생기지 않는다.**
- **최초 실행 시 전체 이력을 밀어올리지 않는다.** 커서 파일이 없으면 **오늘(KST) 첫 레코드**부터 시작한다. 미러의 목적은 "지금 무슨 일이 일어나고 있는가"이고, 과거 이력의 백필은 이 단계의 요구가 아니다.

### 1.5 하트비트

30초 주기(§6). 단일 행(`id = 1`) upsert. `running`은 정상 종료(15:40 루프 이탈) 시 마지막으로 `false`를 쓴다.

**SIGINT/SIGTERM에서는 쓰지 않는다.** 기존 시그널 핸들러는 PID lock을 동기적으로 지우고 즉시 `process.exit(0)`한다 — 여기에 비동기 HTTP를 끼워 넣으면 종료 경로가 네트워크에 의존하게 된다. 강제 종료·크래시·정전은 어차피 `running=false`를 남길 수 없으므로, **웹의 생사 판정은 `last_seen_at` 신선도가 담당한다**(§9.1, 임계 N은 §11-4 미결).

### 1.6 §5.4에서 벗어난 부분 (전부 의도적)

| 항목 | §5.4 | 이 구현 | 이유 |
|---|---|---|---|
| `positions` PK | `ticker` | `(ticker, dry_run)` + `dry_run` 컬럼 | **§5.4 문서에 `positions.dry_run`이 빠져 있다.** 없으면 드라이런 세션 한 번이 실보유 미러를 통째로 덮어쓴다 — 로컬에서 `positionsPath()`가 파일을 가르는 바로 그 사고다. §5.4 본문이 요구하는 원칙("이 컬럼이 없으면 언젠가 테스트가 실계좌 화면을 오염시킨다")을 가장 중요한 테이블에 적용한 것 |
| `watchlist`·`daily_risk` PK | `ticker` / `trade_date` | `(…, dry_run)` | 같은 이유. 축을 테이블마다 다르게 두면 소비자가 매번 다시 판단해야 한다 |
| `positions.market` | `not null` | nullable | 로컬 포지션 객체에 `market`이 없다(계획 후보에만 있다). 없는 값을 지어내지 않는다 — 운영규칙 1 |
| `positions.entered_at timestamptz` | timestamptz | `entry_date date` | 로컬 `entryDate`가 `YYYY-MM-DD`(KST)다. timestamptz로 승격하면 없는 시각 정보를 만들어내게 된다 |
| `positions.trailing_stop` | 없음 | `jsonb` 추가 | 로컬 `trailingStop`은 `{activateAtPct, trailPct, active, peakPrice}` 객체다. 트레일링 발동 여부는 화면이 보여줘야 할 상태다 |
| `positions.pending` | 없음 | `boolean` 추가 | 미체결 주문이 붙어 있으면 손절·익절 판정이 **건너뛰어진다**. 화면이 "지금 감시 중이 아님"을 알 수 있어야 한다 |
| `fills.order_id bigint → orders(id)` | FK | `ord_no text` | 로컬에는 KIS 주문번호만 있다. FK를 채우려면 fill마다 orders 조회 왕복이 생긴다. 조인은 `ord_no`로 충분하다 |
| `orders`·`fills` | — | `client_key text unique` 추가 | 재전송 멱등성(§1.4). 이게 없으면 재기동마다 체결 이력이 중복된다 |
| `regime.trade_date` | date PK | 그대로 | `dry_run` 없음 — 국면은 시장 사실이지 매매 산출물이 아니다 |
| `market_index` | 정의됨 | **만들지 않는다** | §11-5(지수 소스·push 주기) 미결. 스키마만 먼저 만들면 아무도 안 쓰는 빈 테이블이 남는다 |
| `watchlist.gate_*` | 정의됨 | 컬럼만 만들고 채우지 않는다 | 게이트 판정 결과 저장은 §7.3/단계 4 몫. 단계 2 웹이 컬럼 부재로 깨지지 않도록 자리만 잡아 둔다 |
| `strategies`·`settings`·`daemon_commands` | 정의됨 | **만들지 않는다** | 각각 단계 4·단계 3. `strategies.params` 스키마는 §11-1 미결이며 **값을 추측으로 만들지 않는다** |

---

## 2. 산출물

```
supabase/
├─ 0000_bootstrap.sql          ← 사용자가 SQL Editor에 1회 붙여넣기
└─ migrations/
   └─ 0001_init.sql            ← 데몬이 자동 적용

engine/
├─ version.mjs                 ← DAEMON_VERSION (하트비트·버전 스큐 §8.2)
└─ mirror/
   ├─ rest.mjs                 ← PostgREST HTTP 계층 (설정·타임아웃·에러 정규화)
   ├─ map.mjs                  ← 로컬 JSON → DB row 매핑 (순수 함수)
   ├─ schema.mjs               ← 부트스트랩 감지 + 순차 마이그레이션
   └─ index.mjs                ← mark*() 공개 API + 코얼레싱 드레인 루프

scripts/
├─ supabase-selftest.mjs       ← 실연결 점검 CLI (연결·스키마·왕복)
└─ test-supabase-mirror.mjs    ← 오프라인 회귀 테스트 (스텁 HTTP 서버)
```

`engine/daemon.mjs`에 붙는 훅은 **`mark*()` 호출 6곳 + 기동/종료 2곳**이다. 판정 로직에는 한 줄도 넣지 않는다.

---

## 3. 환경변수

| 키 | 필수 | 설명 |
|---|:---:|---|
| `SUPABASE_URL` | — | `https://<ref>.supabase.co`. 없으면 미러 전체가 비활성 |
| `SUPABASE_SERVICE_ROLE_KEY` | — | **service_role** 키. RLS를 우회한다 — 절대 브라우저·프론트로 보내지 않는다 |
| `MIRROR_FLUSH_SEC` | — | 드레인 주기(기본 2) |
| `MIRROR_HEARTBEAT_SEC` | — | 하트비트 주기(기본 30) |
| `MIRROR_TIMEOUT_MS` | — | 요청 타임아웃(기본 8000) |

**둘 다 비어 있으면 미러는 조용히 꺼진다.** 이것이 기본 상태이며, 기존 사용자의 동작은 바뀌지 않는다.

GUI 설정 화면에 `SUPABASE_URL`·`SUPABASE_SERVICE_ROLE_KEY` 두 칸이 붙는다(`settings.ts:94`의 예약 주석대로). 서비스 키는 `secret: true` — 저장 후 화면으로 돌아오지 않는다.

---

## 4. 검증

- `node scripts/test-supabase-mirror.mjs` — 오프라인 **83건**. 매핑 순수 함수 + 스텁 HTTP 서버로 REST 계층·커서·코얼레싱·실패 격리를 검증한다. **Supabase 계정이 없어도 돈다.**
- `node --env-file=.env scripts/supabase-selftest.mjs` — 실연결. 부트스트랩 여부 → 마이그레이션 적용 → 하트비트 왕복 → RLS까지 확인하고 결과를 사람이 읽을 수 있게 찍는다.
- `node --env-file=.env engine/daemon.mjs --dry-run --once` — 데몬 경로 실측. `dry_run=true` 행만 생겨야 한다.

### 실측 결과 (2026-08-10)

전부 통과했다 — 부트스트랩 1회 → 마이그레이션 v1 자동 적용 → 하트비트 왕복 → **anon 키로는 안 읽힘(RLS)** → 데몬 `--dry-run --once` 왕복(하트비트 `running=false`·포지션·일일리스크·국면·경보로그가 `dry_run=true` 파티션에).

**실측이 잡은 결함 (수정 완료)**

`daemon_logs`가 비어 있었다. `initMirror`는 잔고 대조·손절선 점검 **뒤**에 오는데(§1.3의 이유와 같다 — 클라우드 왕복이 손절 감시 준비를 지연시키면 안 된다), 정작 원격 지원에 가장 필요한 경보 — `warnIfStopLossUnarmed`("손절 감시 없음")와 잔고 대조 불일치 — 가 **전부 그 앞에서 난다.** 활성화를 기다리는 `markLog`는 그 줄들을 통째로 버리고 있었다.

→ **`markLog`만 다른 `mark*()`와 달리 초기화 전에도 버퍼링한다.** 활성화되면 밀어 올리고, 미러를 안 쓰기로 확정되면 `initMirror`가 큐를 비운다(버퍼가 하루 종일 남지 않게).

---

## 5. 비용 (제0원칙)

Supabase **무료 티어** 안에서 끝난다. 사용자마다 자기 프로젝트이므로 서로 영향이 없다.

- Realtime 구독을 쓰지 않는다(폴링·push) → 동시 연결 제한 무관
- 쓰기량: 하트비트 30초(장중 6.5시간 ≈ 780건) + 변경 시 포지션 push + 체결 건당 1행. 하루 수천 행 수준으로 무료 대역폭·용량에 여유가 크다
- 데몬이 매일 쓰므로 무활동 일시정지에 걸리지 않는다

**유료 전환 요소 없음.** 초과 시 Supabase 무료 티어는 과금하지 않고 제한·정지한다.

---

## 면책

본 시스템은 투자 자문을 제공하지 않는다. 모의투자 성과는 실거래를 보장하지 않는다.
