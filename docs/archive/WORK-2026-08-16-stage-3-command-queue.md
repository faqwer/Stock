# WORK — 단계 3: 명령 큐 + 원격 STOP

> **상위 설계:** [`SystemDesign.md`](../SystemDesign.md) §4.2(START/STOP 비대칭) · §5.3(명령 큐) · §6(데몬 프로토콜) · §9.3(STOP 반영 지연) · §12 단계 3
> **선행 단계:** 단계 2(모바일 웹 조회) · 단계 2.5(설치본 전환) — 둘 다 종결. 웹은 이미 authenticated 세션으로 Supabase를 읽고, 데몬은 이미 `service_role`로 push한다.
> **작성:** 2026-08-16 · **기획자:** trading-planner
> **상태:** 진행 중 · **규모:** M

---

## 0. 이 단계의 불변식

1. **START는 로컬 GUI만.** DB 레벨에서 강제한다 — `authenticated`의 INSERT 정책이 `command = 'STOP'`을 요구한다. 프론트 코드가 실수로도 `command: 'START'`를 넣지 못한다(§4.2).
2. **STOP은 웹도 허용.** 세션 탈취 시 최악은 "매매가 멈춤"이라 허용 가능(§4.2 근거).
3. **명령 소비는 멱등이다.** `idempotency_key` UNIQUE + claim-then-execute UPDATE로 폴링 중복·데몬 재기동 시 중복 실행이 없다.
4. **매매 인질 금지.** 명령 큐 조회 실패는 매매를 막지 않는다(§3.1 원칙과 동일). 미러 실패 원칙 확장.
5. **매매 사이클 중간에 STOP하지 않는다.** shutdown flag를 세우고, **holding pass·pending 해석이 끝난 tick 경계**에서 종료한다. in-flight 주문은 마지막까지 마감한다.
6. **`live` 스펙은 이번에 만들지 않는다.** START/STOP 정책은 `paper` 기준이며 `live` 승인 시 별도 재검토.
7. **`daemon_commands`는 Realtime publication에 등록하지 않는다** — §③-2 근거.

---

## ① 배경·범위

**웹은 지금 조회만 한다.** 사용자가 밖에 있을 때 "지금 뭐가 돌고 있는가"는 보이지만, PC로 돌아가지 않고는 데몬을 멈출 수 없다. §12 이행 순서상 다음이 "명령 큐 + STOP"이고, `SystemDesign.md` §5.3에 스키마·RLS·소비 규칙이 이미 확정돼 있다.

**이 단계가 하는 것:**
- `daemon_commands` 테이블 + START/STOP 비대칭 RLS 마이그레이션 (v5)
- 데몬의 명령 소비 루프 (claim-then-execute, 안전 종료 지점)
- 웹의 STOP 버튼 + 3단계 진행 표시("요청됨 → 데몬 수신 → 중지 완료")
- 회귀 테스트(RLS 실증 · 멱등성 · 경쟁 조건)

**이 단계가 안 하는 것:**
- 웹에서 START — DB가 막는다(§4.2)
- 전략 전환 명령 — 단계 4
- 자동 재기동·`electron-updater` — §11-8 미결
- STOP 후 자동 START 폴백 — 사용자가 로컬 GUI로 다시 켠다(§③-3)

---

## ② 세션 분할

**3세션.** 각 세션은 독립 커밋이며, 세션 종료 시점에 시스템이 정합적이다.

| 세션 | 요지 | 정합 조건 (중간에 끊겨도 시스템이 돌아가는가) |
|---|---|---|
| **S1** | 마이그레이션 v5 (`daemon_commands` + RLS) + `supabase-selftest.mjs` 검증 추가 | ✅ 데몬은 새 테이블을 아직 안 읽고, 웹은 아직 INSERT하지 않는다. 스키마만 올라간 상태. 매매·조회 무영향 |
| **S2** | 데몬 소비 루프 (`engine/commands.mjs` 신설) + tick 경계 shutdown flag | ✅ 아직 웹에 STOP 버튼이 없어 실질적 INSERT 소스가 없다. 명령이 없으면 소비 루프는 no-op. `daemon_commands`가 있으면 폴링만 도는 상태 |
| **S3** | 웹 STOP UI + 3단계 진행 표시 + `VITE_APP_MIN_SCHEMA_VERSION` 갱신 + e2e 회귀 테스트 | ✅ S1·S2가 모두 있어야 UI가 의미를 가진다. 이 세션 종료 = 단계 3 완료 |

**세션 하나가 끊겨도** 다음 세션이 아직 없는 상태로 시스템은 정합적으로 돌아간다. 이유:
- S1만 있으면 명령을 넣는 곳이 없다 → 큐가 빈 채로 유지된다
- S2까지 있으면 데몬이 폴링하지만 빈 결과라 no-op
- S3에서야 웹 → INSERT → 데몬 소비 왕복이 완성된다

---

## ③ 결정 (사용자 질의 10건에 대한 답과 근거)

### ③-1 세션 분할 근거
**S1(스키마)/S2(소비)/S3(UI+e2e).** S1 후 명령을 만들 곳이 없으므로 데몬을 아직 안 고쳐도 큐가 쌓이지 않는다. 반대로 S1 없이 S2·S3부터 하면 데몬이 존재하지 않는 테이블을 폴링해 로그 오염이 매 tick 난다. S1은 순수 DDL이라 S2·S3와 독립이고, S2와 S3는 서로 참조하지 않는다(폴링은 웹 없이도 돌고, 웹 UI는 소비 로직을 알 필요가 없다).

### ③-2 명령 큐 감지 방식 — **폴링 전용**
**폴링 10초 주기.** `postgres_changes` INSERT 구독은 쓰지 않는다.

근거:
- **CLAUDE.md 함정의 근거 확인:** 두 테이블(`positions`·`watchlist`) 구독을 막은 이유는 **DELETE 이벤트가 RLS를 우회**하기 때문이다(`0003_realtime_no_delete_leak.sql`). `daemon_commands`는 DELETE가 있는가?
  - **DELETE는 있다** — pending 상태의 낡은 명령을 정리하는 GC(§⑤-3)가 필요할 수 있다. 소프트 삭제(`status = 'expired'`)로 가면 DELETE가 없지만, 그 경로도 자산이 무한 성장한다.
  - **INSERT payload에도 위험이 있다.** RLS는 INSERT 이벤트에 적용되지만, `daemon_commands`의 authenticated SELECT가 열려 있어야 웹이 자기 명령의 결과(`status`·`result`)를 확인할 수 있다 → INSERT 페이로드가 authenticated에게 흘러도 새로 유출되는 것은 없다. 그러나 **RLS 필터가 미묘하게 바뀌는 순간 다시 위험해진다**.
- **`SystemDesign.md` §6이 이미 "폴링 권장"이라 명시.** "동시 연결 제한을 안 건드리고 재시작에 강건."
- **저비용.** 10초 폴링 = `select ... where claimed_at is null limit 5`. 응답 크기 0바이트가 대부분(빈 배열). Supabase 무료 티어 대역폭 무시 가능.
- **재기동 시 backlog 자동 처리.** 폴링이면 데몬이 다시 뜨는 순간 첫 tick이 모든 미소비 명령을 집어간다 — 별도 backlog 로직 불필요.

**결론:** `daemon_commands`는 Realtime publication에 **넣지 않는다**. §③-2 근거를 마이그레이션 SQL 주석과 selftest 실증에 못박는다.

### ③-3 STOP 후 데몬 재기동 UX
**웹은 STOP만 안내한다. 재기동은 로컬 PC 안내로 명시적으로 유도한다.**

- STOP 명령 상태가 `done`으로 바뀌면 웹 UI는 "중지 완료. 재기동은 PC에서 GUI를 여세요"를 표시한다.
- **자동 START 폴백 없음.** §4.2의 비대칭이 무너진다.
- 이건 UX 결함이 아니라 안전 설계다 — 사용자가 원격에서 STOP을 눌렀다는 것은 이상 상황을 감지했다는 뜻이고, 그 상황에서 자동 재기동은 손실 위험을 늘린다.
- 웹의 STOP 확인 다이얼로그에 "재기동은 PC에서만 가능합니다"를 문구로 넣는다(§⑤).

### ③-4 원격 STOP 시 데몬 종료 경로
**shutdown flag + tick 경계 종료.** `SIGTERM` 자기전송이 아니다.

이유:
- SIGTERM 핸들러가 `process.exit(0)`을 즉시 부르는데(daemon.mjs:173-177), tick 도중이면 in-flight 주문·`positions.json` 쓰기가 반쯤에서 잘린다.
- 대안: **모듈 스코프 `shutdownRequested = false` 플래그**. 명령 소비 루프가 `true`로 세운다. tick 루프의 진입점(`tick()` 시작)에서 이 플래그를 보고 다음과 같이 종료:
  1. 진행 중이던 홀딩 패스(`maybeHoldingPass`)와 pending resolve는 마친다
  2. **신규 진입 루프에는 진입하지 않는다** — 매도(손절·익절)와 pending 해제는 계속
  3. 다음 tick 시작 시 shutdown flag가 여전히 true면 정상 종료 경로(daemon.pid 해제 → `process.exit(0)`)를 태운다
- 카톡 알림 1건: "원격 STOP 수신 — 현재 tick 마감 후 종료합니다."

**"in-flight 완료 후 종료"의 상한:** 정상 tick 1회는 최장 20~40초(관심종목 15건 × limiter). shutdown flag 세워지고 나서 60초가 지나도 종료되지 않으면 `process.exit(1)`로 강제 종료 + 카톡 경보(fail-safe). 이 상한은 `SHUTDOWN_DEADLINE_SEC = 60` 상수로 둔다.

### ③-5 웹 STOP UI 배치
**`StatusBar` 옆이 아니라 `SafetyBanners` 아래 별도 컨트롤 카드.** 이유:
- `StatusBar`·`SafetyBanners`는 **읽기 전용 관측 컴포넌트**다 — 여기에 매매 제어를 얹으면 두 관심사가 섞인다.
- 신규 컴포넌트 `<DaemonStopControl>`를 `Main.tsx`의 `SafetyBanners` 바로 아래에 배치. 화면 최상단이라 사용자가 즉시 발견한다.
- **`hb?.running !== true`면 버튼 비활성** — 이미 안 도는 데몬을 세울 이유가 없다.
- **연타 방지:** 클릭 시 즉시 `disabled`로 잠그고 3초 지연 후 해제. UUID 기반 idempotency_key(§③-6)와 결합해 중복 INSERT가 나가도 서버에서 UNIQUE 위반으로 차단된다.
- **확인 다이얼로그:** "데몬을 중지합니다. 재기동은 PC에서만 가능합니다. 계속하시겠습니까?"
- **3단계 진행 표시:**
  - `요청됨` — INSERT 성공, `status = 'pending'`
  - `데몬 수신` — `claimed_at != null`, `status = 'claimed'`
  - `중지 완료` — `status = 'done'` 또는 하트비트 stale(60초) 감지
- 진행 상태는 웹이 자기 명령 id를 로컬 state로 기억하고 `daemon_commands`를 폴링(5초 주기, 명령 발행 후 최대 3분)한다.

**신규 화면에도 `StatusBar`·`SafetyBanners`가 붙어야 한다는 CLAUDE.md 함정 준수** — `<DaemonStopControl>`을 신규 라우트로 만들지 않고 `Main.tsx` 내부 배치로 해결한다.

### ③-6 멱등성 키 생성 규칙
**UUID(crypto.randomUUID) + 사용자 재시도 시 신규 키.**

- 웹은 각 STOP 버튼 클릭마다 새 UUID를 생성한다. 같은 클릭에서 나온 INSERT 재시도(네트워크 오류 등)는 같은 키를 재사용한다 → 서버가 UNIQUE로 접는다.
- 자동 재발행 없음. "요청됨"에서 5분 지나도 `claimed_at`이 null이면 웹이 "데몬 미응답 — 다시 시도하겠습니까?" 프롬프트를 띄운다. 재시도 시 새 UUID.
- **`(userId + timestamp)` 형태는 거부한다** — 밀리초 충돌·시계 조작·다중 탭 동시 클릭에 취약. UUID는 8·9·10 어느 것도 걱정하지 않아도 된다.

**RLS 정책 (§⑤-1 SQL 참조):**
- `authenticated` INSERT: `command = 'STOP' AND requested_from = 'web'` 강제
- `authenticated` SELECT: **자기 명령 결과를 봐야 하므로 열어둔다.** 어차피 웹은 이 프로젝트의 데이터만 본다(1인 1프로젝트)
- `authenticated` UPDATE/DELETE: **정책 없음 = 차단.** 데몬만 update한다(service_role)
- `anon`: 정책 없음 = 전면 차단. START도 STOP도 못 넣는다

### ③-7 `VITE_APP_MIN_SCHEMA_VERSION` 갱신
**S3에서 `3` → `5`로 올린다.** v5 스키마가 있어야 STOP INSERT가 가능하기 때문이다.

**페일 다운 정책:**
- v5 미달인 웹 클라이언트: `versionSkewOf`가 이미 배너를 띄운다(`schema: true`). 현행 배너 문구가 "일부 값이 비어 보일 수 있습니다"인데, **STOP 버튼도 잠근다** — 스키마가 낮으면 INSERT가 42P01(테이블 없음)로 실패한다. 배너 문구를 "일부 값이 비어 보일 수 있습니다. **원격 중지 기능도 사용 불가.**"로 갱신.
- v5 이상: 정상 동작.
- v4 이하 데몬에 v5 웹: 데몬이 새 테이블을 안 읽으므로 STOP이 큐에 쌓이기만 함. 이건 §8.2 버전 스큐의 정상 동작 — 데몬 업데이트 배너가 이미 뜬다.

### ③-8 회귀 테스트 범위
**신규 파일 `scripts/test-command-queue.mjs`** 를 만든다. 기존 `test-supabase-mirror.mjs`(117건)에 얹지 않는다 — 그 파일은 이미 selftest 자식 프로세스 3회로 17초 걸린다. 명령 큐 회귀는 별도 관심사(RLS·경쟁·멱등)라 파일을 가른다.

**추가로 `supabase-selftest.mjs`에 절 [6] 신설** — 실계정 실증(§⑤-4).

포함:
- **RLS 실증** (Supabase 인스턴스 필요 시나리오)
  - anon 키로 START INSERT 시도 → 401/403
  - anon 키로 STOP INSERT 시도 → 401/403
  - authenticated로 START INSERT 시도 → RLS 위반
  - authenticated로 STOP INSERT → 성공
- **claim-then-execute 경쟁** (오프라인, PostgREST 모킹)
  - 두 데몬이 동시 폴링 → 하나만 획득 (`claimed_at IS NULL AND returning *`)
  - idempotency_key 중복 INSERT → 409
- **shutdown flag 경로** (오프라인, daemon 모듈 단위 테스트)
  - flag 세워진 tick에서 신규 진입 스킵
  - flag 세워지고 60초 후 강제 종료 상한
- 목표 케이스 수: 약 20~30건. RLS 실증은 selftest에 얹혀 실계정 필요(1건).

### ③-9 파일 배치
**신설:**
- `engine/commands.mjs` — 명령 폴링·claim·실행·결과 기록. `engine/mirror/`에 얹지 않는 이유는 미러는 push 전용이고 명령 큐는 pull이라 관심사가 다르다. 또 미러는 실패해도 매매를 안 막지만, 명령 큐 실패도 마찬가지지만 **원격 STOP은 안전에 직결**이라 로그·경보 정책이 다르다.
- `supabase/migrations/0005_daemon_commands.sql`
- `scripts/test-command-queue.mjs`
- `frontend/src/components/DaemonStopControl.tsx`
- `frontend/src/hooks/useDaemonCommand.ts` — INSERT + 결과 폴링

**수정:**
- `engine/daemon.mjs` — shutdown flag · commands 폴링 tick · 강제 종료 상한. 신규 진입 게이트에 `if (shutdownRequested) break` 추가(3곳)
- `frontend/src/routes/Main.tsx` — `<DaemonStopControl>` 배치
- `frontend/.env.example` — `VITE_APP_MIN_SCHEMA_VERSION=5`
- `scripts/supabase-selftest.mjs` — [6] `daemon_commands` 실증 절 신설

**건드리지 않음:**
- `gui/main/daemonControl.ts` — 로컬 STOP은 여전히 SIGTERM/spawn kill. **원격 STOP과 경로가 다르다** — 로컬은 자기 자식이라 즉시 죽여도 되고(§daemonControl.ts:479-481 주석), 원격은 데이터 무결성 때문에 tick 경계까지 기다린다.
- `engine/mirror/` — 명령 큐는 pull 채널이라 미러(push) 코드와 섞지 않는다.

### ③-10 `supabase-selftest.mjs` 갱신
**절 [6] `명령 큐 (v5)` 신설.** 확인 항목:
- v5가 적용됐는가 (`select 1 from daemon_commands limit 1`)
- **anon으로 STOP INSERT 시도 → 실패** (`command IN` 제약이 아니라 RLS로 막힘 확인)
- **anon으로 START INSERT 시도 → 실패**
- **service_role로 START INSERT → 성공** (데몬이 원격 UI에서 자기 자신을 켤 수 있게 하는 경로가 있다면 남겨두는 옵션. 지금은 UI가 없어 실사용 안 함 · 그러나 정책은 열려 있다)
- **`daemon_commands`가 Realtime publication에 등록되지 않았는지 확인** — §③-2 근거. `realtime_publication_status()` RPC(v4)가 반환하는 목록에서 이 이름이 나오면 유출 위험. CLAUDE.md 함정("replica identity full")과 같은 회귀 방지 축.

이 절이 통과하지 못하면 selftest 전체가 exit 1(기존 원칙 §17).

---

## ④ 세션별 변경 대상 파일

### S1 — 마이그레이션 v5 + RLS + selftest 검증

**신설:**
- `supabase/migrations/0005_daemon_commands.sql`
  - `CREATE TABLE daemon_commands (...)` — §5.3 스키마 그대로
  - `ALTER TABLE ... ENABLE ROW LEVEL SECURITY`
  - INSERT policy `web_stop_only` — `authenticated`, `command = 'STOP' AND requested_from = 'web'`
  - SELECT policy — `authenticated`, `USING (true)` (자기 명령 결과 조회)
  - **주석에 §③-2 근거 못박기** — Realtime publication에 넣지 않는 이유
  - **`insert into schema_version (version) values (5)` + `notify pgrst, 'reload schema'`**

**수정:**
- `scripts/supabase-selftest.mjs` — 절 [6] 신설 (§③-10 항목)

**완료 조건:**
- `node --env-file=.env scripts/supabase-selftest.mjs`가 v5까지 자동 적용 후 [6] 통과
- 실계정에서 anon으로 STOP INSERT 시도가 실패하는 로그 확인 (실증)
- 이 세션 종결 시 매매·조회 완전 무영향 (테이블만 존재)

### S2 — 데몬 소비 루프 + shutdown flag

**신설:**
- `engine/commands.mjs`
  - `pollAndConsume(cfg, { onStop })` — 10초 주기 스케줄러
  - claim SQL: `UPDATE daemon_commands SET claimed_at = now(), status = 'claimed' WHERE id = $1 AND claimed_at IS NULL RETURNING *`
  - STOP 처리: `onStop()` 호출 → shutdown flag 세움 → 결과 UPDATE (`status = 'done'`, `done_at = now()`, `result = '수신 · 종료 예약'`)
  - START는 service_role에서만 오므로 웹 경로는 없다. 방어적으로 `command === 'START'`면 no-op + 결과에 "START는 로컬 GUI에서만 처리됩니다" 기록
  - 폴링 실패는 로그만 남기고 다음 주기 재시도 (미러 정책 확장)

**수정:**
- `engine/daemon.mjs`
  - 모듈 스코프 `let shutdownRequested = false`
  - `tick()` 시작부에 `if (shutdownRequested) { await finalizeShutdown(); return }` 배치. `finalizeShutdown`은 daemon.pid 해제 → `process.exit(0)`
  - 신규 진입 게이트(daemon.mjs:311-316)의 `canOpenNewPosition() && !dailyLossTripped && !entryFrozen` 3항목에 `&& !shutdownRequested` 추가
  - 관심종목 루프 안(daemon.mjs:327 `if (entryFrozen || dailyLossTripped || !canOpenNewPosition()) break`)에 `|| shutdownRequested` 추가
  - `main()`에서 `initMirror` 이후 `startCommandPoller({ onStop: () => { shutdownRequested = true; log('...'); notifySafe(...) }})` 호출
  - `SHUTDOWN_DEADLINE_SEC = 60` — flag 세워진 후 이 시간이 지나면 `process.exit(1)` + 카톡 fail-safe

**완료 조건:**
- 데몬 드라이런 기동 후 수동으로 `daemon_commands`에 STOP INSERT → 다음 10초 안에 `claimed_at`이 찍히고, tick 경계에서 정상 종료
- 신규 진입 루프가 shutdown flag 세워진 상태에서 진입 시도를 스킵하는지 로그 확인
- 이 세션 종결 시 웹에는 여전히 STOP 버튼이 없으므로 실운용 무영향 (수동 SQL 테스트만 가능)

### S3 — 웹 STOP UI + 3단계 표시 + e2e

**신설:**
- `frontend/src/components/DaemonStopControl.tsx`
  - 확인 다이얼로그 (§③-5 문구)
  - `useDaemonCommand` 훅 호출 → 진행 3단계 표시
  - `hb?.running !== true`면 버튼 disabled
- `frontend/src/hooks/useDaemonCommand.ts`
  - `insertStop()` — `crypto.randomUUID()`로 idempotency_key 생성, INSERT
  - 결과 폴링(5초 주기, 최대 3분) — `pending → claimed → done` 전이 감지
- `scripts/test-command-queue.mjs` (§③-8 항목)

**수정:**
- `frontend/src/routes/Main.tsx` — `<SafetyBanners>` 아래 `<DaemonStopControl>` 배치. `StatusBar`는 그대로.
- `frontend/.env.example` — `VITE_APP_MIN_SCHEMA_VERSION=5`
- `frontend/src/lib/version.ts` — 스키마 스큐 배너 문구에 "원격 중지 기능도 사용 불가" 추가

**완료 조건:**
- `node scripts/test-command-queue.mjs` 전건 통과
- 실기기(모바일)에서 STOP 클릭 → 데몬 종료 → 재기동 안내 표시까지 실측
- Vercel 배포 확인 (`VITE_APP_MIN_SCHEMA_VERSION=5` 환경변수 반영)

---

## ⑤ 회귀 테스트 계획

### ⑤-1 SQL 실증 (S1, selftest 절 [6])
- v5 스키마 적용 확인
- anon으로 STOP INSERT → 실패 로그
- anon으로 START INSERT → 실패 로그
- `daemon_commands`가 Realtime publication에 없음 (v4 RPC 활용)

### ⑤-2 오프라인 단위 테스트 (S3, `test-command-queue.mjs`)
- claim-then-execute 경쟁 조건 (모킹): 두 데몬 동시 폴링 → 하나만 획득
- idempotency_key 중복 → 409 UNIQUE 위반
- shutdown flag 세워진 tick에서 신규 진입 스킵 (daemon.mjs 모듈 단위)
- `SHUTDOWN_DEADLINE_SEC` 상한 (모의 시계): 60초 후 강제 종료

### ⑤-3 e2e 실기기 (S3 완료 시점, 1회)
- 데몬 드라이런 기동
- 모바일 웹 STOP 클릭 → 확인 다이얼로그 → 실행
- 3단계 표시 전이 관측 (요청됨 → 데몬 수신 → 중지 완료)
- 데몬 로그에 "원격 STOP 수신 · 현재 tick 마감 후 종료" 확인
- 재기동 안내 표시 확인

### ⑤-4 기존 회귀 재실행 (전 세션)
- `scripts/test-supabase-mirror.mjs` (117건) — 스키마 변경으로 인한 부수 영향 확인
- `scripts/test-gate.mjs` (114건) — daemon.mjs 수정이 진입 게이트 회귀를 안 냈는지

---

## ⑥ 완료 정의

**단계 3 종결 조건:**

1. `supabase/migrations/0005_daemon_commands.sql` 배포되어 실계정에서 자동 적용됨
2. `supabase-selftest.mjs`가 절 [6] 포함 통과
3. `engine/commands.mjs`가 데몬 기동과 함께 폴링 시작 · shutdown flag 경로 실측 통과
4. 웹의 `<DaemonStopControl>`가 3단계 진행 표시로 실기기에서 STOP 성공
5. `test-command-queue.mjs` 전건 통과
6. `VITE_APP_MIN_SCHEMA_VERSION = 5` 반영 (frontend/.env.example · Vercel 환경변수)
7. `CLAUDE.md` 최상단 "이행 단계" 표시가 `단계 3`을 `~~` 취소선으로 마감
8. `CLAUDE.md` "직전 종결"에 이 스펙 추가 (이전 것을 밀어냄)
9. 이 스펙을 `docs/archive/`로 이동 + 살아 있는 문서 링크 업데이트
10. `SystemDesign.md` §12 표에서 단계 3을 "✅ 완료"로 갱신

---

## ⑦ 위험·리뷰 관문

**규모 M · 위험 중간** (SystemDesign §12 판정 그대로: "주문 경로에 닿음").

**차단 리뷰 대상 (code-reviewer 게이트):**
- `race:` — claim-then-execute UPDATE의 원자성 · shutdown flag 세팅 순서
- `atomic:` — 신규 진입 스킵 게이트가 3곳 모두 shutdown flag를 보는지
- `idem:` — idempotency_key UNIQUE 위반 처리 · 중복 STOP INSERT 시 서버 응답 처리
- `stoploss:` — shutdown 경로가 손절 감시를 조기 종료하지 않는지 (**shutdown 시에도 매도·pending 해제는 계속. 신규 진입만 스킵**)
- `guess:` — RLS 정책 검증을 실증으로 하는지 (selftest 절 [6])
- `secret:` — 웹 코드에 service_role 키가 새지 않는지 (anon만 씀)
- `live:` — 이 스펙이 `live` 모드 가정을 추가하지 않는지

**리뷰 없이 커밋 금지 (CLAUDE.md 워크플로우 D-3):**
- `engine/daemon.mjs` · `engine/commands.mjs` 수정은 예외 없이 리뷰
- 마이그레이션 SQL은 부트스트랩 이후 되돌리기 어려우므로 리뷰 필수 — 되돌리는 유일한 방법은 v6 신규 마이그레이션이다

**사용자 확인 지점:**
- **없음.** SystemDesign §5.3·§4.2·§12에서 스키마·정책·범위가 이미 확정됐다. 이 스펙은 그 확정을 세션 분할과 소비 로직 결정으로 옮긴 것뿐이다.

---

## 부록: `daemon_commands` 마이그레이션 스켈레톤 (참고용)

engineer가 참조할 SQL 조각. 최종 형태는 구현 시 확정.

```sql
-- 0005_daemon_commands.sql
-- SystemDesign §5.3 · §4.2 · WORK-2026-08-16-stage-3-command-queue.md ③-2

create table if not exists public.daemon_commands (
  id              bigserial primary key,
  command         text not null check (command in ('START','STOP')),
  idempotency_key text not null unique,
  requested_at    timestamptz not null default now(),
  requested_from  text,
  claimed_at      timestamptz,
  done_at         timestamptz,
  status          text not null default 'pending'
                    check (status in ('pending','claimed','done','failed')),
  result          text
);

alter table public.daemon_commands enable row level security;

-- 웹(authenticated)은 STOP만 넣는다 — §4.2 강제 지점
create policy web_stop_only on public.daemon_commands
  for insert to authenticated
  with check (command = 'STOP' and requested_from = 'web');

-- 자기 명령 결과 조회 — 3단계 진행 표시가 이 SELECT를 폴링한다
create policy read_own_commands on public.daemon_commands
  for select to authenticated
  using (true);

-- START는 service_role에서만 (별도 policy 없음 = 차단)

-- ★ **Realtime publication에 등록하지 않는다** — 폴링 채널이다.
--   근거: WORK-2026-08-16 §③-2. postgres_changes DELETE의 RLS 우회 위험은
--   `daemon_commands`에도 적용될 수 있으며(향후 GC 도입 시), 폴링으로 얻는 이득이
--   ("동시 연결 제한 회피 · 재시작 강건 · 재기동 시 backlog 자동 처리") 이미 충분하다.

insert into public.schema_version (version) values (5) on conflict do nothing;
notify pgrst, 'reload schema';
```
