# 스펙: 후보 GJ — KIS 토큰 무효 응답 시 캐시 폐기 + 다음 호출 재발급

> 상태: ✅ **종결 2026-12-20** — 스펙 2회차(1회차 → 사용자 판정 Q1~Q3 반영) · 구현 · 리뷰 차단 0 · 실물 확인 완료 · 커밋 · 사용자 지시 *"GJ 진행"* (2026-12-20) · 백로그 [후보 GJ](WORK-NEXT-backlog.md) · 워크플로우 D
> 크기 S · ⚠️ 매매 경로(`engine/kis`) · 목적 축 = **손절 감시 가용성**
> 2회차 변경: 데몬 텔레그램 1건/일(규칙 8) · `scripts/get-price.mjs` 토큰 캐시 사본 제거(규칙 9~11) · 게이트 `G-GJ6`·`G-GJ7` 추가 · 판정 절 확정

## 목적

KIS 가 캐시 만료 전에 토큰을 무효로 돌려줘도(`EGW00121`·`EGW00123`), **만료 시각까지 KIS 호출 전멸(= 손절 감시 0)** 로 가지 않고 다음 호출에서 새 토큰으로 복구한다.

## 실측 근거 (2026-12-20 home_pc · 모의 · `FHKST01010100` · 각 1건)

| 경우 | HTTP | `msg_cd` |
|---|---|---|
| 임의 문자열 토큰 | 500 | `EGW00121` (유효하지 않은 token) |
| 만료된 토큰(만료 39초 뒤 사용) | 500 | `EGW00123` (기간이 만료된 token) |
| 같은 앱키로 새 토큰 발급 뒤 옛 토큰(자기 만료 전) | 200 · `MCA00000` | 정상 |

- **"다른 PC·프로세스 재발급이 옛 토큰을 끊는다" 는 재현되지 않았다.** 백로그의 첫 발생 경로는 기각. 6시간 경과 재발급 케이스는 미실측(같은 결로 추정 · 이 스펙의 전제가 아니다).
- 남은 발생 경로(추정): 로컬 시계 보정(캐시 `expiresAt` 은 로컬 시각 기준) · KIS 측 강제 폐기·점검 · 사용자 수동 폐기(`revokeP`) · 캐시 파일과 서버 만료의 어긋남. 빈도는 낮고 **결과는 하루치 손절 감시 0** 이라 크기 S 로 막는다.
- 공식 문서: 유효 24h · 1일 1회 원칙 · **6시간 이내 재요청은 기존 토큰을 그대로 돌려준다** → 재발급이 *같은 무효 토큰* 을 돌려줄 수 있다(규칙 6 이 루프를 막는다). 공식 레포에도 처리 코드 없음(가져올 코드 없음).

## 변경 대상

- `engine/kis/auth.mjs` — 술어 `isTokenInvalidResponse(body)` + 폐기 `noteTokenFailure(config, token, body)` + 사건 인출 `takeTokenInvalidations()` export · 프로세스 내 래치(`Set`) · 코드→한국어 라벨 맵(1벌) · 재발급이 래치된 토큰을 돌려줄 때 로그 1줄
- `engine/kis/quote.mjs` — `getPrice`·`getCandles` 오류 분기(각 `!res.ok`·`rt_cd` 2곳)
- `engine/kis/balance.mjs` — 잔고(122행 부근)·주문가능현금(231)·체결 조회(301) 오류 분기
- `engine/kis/order.mjs` — 주문(99)·취소(181) 오류 분기 — **폐기만 · transient·재시도 없음**
- `engine/kis/orderResv.mjs` — 예약주문 오류 분기(83) — 폐기만
- `engine/marketPulseIntraday.mjs` — 지수 분봉 오류 분기(77·82)
- `engine/daemon.mjs` — 메인 루프 1곳에서 `takeTokenInvalidations()` → 날짜 래치 텔레그램 1건(규칙 8)
- `scripts/market-indicators.mjs::fetchIndex` · `scripts/screen-candidates.mjs` 거래량 순위 헬퍼(159) — 1단계 경로
- `scripts/get-price.mjs` — 자체 토큰 캐시·발급 사본 삭제 → `engine/kis/auth.mjs` 사용 + 국내·해외 조회 오류 분기 2곳에 폐기 한 줄(규칙 9~11)
- `scripts/test-gate.mjs` — `G-GJ1`~`G-GJ7`
- `docs/ARCHITECTURE.md` §5.1 — 두 줄 추가(무효 응답 → 캐시 폐기 · 원 요청 재시도 없음 · 데몬 1건/일 알림) · "기존 `scripts/get-price.mjs` 의 캐시 구현이 참조 구현" 문장은 *"`engine/kis/auth.mjs` 가 유일한 구현이다"* 로 바꾼다
- 상태 스키마(`state/`) **변경 없음** · 캐시 파일(`kis-token-cache.json`) 형식 **변경 없음** → 마이그레이션 불필요

**공통 지점이 없다.** `engine/kis` 에는 응답 처리 공통 함수가 없고 각 모듈이 자기 `fetch`·오류 분기를 갖는다. `kisFetch` 래퍼로의 리팩터는 **하지 않는다**(시그니처·타임아웃·주문 POST 무재시도 의미를 한꺼번에 흔든다). 대신 **판정·폐기 로직은 `auth.mjs` 1벌**, 각 오류 분기에는 **호출 한 줄**만 넣는다.

## 규칙

### 판정
1. `isTokenInvalidResponse(body)` — `body` 는 문자열(원문) 또는 파싱된 객체. 문자열이면 `JSON.parse` 시도(실패 = `false`). 결과 객체의 `msg_cd` 가 **정확히** `'EGW00121'` 또는 `'EGW00123'` 이면 `true`, 그 밖 전부 `false`.
   - HTTP 상태를 보지 않는다(실측은 500 이지만 200·4xx 로 와도 같게 판정).
   - ⛔ `msg1` 문구 파싱 금지 · ⛔ `EGW00133`(발급 제한)·`EGW00201`(호출 한도)를 넣지 마라 — 토큰과 무관하다.
   - 코드 집합·라벨(`EGW00121`=유효하지 않은 토큰 · `EGW00123`=기간 만료 토큰)은 `auth.mjs` 1곳에만 둔다(⛔ 다른 파일에 리터럴 사본 금지 · 데몬은 사건 객체의 라벨을 받아 쓴다).

### 폐기
2. `noteTokenFailure(config, token, body)` → `boolean`(= 술어 결과).
   - 술어 `false` → 아무것도 안 하고 `false`.
   - 술어 `true` 이고 `token` 이 이 프로세스의 래치 `Set` 에 **이미 있으면** → 파일 무접촉, 로그 없음, 사건 없음, `true` 반환.
   - 그 밖 → 래치에 `token` 추가 → 캐시 파일을 읽어 `cacheKey(config)` 항목의 `accessToken === token` **일 때만** 그 항목을 지우고 기록(다른 키 항목은 보존) → 로그 1줄 → 사건 큐에 `{ msgCd, label }` 1건 추가 → `true`.
   - 캐시에 있는 토큰이 다르면(다른 프로세스가 이미 새로 받아 둠) **지우지 않는다**(사건은 그대로 기록 — 무효 응답을 받은 사실은 같다).
   - 캐시 읽기·쓰기 실패는 삼킨다(기존 `writeCached` 와 같은 결 · 던지지 않는다 — 호출부의 원래 오류가 묻히면 안 된다).
3. **원 요청은 재시도하지 않는다.** 폐기 뒤 같은 함수 안에서 `getToken`·`fetch` 를 다시 부르지 않는다. 재발급은 **다음 `getToken` 호출**(같은 tick 의 다음 종목일 수도 있다)이 캐시 부재를 보고 자연히 한다.
   - ⛔ **주문·취소·예약주문 POST 재전송 금지**(`E-6`·`DQ` 결 · §6.2 멱등).
4. 호출부의 오류 객체·메시지·기존 분기(`msgCd`·`msg1`·`OrderTimeout` 등)는 **그대로** 둔다. 한 줄 호출만 더한다.

### transient 표식
5. **조회 경로**(quote·balance·marketPulseIntraday·market-indicators·screen-candidates): `noteTokenFailure` 가 `true` 면 그 Error 에 `transient = true` 를 단다(HTTP 상태와 무관).
   - 근거: 폐기 뒤라 재시도가 **새 토큰으로 성공한다**. `build-plan`·`apply-plan` 의 1회 재시도와 1단계 `BH` 재시도(exit 75 · 61초)가 이 사건을 자연 복구한다. 현행도 HTTP 500 이라 대개 이미 `true` 이고, 바뀌는 것은 200·4xx 로 올 경우와 `getCandles`·잔고·체결 조회처럼 표식이 없던 곳뿐이다.
   - **주문·취소·예약주문 경로는 `transient` 를 달지 않는다**(재시도 의미를 주문에 들이지 않는다). `get-price.mjs` 는 종료 코드가 1 하나라 표식이 의미 없다 — 달지 않는다.

### 재발급 루프 방지
6. 래치는 **프로세스 수명 동안 토큰당 1회**다. 그래서 같은 토큰으로 인한 폐기·재발급은 프로세스당 최대 1회다.
   - `getToken` 이 새로 발급받은 토큰이 래치에 이미 있으면(= KIS 가 6시간 규칙으로 같은 무효 토큰을 돌려줌) → 캐시에 기록은 하되 **로그 1줄**("재발급이 무효 판정된 같은 토큰을 돌려줌 — 만료까지 복구 불가")만 남긴다. 다시 폐기하지 않는다 → 결과는 현행과 같고(만료까지 실패) 지속 실패는 기존 `E-5` 연속 실패 경보가 알린다.
   - 프로세스 간: 규칙 2 의 비교-삭제로, 먼저 복구한 프로세스의 새 토큰을 다른 프로세스가 지우지 않는다. 동시 재발급이 겹치면 늦은 쪽이 `EGW00133`(403 · 기존 분류 transient)을 받고 다음 호출에서 캐시의 새 토큰을 읽는다 — **기존 만료 시점 동작과 같다**(새 위험 없음).
   - 래치·사건 큐는 파일에 쓰지 않는다(메모리 · 토큰 문자열은 메모리에만).

### 로그·비밀
7. 로그는 `msg_cd` 와 어느 호출부인지(라벨)만 싣는다. ⛔ **토큰 문자열·앱키·시크릿을 로그·예외·텔레그램에 싣지 마라**(앞 몇 자도 금지).

### 텔레그램 — 데몬만 · 하루 1건 (Q1 판정)
8. **보내는 주체는 데몬 프로세스 하나다.** `auth.mjs`·`engine/kis/*`·스크립트(1단계·장후·`get-price`)는 **보내지 않는다**(로그만).
   - 근거: 장중 손절 감시가 걸린 곳이 데몬뿐이다. 1단계 실패는 이미 자기 알림 경로(`BH` · 마감 시 1건)가 있고, `auth.mjs` 에서 직접 보내면 KIS 모듈이 알림 모듈에 의존하고 **프로세스 수만큼** 건수가 는다.
   - **배선:** `engine/daemon.mjs` 메인 루프의 tick 한 바퀴가 끝나는 1곳(⚠️ tick 이 예외로 끝나도 도는 자리 — 무효 응답은 대개 예외 경로에서 난다)에서 `takeTokenInvalidations()` 로 큐를 비운다. 비어 있으면 아무것도 안 한다.
   - **날짜 래치:** 데몬 모듈 변수 `tokenAlertDateKst`(KST `YYYY-MM-DD`). 큐가 비어 있지 않고 래치 ≠ 오늘이면 → **래치를 먼저 오늘로 세우고** → 기존 `notifySafe` 로 1건. 래치 = 오늘이면 로그만. 같은 바퀴에 사건이 여러 건이면 첫 건의 라벨 + `외 N건`.
   - **상한:** **데몬 프로세스 1개당 KST 날짜당 1건.** 래치는 메모리라 같은 날 데몬을 재기동하면 다시 1건이 가능하다 → **하루 최대 = 그날 데몬 기동 횟수**(정상일 1 · 자동 START 1회). 파일 래치는 만들지 않는다(재기동 자체가 드물고, 래치 파일은 쓰기 실패·파티션 판정이라는 새 축을 들인다 — 이 정도 중복은 수용).
   - **발송 실패가 원 경로를 막지 않는다:** `notifySafe` 는 던지지 않는 기존 경로이고 결과를 기다려 판정에 쓰지 않는다. 실패해도 래치는 그대로(재시도 없음 · 같은 채널이 손절 경보 채널이라 반복 발송을 막는 쪽이 낫다 — `Y-5` 와 같은 결).
   - **문구**(첫 줄 = 무엇·왜 · 토큰 문자열 0 · 마크다운 기호에 기대지 않음 · `parse_mode` 미사용은 기존 `sendText` 그대로):
     ```
     🔑 KIS 토큰 무효 응답 — 토큰 캐시를 비우고 재발급합니다
     사유: <라벨> (<msg_cd>)
     다음 조회부터 새 토큰으로 손절 감시가 이어집니다.
     → 계속 실패하면 '시세 조회 연속 실패' 경보가 따로 갑니다 (이 알림은 오늘 다시 보내지 않습니다)
     ```
   - `AK` 준수: 텔레그램 경로에 토큰 갱신 로직을 넣는 것이 아니다(KIS 토큰 사건을 **알릴 뿐**) · ⛔ 요청 URL·원 오류 본문을 싣지 마라(본문은 사람 말 · 원 오류는 로그에만 — `BK` §4.3 결) · 4096자 처리·`parse_mode` 는 `telegram.mjs` 기존 규약 그대로.
   - 드라이런 데몬도 같은 규약(기존 `notifySafe` 의 드라이런 처리 그대로 · 새 분기 없음).

### `scripts/get-price.mjs` 정리 (Q2 판정)
9. **삭제:** `TOKEN_CACHE_FILE`·`readCachedToken`·`writeCachedToken`·자체 `getToken`·`authHeaders` 와 그에 딸린 `node:os`·`node:path`·`node:fs` import.
   **대체:** `engine/kis/auth.mjs` 의 `kisConfig`·`getToken`·`commonHeaders`·`noteTokenFailure`. 조회 `fetch` 두 곳(국내 `FHKST01010100` · 해외 `HHDFS00000300`)의 요청·파싱은 그대로 두고 오류 분기에 `noteTokenFailure(kis, token, text 또는 j)` 한 줄씩(규칙 2·3).
10. **불변 — 외부 계약:**
    - stdout JSON 한 줄의 필드·순서·값(`ticker`·`market`·`symbol`·`price`·`previousClose`·`changePct`·`marketTime`·`marketTimeISO`·`currency`·`source`) 무변경 · `source` 는 `kis-vts`/`kis-real` 그대로.
    - 종료 코드: 인자 없음 `2` · 환경변수 누락·조회 실패 `1` 그대로. **환경변수 누락 안내 문구는 기존 것을 유지**한다(`kisConfig` 를 부르기 **전에** 기존 검사가 먼저 돈다 — `kisConfig` 의 예외 문구로 바뀌지 않게).
    - stderr 접두사 `[get-price] ` 유지. 토큰 발급 실패 문구는 엔진의 것(`KIS 토큰 발급 실패 (…)` · 앱키 마스킹 · 1분 제한 안내 포함)으로 바뀐다 — 허용(더 안전한 쪽).
    - **운영규칙 1(가격 추측 금지):** 실패 시 가격을 채우지 않고 exit 1 — 그대로. ⛔ 실패를 `price: null` 성공 출력으로 바꾸지 마라.
    - 국내 조회를 엔진 `getPrice` 로 갈아타지 않는다(limiter·`assertTicker`·출력 필드가 달라진다 · 이번 판정 범위는 토큰 캐시 사본뿐). 조회 `fetch` 타임아웃 추가도 하지 않는다(별도 · 토큰 발급 쪽은 엔진 경유로 타임아웃이 자연히 생긴다).
11. **캐시 키 이행(1회성):** 옛 키는 `baseUrl` 단독, 엔진 키는 `baseUrl|appKey 앞 8자` 다.
    - 데몬·장전 스크립트가 도는 PC 에는 엔진 키 항목이 **이미 있다** → 교체 뒤 첫 `get-price` 는 그 토큰을 그대로 읽는다 = **추가 발급 0**.
    - 엔진 키 항목이 없는 PC(get-price 만 쓴 PC)에서만 첫 실행이 발급 1회. 6시간 이내 재요청이면 KIS 가 기존 토큰을 돌려준다(공식 문서) — 서버 쪽 토큰이 늘지 않는다.
    - **데몬 동시 실행 시:** 데몬은 캐시 만료 60초 전에만 발급하므로 같은 분에 겹칠 확률은 낮다. 겹치면 늦은 쪽이 `EGW00133` — get-price 쪽이면 exit 1(사람이 1분 뒤 재실행), 데몬 쪽이면 그 tick 의 호출만 실패하고 다음 tick 이 캐시의 새 토큰을 읽는다(**현행 만료 시점과 같은 동작** · 새 위험 아님). 오히려 이행 뒤에는 get-price 가 데몬과 **같은 토큰**을 공유해 별도 발급 자체가 사라진다.
    - 옛 `baseUrl` 키 항목은 **지우지 않는다**(만료로 자연 소멸 · 정리 코드를 만들지 마라 — 설치본의 옛 빌드 get-price 가 아직 쓴다).

## 불변식

- 손절 우선(§6.1)·손절선 하향 금지 — 이 스펙은 판정 로직을 건드리지 않는다.
- 주문 POST 는 어떤 경우에도 재전송하지 않는다.
- 무효 판정은 `msg_cd` 동등 비교 하나 · 코드 집합 사본 0.
- 캐시 항목 삭제는 **실패한 그 토큰일 때만**.
- 같은 토큰에 대한 폐기는 프로세스당 1회 · 텔레그램은 데몬 프로세스당 하루 1회.
- 토큰 캐시·발급 구현은 `engine/kis/auth.mjs` **1벌**(get-price 사본 제거 후).
- 토큰 발급 `fetch` 의 타임아웃(`KIS_AUTH_TIMEOUT_MS`) · `getToken` → `acquire()` 순서(BG-1 규칙 40)는 그대로. 새 아웃바운드 `fetch` 는 **만들지 않는다**.

## 토큰 영향

- LLM 호출: **+0회/일**(전부 룰).
- KIS 호출: 정상일 **+0**. 사건 발생 시 **토큰 발급(`tokenP`) +1회/프로세스**(래치로 상한) — limiter 대상 아님(발급은 기존에도 limiter 밖). get-price 이행: 대개 +0, 엔진 키가 없던 PC 만 1회성 +1. **제0원칙 승인 완료(Q3 · 2026-12-20).**
- 텔레그램: 정상일 +0 · 사건일 +1(데몬 기동 수 상한).

## 비범위

- `scripts/analysis/*` 전부 · `fetch-market-pulse.mjs`·`financial-snapshot.mjs`·`collect-backtest-data.mjs` — 매매 경로가 아니다. 같은 캐시 파일·키를 쓰므로 범위 안 경로가 폐기·재발급하면 **간접으로 함께 복구된다**.
- `frontend/api/quote.ts` 모듈 캐시 · 캐시 파일 원자적 쓰기(tmp+rename) 전환 · 프로세스 내 동시 `getToken` 중복 발급 — 현행과 같고 이 스펙이 만든 위험이 아니다.
- 텔레그램 파일 래치 · 스크립트 쪽 알림 · 복구 성공 후속 알림.
- `kisFetch` 공통 래퍼 리팩터 · 원 요청 즉시 재시도 · 설정 플래그·env 신설 — 하지 않는다.
- 후보 `GK`(신 TR 이관) — 별도.

## 검증 — test-gate (`G-GJ*` · async 는 `await check(...)`)

⚠️ **게이트가 실제 OS 임시폴더의 `kis-token-cache.json` 을 건드리면 같은 PC 운영 데몬의 토큰을 날린다.** 캐시를 쓰는 케이스는 **자식 `node` 프로세스**에서 `TMP`·`TEMP`·`TMPDIR` 를 임시 디렉터리로 돌려 실행하고(`agStubEnv` 와 같은 규약) 결과를 exit code·stdout JSON 으로 받는다(코드에 테스트 훅을 만들지 않는다). KIS 는 로컬 스텁 서버 + `KIS_BASE_URL` 덮어쓰기.

| ID | 내용 | 종류 |
|---|---|---|
| `G-GJ1` | `isTokenInvalidResponse`: `'{"rt_cd":"1","msg_cd":"EGW00121",...}'`→true · `{msg_cd:'EGW00123'}`→true · `EGW00133`·`EGW00201`·`MCA00000`→false · 비-JSON 문자열·`''`·`null`·`undefined`→false · `msg_cd` 없이 `msg1:'유효하지 않은 token 입니다.'` 만→**false** | 값 |
| `G-GJ2` | 비교-삭제(자식 프로세스 · 임시 TMP): 캐시에 키 A=토큰 X·키 B=토큰 Y → `noteTokenFailure(A설정, X, 무효본문)` → A 삭제·B 보존 / 캐시 A=토큰 Z 일 때 X 로 호출 → A=Z 그대로 / 무효 아닌 본문 → 파일 무변경 | 값 |
| `G-GJ3` | 래치·사건: 같은 토큰 2회 호출 → 2회째 파일 무접촉·사건 미추가 · 둘 다 `true`. `takeTokenInvalidations()` 는 1건을 내고 두 번째 호출은 빈 배열. 스텁으로 `getPrice` 1회 실패(500+EGW00121) → 다음 `getPrice` 가 `tokenP` 1회 후 성공 · 재발급이 같은 토큰을 돌려주는 스텁에서 그 뒤 실패해도 `tokenP` 호출 수가 **1 에서 늘지 않는다** | 값 |
| `G-GJ4` | 소스 grep: 범위 안 오류 분기 전부(quote 2 함수 · balance 3 · order 2 · orderResv 1 · marketPulseIntraday 1 · market-indicators `fetchIndex` · screen-candidates 헬퍼 · get-price 2)에 `noteTokenFailure(` 존재 · `EGW00121`/`EGW00123` 리터럴은 `engine/kis/auth.mjs` 밖(engine·scripts 비분석 파일 · test-gate 제외)에 0건 · `order.mjs`·`orderResv.mjs` 함수 본문에 `transient` 0건·`fetch(` 1회 | grep |
| `G-GJ5` | 로그·예외·텔레그램 본문에 토큰 미노출: `G-GJ2`·`G-GJ3`·`G-GJ7` 실행 중 캡처한 stderr/stdout·발송 본문에 심은 토큰 문자열 0건 | 값 |
| `G-GJ6` | get-price 정리: ① 소스 grep — `scripts/get-price.mjs` 에 `kis-token-cache`·`oauth2/tokenP`·`writeFileSync` 0건, `engine/kis/auth.mjs` import 존재 · 리포 전역(`engine/`·`scripts/` · `test-gate`·`test-cashfield`·`analysis` 제외)에서 `oauth2/tokenP` 리터럴은 `auth.mjs` 1곳 ② 값 — 자식 프로세스(임시 TMP · 스텁)로 `get-price.mjs 005930` 실행 → exit 0 · stdout JSON 키 집합이 기존 10개와 동일 · `source:'kis-vts'`(스텁 URL 에 `openapivts` 포함) / 무효 토큰 스텁 → exit 1 · stdout 비어 있음 · 다음 실행 exit 0 / 인자 없음 → exit 2 / `KIS_APP_KEY` 비움 → exit 1 + 기존 안내 문구 | grep+값 |
| `G-GJ7` | 데몬 알림: ① 소스 grep — `daemon.mjs` 에 `takeTokenInvalidations(` 1곳 · 그 자리 근처에 날짜 래치 대입이 `notifySafe(` 호출보다 **앞** ② 값 — 알림 판정이 순수 함수로 떨어지면(엔지니어 재량) 같은 날 사건 2회 → 발송 1회 · 날짜 바뀜 → 다시 1회 · 빈 큐 → 0회 · 발송 함수가 던져도 판정 함수는 던지지 않는다 · 본문 첫 줄이 `🔑 KIS 토큰 무효 응답` 으로 시작 | grep+값 |

**역주입(exit code 로 판정 · gates.md):** ① 비교 없이 무조건 삭제 → `G-GJ2` ❌ ② 한 호출부의 `noteTokenFailure` 제거 → `G-GJ4` ❌ ③ 래치 제거 → `G-GJ3` ❌ ④ 술어에 `msg1` 정규식 추가 → `G-GJ1` ❌ ⑤ get-price 에 옛 `readCachedToken` 복원 → `G-GJ6` ❌ ⑥ 날짜 래치 제거 → `G-GJ7` ❌. 전부 확인 후 되돌린다.

기준선: Linux 에서 O-3 1건 ❌ 외 전부 ✅(루트 CLAUDE.md).

## 실물 확인 (모의 · 데몬 없는 PC · 장 시간 무관 · KIS 3건)

데몬이 도는 PC 에서 하지 마라(같은 캐시 파일). 이제 `get-price.mjs` 가 엔진 토큰 코드를 쓰므로 **그대로 확인 도구가 된다.**

1. `%TEMP%\kis-token-cache.json` 백업.
2. 그 파일의 키 `<KIS_BASE_URL>|<KIS_APP_KEY 앞 8자>` 항목을 `{"accessToken":"gj-invalid-test","expiresAt":<지금+3600>}` 으로 심는다.
3. 리포 루트에서 `node --env-file=.env scripts/get-price.mjs 005930` 1회 → 기대: exit 1 · stderr 에 `EGW00121` 계열 실패 + 폐기 로그 1줄(토큰 문자열 없음).
4. 같은 명령 1회 더 → 기대: exit 0 · 가격 JSON · 캐시 항목이 `gj-invalid-test` 가 아닌 새 토큰.
5. 결과(명령·출력 요지)를 스펙에 기록하고 백업은 지운다(새 토큰이 유효하므로 복원하지 않는다).

데몬 텔레그램(규칙 8)의 실물 확인은 하지 않는다 — 운영 데몬 PC 의 캐시를 오염시켜야 하므로 `G-GJ7` 값 단언으로 갈음한다. `EGW00123`(만료) 실물도 재현 비용이 커서 `G-GJ1` 로 갈음한다.

## 배정

| 작업 | 담당 에이전트 |
|------|---------------|
| `auth.mjs` 술어·폐기·래치·사건 큐 + 호출부 한 줄 배선 + 데몬 1건/일 알림 + get-price 정리 + 게이트 + §5.1 + 실물 확인 | trading-engineer |
| 구현 리뷰(`order:` 재전송 0 · `secret:` 토큰 노출 · `race:` 비교-삭제 · `bug:` 분기 누락 · get-price 외부 계약 불변) | code-reviewer |
| 커밋·배포(사용자 요청 시 · 캐시 형식 불변이라 두 PC 같은 날 배포 요건 없음) | git-release-manager |

## 사용자 판정 — 완료 (2026-12-20 · 사용자 본인 답변)

- **Q1. 텔레그램 알림** — 원문: *"하루 1건 알림"* (1회차 권고 "없음" 과 다름) → 규칙 8.
- **Q2. `scripts/get-price.mjs` 의 자체 토큰 캐시 사본** — 원문: *"이번에 같이 정리"* (1회차 권고 "범위 밖" 과 다름) → 규칙 9~11 · `G-GJ6`.
- **Q3. 제0원칙(사건당 토큰 발급 +1회/프로세스)** — 원문: *"승인 — 그대로 진행"* → 토큰 영향 절.

## 결과 (2026-12-20 · home_pc)

- **test-gate:** 1,161 ✅ · ❌ 5 — `G-AT3ⓗ`·`AT4ⓔ`·`AT6ⓑ`·`AT7ⓑ`·`G-EU11` 5건은 이 PC Node v22.12.0 에 `stripTypeScriptTypes` 가 없어서다(22.13+ 필요 · 프론트 `.ts` 게이트 · GJ 무관 — 리뷰어 확인). `G-GJ1~7`·`G-BQ7` ✅ · 역주입 6종 전부 exit 1(① 비교 없는 삭제 → GJ2 ② orderResv 호출 제거 → GJ4 ③ 토큰 래치 제거 → GJ3 ④ msg1 정규식 → GJ1 ⑤ get-price 옛 캐시 복원 → GJ6 ⑥ 날짜 래치 제거 → GJ7).
- **리뷰(code-reviewer):** 차단 0 · 권고 2 — ① `atomic:` `noteTokenFailure` 의 캐시 쓰기가 기존 `writeCached` 와 같은 덮어쓰기라, 다른 프로세스가 수 ms 창에 옛 내용을 되쓰면 래치된 무효 토큰이 되살아날 수 있다(그때는 만료까지 실패 · `E-5` 경보) — tmp→rename 은 후속 후보 ② `shrink:` 본문 이중 파싱(1~2줄).
- **실물 확인(모의 · 데몬 pid 0 · KIS 3건):** 캐시의 모의 키 항목에 `gj-invalid-test` 를 심고 `get-price.mjs 005930` 2회 → 1회차 exit 1 · `[kis-auth] ⚠️ KIS 토큰 무효 응답 유효하지 않은 토큰 (EGW00121) — 캐시 폐기 · 다음 조회에서 재발급` + 원 오류(HTTP 500 · EGW00121) · 토큰 문자열 출력 0 / 2회차 exit 0 · 가격 JSON 정상(`source: kis-vts`) · 캐시 항목이 새 토큰으로 교체. 백업은 지웠다. 데몬 텔레그램(규칙 8)·`EGW00123` 실물은 위 절대로 `G-GJ7`·`G-GJ1` 로 갈음.

---
본 문서는 개발 스펙이며 투자 자문이 아니다. 모의투자 성과는 실거래 성과를 보장하지 않는다.
