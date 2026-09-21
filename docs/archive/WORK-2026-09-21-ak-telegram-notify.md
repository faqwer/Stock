# 스펙: 알림 채널 전면 대체 — 카카오톡 → 텔레그램 봇 (후보 `AK`)

**상태:** 📝 **기획 완료 · 착수 대기** · **작성:** 2026-09-21 · **기획:** trading-planner
**흡수:** 후보 `AJ`(카카오 리프레시 토큰 만료) — §12.1
**선행 관계:** 이 스펙의 `TG1`·`TG2` 가 **`AG` `T6`(자동 트리거 ON)의 선행 조건**이다 — §12.3

> ✅ **`TG1`~`TG6` 이 전부 끝나 2026-09-21 에 `docs/archive/` 로 옮겼다.** 워크플로우 D 5번의
> *"작업이 끝나면"* 은 승인이 아니라 **구현·리뷰 통과·커밋까지**를 뜻한다(2026-08-31 실패 사례) —
> 그 조건을 모두 채운 뒤 이관했다. **실발송 2건(§11-3·§11-6)까지 확인**했다.

---

## §0. 목적과 근거

### 0.1 목적 (한 문장)

매매 알림·경보 채널을 카카오톡 "나에게 보내기" 에서 **텔레그램 봇 `sendMessage`** 로 전면 대체하고,
**토큰 갱신 기계 전체를 삭제한다.**

### 0.2 착수 경위

`AG` `T6` 를 앞두고 카톡 채널을 확인한 결과 `.env` 와 `state/kakao-token.json` 의 refresh token 이
**둘 다 만료**였다(`KOE322` · 2026-09-21 실측). 자동화의 **유일한 통지 경로**가 끊겨 있어 `T6` 를 열 수
없다 — 성공도 실패도 `blocked` 도 알 방법이 없다. **사용자 판정(2026-09-21): 토큰을 다시 받는 대신
텔레그램으로 갈아탄다. 범위는 감시자까지 전면 대체.**

### 0.3 🚨 이 전환이 고치는 구조적 결함 — 스펙의 핵심 근거

`ARCHITECTURE.md §7.2` 의 문장:

> *"갱신 주체가 데몬이므로 **감시자의 유효 창구는 마지막 갱신 후 6시간**이다."*

클라우드 감시자(v7 하트비트 단절 · v8 미기동)는 **데몬이 죽었을 때** 알리는 장치인데, 카카오
access token 이 **6시간짜리**이고 **갱신 주체가 데몬**이다. 즉:

| 시점 | 상태 |
|---|---|
| 데몬 정상 | 감시자는 울릴 일이 없다 |
| 데몬 사망 직후 ~6시간 | 감시자가 울린다 |
| 데몬 사망 **6시간 초과** | Vault 토큰 만료 → **감시자도 벙어리** |

**경보 장치의 유효 시간이 사고 지속 시간에 반비례한다.** 밤사이 PC 가 꺼졌다면 아침에는 이미
침묵한다 — 정작 필요한 순간에.

**텔레그램 봇 토큰은 만료가 없다**(BotFather 에서 사용자가 폐기할 때만 무효화된다). 그래서
이 결함이 **통째로 사라지고**, 2개월마다 돌아오는 refresh token 재발급 부담도 함께 사라진다.

부수 효과(의도한 것): **삭제되는 코드가 추가되는 코드보다 많다.** `getAccessToken`·`refresh`·
`state/kakao-token.json`·`accessTokenExpiresAt`·`pushKakaoAccessToken`·`cachedAccessToken`·
`watchdog_kakao_token()` 이 전부 없어진다.

### 0.4 제0원칙

텔레그램 Bot API 는 **무료**이고 호출 한도 초과 과금이 없다. 유료 인프라·플랜 변경 없음.
**사용자가 직접 제안한 방향이므로 재승인 불필요.** LLM 호출 증감 **+0회/일**(전 경로 결정론).

---

## §1. 범위

### 1.1 범위 안

- 로컬 발송 본체(`engine/notify/kakao.mjs` → `engine/notify/telegram.mjs`) 및 그 소비자 전부
- 점검 CLI(`scripts/kakao-test.mjs` → `scripts/telegram-test.mjs`) 및 GUI 의 spawn 경로
- 클라우드 감시자 3점 — `engine/mirror/watchdog.mjs` · 마이그레이션 `0019_*` · Edge Function 본문
- `.env` 키 · `.env.example` · GUI 설정 화면 · GUI 상태 배지
- 게이트(`scripts/test-gate.mjs` 외 테스트 4종)
- 문서 SSOT(`ARCHITECTURE.md` §7·§8 등) · 용어 사전 · 백로그

### 1.2 범위 밖 — ⛔ 건드리지 마라

- **카카오 병행 유지 안.** 사용자가 **전면 대체**로 판정했다. 폴백·듀얼 채널·채널 선택 설정을 만들지 마라.
- **`AUTO_TRIGGER_ENABLED`.** `AG` `T6` 소관이다. 이 스펙에서 켜지 마라.
- **메시지 템플릿의 *내용*.** `engine/notify/templates.mjs` 의 문구·`REASON_KO` 라벨은 그대로다
  (⛔ 후보 `AB` 조항 — `REASON` 에 새 값을 만들지 마라).
- **알림 rate limiter 신설.** 현행에도 없다. 중복 억제의 소유자는 호출부(종목당 하루 1회 Set ·
  `notifyBlock` 의 날짜 마커 · `Y-5` 의 날짜 래치)이고 **채널 층이 아니다.**
- **`sendAutoStartNotification` 이름.** 자동 START 외에 브리핑·장후 자동 패스도 쓰는 기존 misnomer 지만
  이 스펙의 축이 아니다.
- **`check_daemon_alive()` 본문.** 소유자는 `0008` 이다 — §5.3 이 그것을 건드리지 않고 목적을 달성한다.
- **`VITE_APP_MIN_SCHEMA_VERSION`.** `6` 으로 둔다(v7~v11 도 올리지 않았다 · 올리면 배포 안 한
  사용자에게 헛배너가 뜨고 STOP 이 잠긴다).

---

## §2. 판정 10건 — 결론 요약

| # | 축 | 판정 |
|---|---|---|
| 1 | 파일명·시그니처 | **`engine/notify/telegram.mjs` 로 이름을 바꾼다.** `sendText(text)` 시그니처 유지(두 번째 인자 `{link}` 는 **삭제** — 넘기는 호출부 0건). `notifyKakaoBlock` → `notifyBlock`. **어댑터 층 금지.** 근거 §2.1 |
| 2 | 토큰 갱신 로직 | **전부 삭제.** `state/kakao-token.json` 은 **코드가 건드리지 않고 사용자가 손으로 지운다**(§10 체크리스트). 근거 §2.2 |
| 3 | 계약 ⓐ~ⓓ | **4건 전부 유지.** ⓓ 에 **신규 불변식 1건 추가** — 봇 토큰이 **URL 경로**에 있으므로 요청 URL 을 로그·예외·반환값에 싣지 마라(카카오는 헤더였다 · 축이 다르다). 근거 §3 |
| 4 | 감시자 | **Edge Function 을 유지**하고 본문만 텔레그램으로 바꾼다(`pg_net` 직결 안은 §2.4 에서 기각 · **확인 필요 1건**). Vault 시크릿 `KAKAO_ACCESS_TOKEN` → **`TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID` 2종.** `WATCHDOG_INVOKE_KEY` 비면 전 경로 no-op **유지.** `pg_net` 비동기 재시도 없음 **유지** |
| 5 | 메시지 길이 | **상한 4096자 · 앞을 남기고 꼬리를 버린다 · 잘린 사실을 본문에 적는다**(`…(N자 잘림)`). ⛔ 여러 건 분할 금지 · ⛔ 조용한 절단 금지. 근거 §6 |
| 6 | `.env` 키 | `TELEGRAM_BOT_TOKEN` · `TELEGRAM_CHAT_ID` · (선택) `TELEGRAM_TIMEOUT_MS`. `KAKAO_*` 3키 제거. GUI 설정 화면은 섹션째 교체(`chat_id` 는 **비시크릿**). 근거 §7 |
| 7 | 게이트 | **폐기 0건 · 전환 전부 · 신규 8건.** 채널 의존 단언은 실측 **3건뿐**이고 나머지는 문구만 바뀐다. 근거 §8 |
| 8 | 세션 분할 | **`TG1`~`TG6`**(기존 `T*`·`S*`·`Z*`·`Y*`·`W*` 와 충돌 없음). 게이트 접두사는 **`G-TG*`**. 근거 §9 |
| 9 | 후보 번호 | **후보 `AJ` 를 흡수해 종결**하고, 이 전환을 **새 후보 `AK`** 로 등재한다. 근거 §12.1 |
| 10 | `AG` 와의 관계 | `AG` §8-3 에 **의존 1줄만** 추가한다(문안 §12.3). ⛔ `AG` 스펙의 다른 곳은 건드리지 마라 |

### 2.1 판정 1 — 파일명과 시그니처

**⚠️ 착수 전제를 실측이 정정했다.** *"발송 호출 40곳 · 파일명을 바꾸면 import 40곳이 바뀐다"* 는
**틀렸다.** `engine/notify/kakao.mjs` 를 import 하는 곳은 **5곳**이다:

| 파일 | 줄 | 가져오는 것 |
|---|---|---|
| `engine/daemon.mjs` | 52 | `isConfigured as kakaoConfigured, notifyKakaoBlock, sendText` |
| `scripts/premarket.mjs` | 37 | `sendText` |
| `scripts/rollover-lines.mjs` | 39 | `notifyKakaoBlock` |
| `scripts/core-monthly.mjs` | 828 | `sendText` (동적 import) |
| `scripts/kakao-test.mjs` | 16 | `isConfigured, sendText` |

40 은 **`notifySafe(...)` 호출 횟수**다. `notifySafe` 는 `daemon.mjs:177` 에 **단 한 줄**로 정의된
로컬 래퍼(`const notifySafe = (msg) => sendText(msg).catch(() => ({ ok: false }))`)이므로
**시그니처를 유지하면 그 25곳은 diff 0**이고, 파일명을 바꿔도 **import 5줄**만 바뀐다.

→ 파일명 유지의 근거였던 *"40곳"* 이 사라졌으므로 **정직한 이름을 택한다.**

- ✅ **`engine/notify/telegram.mjs`** — 전송 수단을 이름이 말한다.
- ❌ `kakao.mjs` 유지 — 파일 이름이 거짓이 된다. 이 리포에서 이름의 거짓은 실제로 사고를 냈다.
- ❌ 중립 `notify.mjs` — 채널을 숨긴다. `engine/notify/` 디렉터리 안에서 `notify.mjs` 는 무의미하고,
  "언젠가 채널을 또 바꿀지 모른다" 는 **YAGNI** 다.
- ❌ **어댑터 층** — ⛔ **만들지 마라.** 구현체가 하나뿐인 추상화이고, 이 리포가 반복해서 요구하는
  **"소유자 1벌"** 을 스스로 깬다(어댑터 자신이 두 번째 소유자가 된다).

**시그니처:**

```
export function isConfigured(): boolean
export async function sendText(text): Promise<{ok, skipped?, reason?, status?, response?, error?}>
export async function notifyBlock({title, cause, guide, marker}): Promise<...>   // 구 notifyKakaoBlock
```

- `sendText` 의 **두 번째 인자 `{ link }` 는 삭제한다.** 실측: 넘기는 호출부 **0건**이고, 기본값이
  `https://localhost:3000` 이라 **실제로 쓰였다면 그 자체가 결함**이었다. 텔레그램에는 대응 개념이 없다.
- `notifyKakaoBlock` → `notifyBlock`: 호출 2곳(`daemon.mjs:480` · `rollover-lines.mjs:185`) + export 1.
  ⛔ **마커 파일 이름(`notif-<marker>-<KST 날짜>.json`)은 바꾸지 마라** — 바꾸면 전환 당일 이미
  발화한 경보가 **한 번 더** 나간다.
- `reason: 'kakao-not-configured'` → `'telegram-not-configured'`(문자열을 매칭하는 소비자 0건 · 실측).

### 2.2 판정 2 — 토큰 갱신 기계 삭제

**삭제 대상 (이것이 §0.3 결함의 실체다):**

| 대상 | 위치 |
|---|---|
| `getAccessToken()` · `refresh()` | `engine/notify/kakao.mjs:49-117` |
| `TOKEN_FILE` · `state/kakao-token.json` 읽기·쓰기 | 〃 `:33`, `:46`, `:50`, `:106` |
| `accessTokenExpiresAt` · `refreshTokenExpiresAt` | 〃 |
| `pushKakaoAccessToken()` | `engine/mirror/watchdog.mjs:135-151` |
| `cachedAccessToken()` | 〃 `:42-46` |
| `watchdog_kakao_token()` | `supabase/migrations/0007:139` → `0019` 에서 drop |
| 잔여 access token 만료 처리 | Edge Function `index.ts:49-65, 86-89` |

**기존 `state/kakao-token.json` 처리 — 판정: 방치도 코드 삭제도 아닌 "사용자 수동 삭제".**

1. ⛔ **코드가 지우게 만들지 마라** — 사용자 데이터 루트를 파괴적으로 건드리는 일회성 machinery 다
   (`AJ` 조항: *"자동 재발급·폴백 경로를 새로 만들지 마라"* 와 같은 결).
2. ⛔ **읽지도 마라** — 읽는 코드가 남으면 다음 세션이 그것을 SSOT 로 읽는다.
3. ✅ **§10 체크리스트에 "파일 1개 삭제" 를 넣고, 게이트 `G-TG1` 이 리포 전역 참조 0건을 잰다.**
   파일이 남아 있어도 **무해하다**: 안에 든 refresh token 은 이미 만료(`KOE322`)고 access token 은
   6시간짜리다. 즉 **방치의 비용이 0**이라서 코드를 쓸 이유가 없다.

### 2.3 판정 3 — 계약 4건 (상세는 §3)

ⓐ best-effort · ⓑ 미설정 시 네트워크 호출 0 · ⓒ 8초 타임아웃 · ⓓ `secret:` 마스킹 — **전부 유지.**
**ⓓ 에 축이 하나 늘었다:** 카카오는 토큰이 `Authorization` 헤더에 있었지만 **텔레그램은 토큰이
URL 경로에 있다**(`https://api.telegram.org/bot<TOKEN>/sendMessage`). 그래서:

> ⛔ **요청 URL 을 로그·예외 메시지·반환값·원격 로그 어디에도 싣지 마라.**
> 예외 객체(`fetch` 실패 등)가 URL 을 품을 수 있으므로 **예외 메시지도 마스킹을 통과시킨다.**

### 2.4 판정 4 — 감시자: Edge Function 을 유지한다

검토한 대안: **`pg_net` 이 텔레그램을 직접 호출**하고 Edge Function 을 폐기한다.
`0007` 헤더가 밝히듯 Edge Function 의 **존재 이유 전부**가 *"pg_net 은 jsonb + application/json 만
보내는데 카카오는 form-urlencoded 를 요구한다"* 였고, **텔레그램은 application/json 을 그대로 받는다.**
즉 이 컴포넌트의 존재 이유가 사라진다 — 리포 원칙상 매력적인 삭제다.

**그럼에도 유지한다. 근거 둘:**

1. 🔐 **봇 토큰이 URL 경로에 있다.** `net.http_post(url := '…/bot<TOKEN>/sendMessage', …)` 는 그 URL 을
   `pg_net` 의 요청 큐/응답 테이블에 남길 수 있다. 텔레그램은 **헤더 인증을 지원하지 않아** 회피할 수
   없다. ⚠️ **`pg_net` 이 URL 을 얼마나 보존하는지는 미측정이다 — §13 확인 필요 ①.**
   Edge Function 경유면 DB 가 보는 URL 은 **우리 함수 주소**뿐이고 토큰은 Vault→함수 메모리에만 있다.
2. 🧱 **`WATCHDOG_INVOKE_KEY` 계약이 그대로 산다.** 이 키는 *"감시자를 쓰는가"* 의 on/off 이자
   Edge Function 의 인증 관문이다. 함수를 없애면 키의 의미가 절반만 남아 **유지하라고 지시된 계약이
   말뿐**이 된다.

→ 이 판정은 **§13 확인 필요 ①** 의 결과로 뒤집힐 수 있다. 뒤집히면 `TG2` 를 다시 기획한다
(⛔ 엔지니어가 그 자리에서 판단하지 마라).

---

## §3. 채널 계약 — `engine/notify/telegram.mjs`

### 3.1 불변식 (⛔ 전부 위반 금지)

1. **best-effort.** `sendText`·`notifyBlock` 은 **절대 throw 하지 않는다.** 실패는 `{ ok: false }`.
   전송 실패가 매매를 막지 않는다. (반대로 매매 실패는 반드시 알린다 — 호출부 소관)
2. **미설정이면 네트워크에 닿지 않는다.** `isConfigured()` 가 false 면 `fetch` 를 **호출하지 않고**
   즉시 반환한다. 로그는 **프로세스당 1줄**(`warnUnconfiguredOnce`).
3. **유계다.** 모든 요청에 `AbortSignal.timeout(httpTimeoutMs('TELEGRAM_TIMEOUT_MS', 8_000))`.
   기동 시 잔고 대조가 `await notify(...)` 하므로, 타임아웃이 없으면 **데몬이 감시를 시작하기도 전에
   멈춘다**(`E-5` 가 치른 값).
4. **토큰이 경로에 있다 — URL 을 어디에도 남기지 마라.** §2.3 ⓓ.
5. **`parse_mode` 를 설정하지 마라.** 우리 메시지는 `*`·`_`·`(`·`-`·`%` 를 그대로 쓴다.
   Markdown/HTML 파싱을 켜면 **400 으로 발송이 통째로 실패**하거나 본문이 깨진다. **평문만 보낸다.**
6. **한 번에 1건.** 분할 전송 금지(§6).

### 3.2 규칙 (결정론 — 그대로 코드로 옮긴다)

```
BOT_RE  = /^\d{6,}:[A-Za-z0-9_-]{30,}$/     // 텔레그램 봇 토큰: <bot_id>:<시크릿>
CHAT_RE = /^-?\d{5,}$/                       // 개인 채팅은 양수, 그룹/슈퍼그룹은 음수
```

**R1. `isConfigured()`**
1. `BOT_RE.test(trim(process.env.TELEGRAM_BOT_TOKEN))` 이 false → `false`
2. `CHAT_RE.test(trim(process.env.TELEGRAM_CHAT_ID))` 이 false → `false`
3. 그 외 → `true`
- ⛔ **상태 파일을 읽지 마라.** 자격증명의 소유자는 `process.env` **하나**다.
- `.env.example` 의 한글 플레이스홀더는 두 정규식 모두에서 탈락한다(현행 `TOKEN_RE` 와 같은 의도).
- ⛔ `@채널명` 형태를 허용하지 마라 — 요청되지 않았고, 허용하면 검증이 사실상 사라진다.

**R2. `sendText(text)`**
1. `isConfigured()` false → `warnUnconfiguredOnce()` 후
   `{ ok: false, skipped: true, reason: 'telegram-not-configured' }` 반환. **fetch 호출 0.**
2. `body = truncate(String(text ?? ''))` (R4)
3. `POST https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/sendMessage`
   - headers: `{ 'content-type': 'application/json' }`
   - body: `JSON.stringify({ chat_id: <TELEGRAM_CHAT_ID>, text: body })`
   - signal: 불변식 3의 타임아웃
   - ⛔ 그 밖의 필드를 넣지 마라(`parse_mode`·`reply_markup`·`disable_notification` 전부).
4. 응답 JSON `j` 를 읽는다(파싱 실패는 `{}`).
   성공 조건은 **`res.ok && j.ok === true`** — ⛔ `res.ok` 만 보지 마라(텔레그램은 200 에 `ok:false` 를
   싣는 경우가 있다 · 현행 카카오 코드가 `result_code !== 0` 을 함께 본 것과 같은 축).
5. 성공 → `{ ok: true }`
6. 실패 → `logTelegram('send failed ' + res.status + ': ' + mask(JSON.stringify(j)).slice(0, 300))`
   후 `{ ok: false, status: res.status, response: j }`
7. 예외 → `logTelegram('send exception: ' + mask(msg))` 후 `{ ok: false, error: mask(msg) }`

**R3. `notifyBlock({ title, cause, guide, marker })`** — 현행 `notifyKakaoBlock` 과 **동작 동일**.
   마커 파일을 **보내기 전에** 쓴다 · 하루 1회 · 예외를 삼킨다 · 본문
   `🚫 <title>\n원인: <cause>` + (guide 있으면 `\n조치: <guide>`).

**R4. `truncate(s)`** — §6.

**R5. `mask(text)`**
1. `TELEGRAM_BOT_TOKEN` 값(길이 ≥ 8)을 `split/join` 으로 `<앞4자>***` 치환
2. 값이 갈린 경우까지 덮기 위해 `/bot\d+:[A-Za-z0-9_-]+/g` → `bot***` 치환
3. `chat_id` 는 마스킹 대상이 **아니다**(비밀이 아니고, 가리면 오설정 진단이 불가능해진다)

**R6. 로그 파일** — `logs/telegram.log`(구 `logs/kakao.log`). 로깅 실패는 무시한다.

---

## §4. 변경 대상 파일

### 4.1 신규

| 파일 | 내용 |
|---|---|
| `engine/notify/telegram.mjs` | §3 전부 |
| `scripts/telegram-test.mjs` | 구 `kakao-test.mjs` — 발송 1건 점검. **`state/*-token.json` 잔여 출력 제거** |
| `supabase/migrations/0019_telegram_watchdog.sql` | §5.3 |

### 4.2 삭제

| 파일 | 비고 |
|---|---|
| `engine/notify/kakao.mjs` | |
| `scripts/kakao-test.mjs` | `gui/main/daemonControl.ts:816` 의 경로 문자열을 함께 고친다 |

### 4.3 수정

| 파일 | 변경 |
|---|---|
| `engine/daemon.mjs:52` | import 경로·이름(`kakaoConfigured`→`telegramConfigured`, `notifyKakaoBlock`→`notifyBlock`). ⛔ `notifySafe` 정의(`:177`)와 25개 호출부는 **손대지 마라** |
| `scripts/premarket.mjs:37` · `rollover-lines.mjs:39` · `core-monthly.mjs:828` | import 경로·이름 |
| `engine/mirror/watchdog.mjs` | §5.2 |
| `engine/paths.mjs:15` · `engine/httpTimeout.mjs` | 주석의 `kakao.mjs`·`KAKAO_TIMEOUT_MS` |
| `supabase/functions/notify-daemon-stale/index.ts` | §5.4 |
| `scripts/supabase-selftest.mjs:673, 682, 707-708` | Vault 필요 시크릿 **4종** + 안내 문구 |
| `gui/main/daemonControl.ts` | spawn 경로 · `notifyKakaoScript`→`notifyScript` · `_setKakaoNotifierForTest`→`_setNotifierForTest` · 주석 |
| `gui/main/settings.ts:118-119` | §7.2 |
| `gui/renderer/src/components/SettingsView.tsx` | §7.3 |
| `gui/renderer/src/components/StatusBadges.tsx:107-115` | §7.3 |
| `gui/renderer/src/components/Settings.module.css:7` | 주석 |
| `scripts/test-gate.mjs` | §8 |
| `scripts/test-env-config.mjs:55, 66, 68, 71` | §8.3 |
| `scripts/test-supabase-mirror.mjs` · `scripts/test-command-queue.mjs` | 주석 문구 |
| `.env.example` | §7.1 |
| `docs/ARCHITECTURE.md` | §1 그림 · §2.3 · **§7 전면** · §8 표 |
| `docs/SystemDesign.md` | 40·59·73·155·223·228·248·508-509·520·657·667·670·690·743·794·797·800·835·859행 |
| `docs/COMMANDS.md` · `docs/OVERVIEW.md` · `docs/STATUS.md` | 명령·플로우·상태 문구 |
| `shared/glossary.json` | `:61`(손절선) · `:229`(누적 손익) 의 "카톡/카카오톡" → "텔레그램". ⛔ 트리 안으로 복사하지 마라 · ⛔ `aka` 필드를 빼지 마라 |
| `docs/WORK-NEXT-backlog.md` | §12.1·§12.2 |
| `docs/WORK-2026-08-12-premarket-two-stage-trigger.md` | §12.3 — **§8-3 한 곳만** |

### 4.4 ⛔ 수정하지 않는 것

- `docs/archive/**` — 과거 기록이다. **고치지 마라**(당시 사실이 바뀌지 않는다).
- `docs/WORK-2026-08-18-*.md` 등 **다른 살아 있는 스펙의 회고 서술** — 단,
  `WORK-2026-08-18-watchdog-not-started.md` 는 v8 감시자 스펙이라 **Vault 시크릿 이름을 담고 있는지
  확인 1건**(담고 있으면 그 줄만 고친다).
- `gui/dist/**` · `gui/release/**` — 빌드 산출물(`.gitignore` 소관).
- `supabase/migrations/0007`·`0008` — **기존 마이그레이션은 수정하지 않는다.** 0019 가 얹는다.

---

## §5. 감시자 경로

### 5.1 최종 그림

```
pg_cron(1분) → check_daemon_alive()            [0008 소유 · 무변경]
                 ├ watchdog_secret('WATCHDOG_FUNCTION_URL')
                 ├ watchdog_secret('WATCHDOG_INVOKE_KEY')
                 └ net.http_post(우리 함수 주소, {text}, Bearer <INVOKE_KEY>)
                        ↓
            Edge Function notify-daemon-stale   [본문 교체]
                 ├ watchdog_telegram_config()  →  {bot_token, chat_id}
                 └ POST api.telegram.org/bot<T>/sendMessage  {chat_id, text}
```

### 5.2 `engine/mirror/watchdog.mjs`

**삭제:** `cachedAccessToken()` · `pushKakaoAccessToken()`.

**`configureWatchdog(cfg, {log})` 규칙 (개정):**

1. `invokeKeyState()` 판정은 **그대로**(`'unset'` → 조용히 비활성 · `'too-short'` → 경고). **유지.**
2. `functionUrl(cfg.url)` 이 없으면 `{configured:false, reason:'SUPABASE_URL 없음'}`. **유지.**
3. 🆕 **텔레그램 자격증명을 §3.2 R1 과 같은 정규식으로 검사한다.** 하나라도 무효면
   **아무것도 push 하지 않고** 반환한다:
   `{ configured: false, reason: 'TELEGRAM_BOT_TOKEN·TELEGRAM_CHAT_ID 가 없어 감시자 경보 채널이 없습니다 — 감시자를 켜지 않았습니다' }`
   - ⛔ **이 문자열에 "미설정" 을 넣지 마라.** `engine/mirror/index.mjs:153` 이
     `!/미설정/.test(w.reason)` 로 **원격 로그 경고를 삼킨다.** 여기서 삼키면
     *"`WATCHDOG_INVOKE_KEY` 는 넣었는데 경보는 안 오는"* 상태가 **조용해진다** — 켰다고 믿는
     사람이 사고 때 아무 알림도 못 받는 것이 이 기능의 최악의 실패 방식이다(`:55-59` 의 기존 판단).
   - **왜 "전부 아니면 전무" 인가.** URL·KEY 만 올라가 있으면 `check_daemon_alive()` 가 stale 을
     **claim 하고**(`stale_alerted_at` 소비) Edge Function 이 토큰을 못 찾아 500 을 낸다 →
     **그 사이클 경보가 조용히 유실되고 다시 울리지 않는다.** 반대로 URL·KEY 가 없으면 기존 코드
     (`0007:207-212`)가 **claim 을 되돌려** 설정이 끝난 뒤 첫 주기에 울린다. **기존 경로를 재사용해
     새 SQL 분기를 만들지 않는다.**
4. 4종을 **이 순서대로** push 한다 (⚠️ **2026-09-21 TG2 리뷰가 정정했다 — 초안은 URL·KEY 가
   앞이었다. ⛔ 되돌리지 마라**):
   `TELEGRAM_BOT_TOKEN` · `TELEGRAM_CHAT_ID` · `WATCHDOG_FUNCTION_URL` · `WATCHDOG_INVOKE_KEY`
   - **왜 이 순서인가 — DB 가 발사 스위치로 보는 값(URL·KEY)을 마지막에 올린다.**
     `check_daemon_alive()`(`0007:205-212`)는 **URL·KEY 둘만 보고** 발사할지 claim 을 되돌릴지
     정한다(텔레그램 자격은 DB 에 노출조차 하지 않는 것이 §5.3-3 의 설계라 볼 방법이 없다).
     URL·KEY 가 먼저 올라간 뒤 BOT/CHAT push 가 실패하면 DB 는 *"채널 준비됨"* 으로 보고
     `stale_alerted_at` 을 **claim 한 채** 발사하고, Edge Function 이 `telegram_not_configured` 로
     실패해 **그 사이클 경보가 유실되고 다시 울리지 않는다** — 3번이 막으려던 바로 그 실패가
     push 중간 실패로 되살아난다. 이 순서면 어디서 실패해도 URL·KEY 가 아직 없어
     `0007:207-212` 의 claim 되돌리기가 돈다. `G-TG7 ⓐ` 가 순서를 잠근다.
   - 이 순서가 실제로 의미를 갖는 이유는 **§5.3-6 의 Vault 정리가 URL·KEY 를 지우고 같은
     부팅이 다시 채우기** 때문이다 — 옛 값이 남아 있으면 순서가 무의미해진다.
5. 예외는 **그대로 삼키고** 사유를 `scrubValues(e.message, [key, botToken])` 로 가린 뒤 로그 1줄.
   (⛔ `chat_id` 는 scrub 대상에 넣지 마라 — §3.2 R5-3)
6. 성공 로그에서 *"다음 토큰 갱신 때 채워집니다"* 문구를 **삭제한다**(갱신이 없다).

**✅ 실측(2026-09-21):** `engine/mirror/index.mjs` 에서 `ensureSchema`(`:123`)가
`configureWatchdog`(`:152`)보다 **앞에서 돈다.** 따라서 0019 적용과 4종 재-push 가 **같은 부팅에서**
끝난다 — §5.3 의 Vault 정리가 감시 공백을 만들지 않는다.

### 5.3 `supabase/migrations/0019_telegram_watchdog.sql`

**멱등이어야 한다**(`create or replace` · 예외 가드). **`check_daemon_alive()` 는 건드리지 않는다**
— 그 함수가 쓰는 이름 두 개(`WATCHDOG_FUNCTION_URL`·`WATCHDOG_INVOKE_KEY`)는 그대로 살아 있다.
⛔ **0008 의 본문을 0019 에 복사하지 마라**(두 벌이 되는 순간 드리프트가 시작된다).

1. `watchdog_secret(p_name)` **재정의** — 허용 목록을
   `('WATCHDOG_FUNCTION_URL','WATCHDOG_INVOKE_KEY','TELEGRAM_BOT_TOKEN','TELEGRAM_CHAT_ID')` 로 교체.
   `revoke` 4줄 동일하게 다시 적용.
2. `watchdog_set_secret(p_name, p_value)` **재정의** — 같은 허용 목록. `grant execute … to service_role` 유지.
   빈 값 거부·`unique_violation` 복구 로직 **그대로 유지**.
3. 🆕 `watchdog_telegram_config()` — `security definer`, `returns json`,
   `json_build_object('bot_token', watchdog_secret('TELEGRAM_BOT_TOKEN'), 'chat_id', watchdog_secret('TELEGRAM_CHAT_ID'))`.
   `revoke all from public/anon/authenticated` + `grant execute to service_role`.
   ⛔ **Edge Function 에 URL·INVOKE_KEY 를 노출하지 마라**(그쪽에서 오는 값이다 · 0007 의 판단 유지).
4. `drop function if exists public.watchdog_kakao_token();`
5. `watchdog_status()` **재정의** — `secret_names` 의 `in (...)` 목록을 1번의 4종으로 교체.
   나머지 반환 필드는 **그대로**(⛔ 값은 절대 반환하지 않는다).
6. **Vault 정리** — `do $$ … exception when others then raise notice … end $$;` 안에서
   `delete from vault.secrets where name in ('KAKAO_ACCESS_TOKEN','WATCHDOG_FUNCTION_URL','WATCHDOG_INVOKE_KEY');`
   - `KAKAO_ACCESS_TOKEN` 은 **죽은 자격증명**이다(최대 6시간짜리 + refresh 불가).
   - 나머지 둘은 **같은 부팅의 `configureWatchdog` 가 즉시 다시 채운다**(§5.2 실측). 텔레그램 자격이
     없으면 다시 채워지지 않는 것이 **의도한 fail-closed** 다(§5.2-3).
   - ⛔ 이 블록이 던져서 마이그레이션 전체가 롤백되면 **스키마 버전이 영구히 멈춘다** —
     반드시 예외를 notice 로 접는다(0007 의 크론 블록과 같은 패턴).
7. `insert into public.schema_version (version) values (19) on conflict do nothing;`
8. `notify pgrst, 'reload schema';`

⛔ **`VITE_APP_MIN_SCHEMA_VERSION` 을 올리지 마라** — `6` 으로 둔다(§1.2).

### 5.4 Edge Function `notify-daemon-stale`

⛔ **함수 이름을 바꾸지 마라.** `watchdog.mjs::FUNCTION_NAME` → `WATCHDOG_FUNCTION_URL` 파생 ·
배포 명령 · 0007 주석이 **동시에** 갈린다.

**유지:** GET health(무인증) · `POST` 외 405 · `INVOKE_KEY` 미설정 500 · `safeEqual` 상수시간 비교 ·
빈 본문 400 · 타임아웃 8초 · **오류 응답에 status·code 만 담는다.**

**변경:**
1. `kakaoAccessToken()` → `telegramConfig()` — RPC `watchdog_telegram_config` 호출,
   `{bot_token, chat_id}` 중 **하나라도 비면 `null`**.
2. `null` → `json(500, { error: 'telegram_not_configured' })` (구 `kakao_token_unavailable`).
3. 발송:
   `POST https://api.telegram.org/bot${bot_token}/sendMessage`,
   `content-type: application/json`, body `JSON.stringify({ chat_id, text })`.
   ⛔ `parse_mode` 금지(§3.1-5).
4. 본문 길이 상한 `1000` → **`4096`**.
5. 성공 판정 `res.ok && payload.ok === true`.
   실패 → `json(502, { error: 'telegram_send_failed', status: res.status, code: payload?.error_code ?? null })`.
   ⛔ **`description` 을 싣지 마라** · ⛔ **URL·스택을 싣지 마라**(토큰이 경로에 있다).
6. 상단 주석의 *"pg_net 은 form-urlencoded 를 못 보낸다"* 설명은 **이제 존립 근거가 아니다.**
   §2.4 의 근거 둘(토큰이 URL 경로에 있다 · `WATCHDOG_INVOKE_KEY` 관문)로 **교체해 적는다** —
   틀린 근거가 남으면 다음 세션이 "그럼 없애도 되겠네" 로 읽는다.
7. `WEB_APP_URL` 시크릿은 **더 이상 쓰지 않는다**(링크 개념 삭제) — 상수·사용처를 지운다.
   ⛔ 사용자 프로젝트의 함수 시크릿을 지우라고 요구하지는 마라(무해한 잔여다).

---

## §6. 메시지 길이

### 6.1 사실

- 텔레그램 `sendMessage` 의 `text` 는 **1~4096자**. 초과하면 400 으로 **발송 자체가 실패**한다.
- 현행 카카오 경로는 **`slice(0, 1000)` 로 조용히 잘랐다**(`kakao.mjs:129`) — 길이 처리가 "0건" 이
  아니라 **"조용한 절단 1건"** 이었다. 이 스펙이 그것도 함께 고친다.

### 6.2 규칙 R4 — `truncate(s)`

```
LIMIT = 4096
1. s.length <= LIMIT              → s 그대로 반환
2. mark = `\n…(${s.length - keep}자 잘림)` 이 되도록 keep 을 정한다
   (mark 길이가 자릿수에 따라 변하므로, keep = LIMIT - mark.length 를 만족할 때까지
    keep 을 1 감소시키며 한 번 재계산한다 — 최대 2회면 수렴한다)
3. head = s.slice(0, keep)
4. head 의 마지막 문자가 **짝 없는 상위 서러게이트**(0xD800~0xDBFF)면 1자 버린다
   — 이모지 중간에서 잘린 문자열은 400 을 부른다
5. return head + mark
```

### 6.3 판정 — **앞을 남기고 꼬리를 버린다**

근거: 이 리포의 모든 템플릿이 **첫 줄에 무엇/왜** 를 둔다 —
`🔵 매수 체결 — 삼성전자(005930)` · `🚫 <제목>\n원인: …` · `[자동매매] 데몬 응답 없음 —`.
꼬리를 남기면 **무엇에 대한 메시지인지가 사라진다.**

- ⛔ **꼬리 남기기 금지** · ⛔ **"사유 줄만 뽑아 재조립" 금지**(템플릿마다 구조가 달라
  파서가 필요해지고, 그 파서가 새 소유자가 된다)
- ⛔ **여러 건으로 쪼개 보내지 마라** — 알림 1건 = 사건 1건이라는 규약이 깨지고, 텔레그램의
  채팅당 초당 1건 제한에 걸려 **뒷부분이 유실**된다(앞부분만 남는 것과 결과가 같은데 실패는 시끄럽다).
- ⛔ **잘렸다는 사실을 숨기지 마라** — `…(N자 잘림)` 이 본문에 남아야 한다.

### 6.4 소비자 쪽 영향

상한이 1000 → 4096 으로 **늘기만 한다.** 기존에 잘리던 장후 요약·실패 상세가 더 많이 보인다.
⛔ 이 기회에 템플릿 본문을 늘리지 마라(범위 밖 · §1.2).

---

## §7. 환경변수 · GUI

### 7.1 `.env` 키

| 키 | 필수 | 내용 |
|---|---|---|
| `TELEGRAM_BOT_TOKEN` | 선택(강력 권장) | BotFather 발급. **만료 없음.** `<bot_id>:<시크릿>` |
| `TELEGRAM_CHAT_ID` | 선택(강력 권장) | 받을 채팅 ID. 개인은 양수, 그룹은 음수 |
| `TELEGRAM_TIMEOUT_MS` | 선택 | 기본 `8000` |

**제거:** `KAKAO_REST_API_KEY` · `KAKAO_REFRESH_TOKEN` · `KAKAO_TIMEOUT_MS`

**`.env.example` 블록 요지** (⛔ 실제 토큰·chat_id 값을 적지 마라):
- 준비 순서 4줄: ① BotFather 에서 `/newbot` → 토큰 ② **봇에게 아무 메시지나 1건 보낸다**(봇은 먼저
  말을 걸 수 없다) ③ `getUpdates` 로 `chat_id` 확인 ④ 두 값을 아래에 입력
- *"비워 두면 알림만 꺼지고 매매는 그대로 돕니다 — 다만 체결돼도 알려주지 않습니다"* 유지
- 🆕 *"**봇 토큰은 만료되지 않습니다.** 예전 카카오 방식과 달리 주기적 재발급이 없습니다"*
- 감시자 절의 *"★ 카톡 토큰은 데몬이 살아 있는 동안에만 갱신됩니다 … 6시간"* 문단을
  **삭제**하고 다음으로 교체: *"봇 토큰은 만료가 없어 데몬이 꺼진 뒤에도 감시자가 경보를 보냅니다."*
  — **이 두 줄이 §0.3 이 고친 것의 사용자 대면 표현이다.**

**기존 `.env` 의 `KAKAO_*` 줄:** 코드는 모르는 키를 보존하므로 무해하다. **사용자가 손으로
지운다**(§10). ⛔ 마이그레이션 코드를 만들지 마라.

### 7.2 `gui/main/settings.ts`

```
KAKAO_REST_API_KEY / KAKAO_REFRESH_TOKEN  →  삭제
TELEGRAM_BOT_TOKEN: { secret: true,  validate: <BOT_RE 기반 '텔레그램 봇 토큰'> }
TELEGRAM_CHAT_ID:   { secret: false, validate: <CHAT_RE 기반 '텔레그램 chat_id'> }
```
- **`chat_id` 는 비시크릿이다** — 비밀이 아니고(토큰 없이는 쓸모없다), 화면에서 값이 보여야
  사용자가 오입력을 스스로 찾는다. ⚠️ **§13 확인 필요 ②**(사용자 취향 축).
- 검증 정규식의 소유자는 **`telegram.mjs` 가 아니라 각 파일**이다 — ⛔ GUI main 이 엔진 모듈을
  import 하게 만들지 마라(`gui/main` 은 엔진에 직접 닿지 않는다는 기존 경계 · 후보 P).
  같은 정규식을 두 곳에 두는 대신 **게이트 `G-TG6` 가 두 리터럴의 동일성을 잰다.**

### 7.3 렌더러

| 대상 | 변경 |
|---|---|
| `SettingsView.tsx` | `KAKAO_FIELDS` → `TELEGRAM_FIELDS` · 섹션 제목 "카카오톡 알림" → **"텔레그램 알림"** · `SettingsSection` 유니언 `'kakao'` → `'telegram'` · 경고 문구의 "알림이 꺼져 있습니다 …" **유지** · §331행 "KIS 앱키·카카오 토큰은 이 PC를 벗어나지 않습니다" → "KIS 앱키·텔레그램 봇 토큰은 …" |
| `StatusBadges.tsx` | `kakaoOff` → `telegramOff`(필드 2종 교체) · 배지 `key`/`section` `'kakao'` → `'telegram'` · **배지 문구 "알림 꺼짐 — 체결돼도 알려주지 않습니다" 는 그대로 유지** |
| `Settings.module.css:7` | 주석 |

⚠️ **`SettingsSection` 유니언 값을 바꾸면 배지 → 설정 딥링크가 조용히 끊긴다**(문자열 매칭).
`'kakao'` 리터럴의 **모든** 사용처를 함께 바꾼다 — `G-TG1` 이 잔존 0건을 잰다.
⛔ **3단계 색 위계(차단/경고/중립)를 바꾸지 마라** — 알림 꺼짐은 **경고(주황)** 그대로다
(SystemDesign §7.1.5 의 판단이 채널과 무관하다).

---

## §8. 게이트

### 8.1 실측으로 정정된 전제

착수 문서의 *"카카오 관련 단언 29건"* 은 **`카톡|kakao` 라는 낱말이 나오는 줄 수**다.
그중 **채널 구현에 의존하는 것은 3건뿐**이고, 나머지는 **주입된 mock 의 발송 건수를 세는
채널 무관 단언**(자동 START 4건 · 지연 4건 · 무응답 감시 6건 · tick 예산 1건 · 전략 fallback 3건 …)
이라 **문구만 바뀐다.**

| 유형 | 건수 | 처리 |
|---|---|---|
| 채널 의존 — `runShim` 의 `env: { KAKAO_REST_API_KEY:'', KAKAO_REFRESH_TOKEN:'' }`(`test-gate.mjs:4873`) | 1 | **전환 필수.** 이 두 줄이 자식 프로세스의 **실발송을 막는 유일한 장치**다 → `TELEGRAM_BOT_TOKEN:'', TELEGRAM_CHAT_ID:''` |
| 채널 의존 — mock 주입 함수 이름 `_setKakaoNotifierForTest`(3곳) | 1 | 이름 변경 |
| 채널 의존 — 소스 경로 주석 `engine/notify/kakao.mjs:181`(`:9163`) | 1 | 경로·행 갱신 |
| 문구만 — `카톡 N건` 류 assert 메시지 | 나머지 | **"텔레그램" 으로 문구 교체. 단언 자체는 그대로** |
| **폐기** | **0건** | 카카오 **토큰 갱신을 재는 단언은 애초에 0건이었다** — 그것이 이 결함이 오래 산 이유다 |

### 8.2 신규 게이트 (성질을 잰다 — 대리 지표 금지)

| ID | 무엇을 잠그나 | 재는 방법 |
|---|---|---|
| **G-TG1** | **카카오 잔존 0건** | 추적 파일 전역에서 `KAKAO_`·`kapi.kakao.com`·`kauth.kakao.com`·`kakao-token.json`·`kakao.mjs`·`'kakao'`(섹션 리터럴) 가 0건. **무시 판정은 `git check-ignore`**(⛔ `skipDirs` 리터럴 금지 · 후보 `AD` 조항). **제외 대상은 `docs/archive/` 뿐이고 그 사실을 코드에 적는다** |
| **G-TG2** | **미설정 = 네트워크 0** | `globalThis.fetch` 를 카운터로 갈아끼우고 자격증명 없이 `sendText('x')` → **호출 0회** + `skipped:true`. ⛔ grep 으로 대신하지 마라 |
| **G-TG3** | **4096 상한 + 잘림 표시 + 앞 보존** | fetch 스텁으로 실제 payload 를 잡는다. 5000자 입력 → `text.length <= 4096` **그리고** `/…\(\d+자 잘림\)$/` 매칭 **그리고** 첫 40자가 입력의 첫 40자와 동일. 서러게이트 경계 케이스 1건 포함 |
| **G-TG4** | **`parse_mode` 0건** | ⓐ `telegram.mjs`·Edge Function 소스에 `parse_mode` 문자열 0건 ⓑ payload 에 `parse_mode` 키 부재. **소스 grep + 값 단언을 함께**(게이트 규약) |
| **G-TG5** | **마스킹 · URL 비노출** | 봇 토큰을 본문에 담아 되돌려 주는 실패 응답 스텁 → 반환값·로그 파일 어디에도 **토큰 원문이 없고**, `api.telegram.org` 문자열도 **없다** |
| **G-TG6** | **검증 정규식 2벌 동일** | `engine/notify/telegram.mjs` 와 `gui/main/settings.ts` 의 봇 토큰·chat_id 정규식 **리터럴이 문자 단위로 같다**(두 벌인 것은 계층 경계 때문이고, 갈리면 GUI 가 통과시킨 값을 엔진이 거부한다) |
| **G-TG7** | **감시자 push 는 전부 아니면 전무** | rpc 스텁으로 잰다. ⓐ 4종 정상 → `watchdog_set_secret` 이름 집합 `= {URL, KEY, BOT, CHAT}` ⓑ `WATCHDOG_INVOKE_KEY` 없음 → rpc **0회** ⓒ **텔레그램 자격 없음 → rpc 0회** ⓓ ⓒ의 `reason` 에 **`미설정` 이 포함되지 않는다**(`index.mjs:153` 이 삼키는 것을 막는 축 — §5.2-3) |
| **G-TG8** | **갱신 기계 부활 차단** | `engine/notify/telegram.mjs` 에 `refresh`·`accessToken`·`expiresAt`·`statePath` 0건 · `engine/mirror/watchdog.mjs` 에 `readJSON`·`statePath`·`push*AccessToken` 0건. **이것이 §0.3 결함의 회귀 잠금이다** |
| **G-TG9** | **0019 허용목록 ↔ push 대상 드리프트** | `0019_*.sql` 의 `p_name not in (...)` 리터럴 집합이 `watchdog.mjs` 가 push 하는 이름 집합과 **같다**. 갈리면 `watchdog_set_secret` 이 예외를 던지고 감시자가 **조용히** 죽는다(`Z-8` 유형) |
| **G-TG10** | **🚨 미설정이 "발송 성공" 으로 읽히지 않는다** (TG3 인계 축) | ⓐ 미설정 마커 리터럴이 `telegram-test.mjs`·`daemonControl.ts`·**dist** 세 곳에서 같고, 마커 출력이 `if (!isConfigured())` 분기 **안**이며 그 분기가 `exit 0` 으로 끝난다 · ⓑ **실 spawn 경로를 값으로 잰다** — 빈 `.env` 를 심은 임시 데이터 루트로 mock 없이 `sendAutoStartNotification` 을 호출하면 `console.error` 가 **정확히 1건**, 문구에 `미설정` 이 있고 "발송 실패" 가 **없고** 잃어버린 알림의 **첫 줄만** 실린다(⛔ notifier mock 으로 재지 마라 — `G-AG18` 이 그렇게 우회해서 이 함정이 초록인 채 살았다) · ⓒ `TELEGRAM_CHAT_ID.secret === false`(⛔ 가리면 오설정 진단 불가) · main↔renderer `secret` 일치 · `REQUIRED_KEYS` 에 `TELEGRAM` 0건 · ⓓ 배지 `section` ↔ `bind()` 앵커 일치 · 배지 문구 고정 · 두 화면 모두 `?.set` 로 부재를 견딘다 |

**게이트 규약(필수):**
- 신규 단언은 **역주입으로 실제로 잡는지 확인한다** — 초록인 채로 결함이 산 전례가 있다(`G-D62`).
- 역주입 판정은 **`exit code` 로만** 한다(⛔ 테스트 이름·출력 grep — 이름에 그 문구가 들어 있어
  거짓 양성).
- 함수 경계 구분자는 **진짜 줄바꿈**(`'\n}\n'`)이다 — 이스케이프하면 `indexOf` 가 -1 이라 검사
  대상이 파일 전체가 되고 **단언이 초록인 채로 죽는다**.
- async 테스트는 **`await check(...)`** 로 부른다(안 붙이면 실행 전에 ✅ 가 찍히고 **실제 발송까지
  시도**한 전례가 있다).

### 8.3 `scripts/test-env-config.mjs`

`:55`·`:66`·`:68`·`:71` 이 `KAKAO_REST_API_KEY` 를 **"타 설정 보존" 픽스처**로 쓴다.
전환 후 `TELEGRAM_BOT_TOKEN` 을 그 자리에 넣으면 **관리 키가 되어 의도가 흐려진다** →
관리 대상이 아닌 중립 키(예: `SOME_UNRELATED_KEY=keepme12345`)로 교체한다.

---

## §9. 세션 분할

**각 세션은 독립 커밋 가능하고, 거기서 멈춰도 정합적이다.**

| 세션 | 내용 | 담당 | 멈춰도 정합한가 |
|---|---|---|---|
| **TG1** | 로컬 발송 채널 교체 — `telegram.mjs` 신규 · `kakao.mjs` 삭제 · import 5곳 · `telegram-test.mjs` · GUI spawn 경로·mock 이름 · `paths/httpTimeout` 주석 · `.env.example` · 게이트 `G-TG1`~`G-TG6`·`G-TG8` + 기존 문구 전환 | `trading-engineer` → `code-reviewer` | ✅ 로컬 알림이 텔레그램으로 나간다. **감시자는 꺼진 상태**(Vault 에 옛 이름) — ⚠️ 이미 refresh 불가라 **새로 잃는 것이 없다**(§9.1) |
| **TG2** | 감시자 3점 — `watchdog.mjs` · `0019_telegram_watchdog.sql` · Edge Function 본문 · `supabase-selftest.mjs` · 게이트 `G-TG7`·`G-TG9` | `trading-engineer` → `code-reviewer` | ✅ 경보 경로 복구. 사용자의 Edge Function 재배포가 선행(§10) |
| **TG3** | GUI 설정·배지 — `settings.ts` · `SettingsView.tsx` · `StatusBadges.tsx` · CSS 주석 · `test-env-config.mjs` 픽스처 **+ 🚨 아래 미설정 판정 축** | `dashboard-designer` → `code-reviewer` | ✅ TG3 전에는 설정 화면에 옛 칸이 남을 뿐, 손편집 `.env` 로 이미 동작한다 |

> ### 🚨 TG3 필수 인계 — **미설정인데 "발송 성공" 으로 찍힌다** (2026-09-21 TG1 리뷰)
>
> `TG1` 이 `daemonControl.ts:816` 의 spawn 경로를 `telegram-test.mjs` 로 고치면서 **이 함정이 실제로
> 열렸다**(전에는 경로가 끊겨 도달 불가였다).
>
> - **CLI 의 미설정 exit 코드가 1 → 0 으로 바뀌었다.** `telegram-test.mjs` 가 미설정일 때 *"⏭️ 미설정 —
>   건너뜁니다"* 를 찍고 **`exit 0`** 으로 끝난다. **이것 자체는 옳다**(§12.1 `AJ` 승계 — *"미설정은 실패가
>   아니다"*). ⛔ CLI 쪽을 되돌리지 마라.
> - **함정은 소비자 계약 쪽이다.** `daemonControl.ts:825` 가 **`r.code !== 0` 을 실패로** 읽는다
>   → 미설정 설치에서 `r.code === 0` 이라 **`console.error` 가 한 줄도 안 찍힌다.**
>   `sendAutoStartNotification` 의 문서화된 불변식(*"다만 로그는 남긴다 · 조용한 실패가 최대 위험"*)과
>   **정면으로 충돌**한다.
> - **영향 범위는 호출 7곳**이다 — `daemonControl.ts:921·1012·1025·1040·1062`(자동 START 성공/실패) ·
>   `premarket.ts:591`(`AG` T3b `blocked` 카톡) · `postmarket.ts:246`(`Y-5` 장후 미실행 알림).
>   **뒤 둘은 CLAUDE.md 가 *"조용한 누락이 최대 위험"* 이라고 명시한 채널이다.**
> - ⛔ **TG3 는 경로만 보지 말고 `skipped` 판정 축을 반드시 함께 본다.** 선택지 예: GUI 가
>   `isConfigured()` 를 따로 묻는다 · CLI 가 미설정을 **stdout 마커**로 알리고 GUI 가 그것을 읽는다.
>   ⛔ **`r.code` 하나로 성공/실패/미설정 세 상태를 가르려 하지 마라** — 그것이 이 함정의 원인이다.
> - ⚠️ **어떤 게이트도 이 dangling 경로를 잡지 못했다** — `G-AG18` 은 `_setKakaoNotifierForTest` mock 을
>   주입해 **실 spawn 경로를 우회**한다. TG3 는 이 축을 값으로 재는 단언을 남겨라.

> ### 📌 TG3 가 넘긴 것 — TG4·TG5 에서 닫는다 (2026-09-21 TG3 리뷰 · 차단 0건)
>
> - **`TG4`(문서 SSOT)에 코드 주석이 포함된다.** `gui/main/` 3파일에 채널명 *"카톡"* 이 약 30곳
>   남았다(`daemonControl.ts` 20 · `premarket.ts` 8 · `postmarket.ts` 2+). `G-TG1` 패턴은 **한글을
>   보지 않아** 잡히지 않는다. ⛔ **기계적 일괄 치환을 하지 마라** — 감시자 Vault 를 말하는 서술
>   (*"Vault 에 카톡 토큰이 없어 발송하지 못한다"*)은 **`TG2` 전까지 현재 사실**이라, 바꾸면 거짓이
>   된다. 문맥을 보고 고른다.
> - **`TG5`(백로그)에 후보 2건을 올린다.**
>   1. **GUI 의 `set` 판정이 형식을 보지 않는다.** `env.fields.*.set` 은 *"키가 있고 값이 비지
>      않음"* 까지만 본다(`envFile.valueOf`). 손편집으로 **형식이 틀린 값**을 넣으면 배지·설정
>      경고가 **둘 다 침묵**하는데 엔진은 미설정으로 본다 — 이 세션이 닫은 함정의 GUI 판본이다.
>      기본 경로는 안전하다(`.env.example` 의 `TELEGRAM` 2줄이 주석이라 복사해도 `set:false`).
>      main 에 `FIELDS[key].validate` 가 이미 있으니 `set` 과 **별개 축**으로 내려보낼 수 있다.
>   2. **패키징 빌드에서 `console.error` 가 어디에도 남지 않는다.** 그래서 불변식 *"다만 로그는
>      남긴다"* 의 실제 도달점은 **배지 하나**다. `settings.ts::logModeChange` 가 같은 이유로
>      `logs/` 에 쓴다 — 같은 패턴으로 1줄 남기는 것을 검토한다.
| **TG4** | 문서 SSOT — `ARCHITECTURE` §1·§2.3·**§7 전면**·§8 · `SystemDesign` 19곳 · `COMMANDS`·`OVERVIEW`·`STATUS` · `shared/glossary.json` | `trading-engineer` | ✅ 코드 무변경 |
| **TG5** | 백로그·연동 — 후보 `AJ` 흡수 종결 · 후보 `AK` 등재 · `live` 선결 "그 밖" 항목 교체 · `AG` §8-3 의존 1줄 · `CLAUDE.md` 문안 제시(§12.4 · **교체는 사용자가 한다**) | `trading-planner` 문안 → `trading-engineer` 편집 | ✅ 코드 무변경 |
| **TG6** | 실발송 검증 + 아카이브 이관 — §11 검증 4건 통과 확인 · 이 문서를 `docs/archive/` 로 · `STATUS.md` 이력 | 사용자 + `git-release-manager` | — 종결 |

**순서 근거:** `TG1`(로컬) → `TG2`(감시자). 반대로도 성립하지만 **TG1 을 먼저 두면 `telegram-test.mjs`
라는 실발송 검증 수단이 먼저 생겨 TG2 를 실물로 확인할 수 있다.**

### 9.1 TG1 종료~TG2 종료 사이의 감시자 공백 — 수용 근거

TG1 이 카카오 토큰 갱신 훅을 지우므로 Vault 의 `KAKAO_ACCESS_TOKEN` 은 더 이상 갱신되지 않는다.
**그러나 `.env`·`state/kakao-token.json` 의 refresh token 이 이미 만료(`KOE322`)라 갱신은
어차피 불가능했다** — 그 창구는 **TG1 이 닫는 것이 아니라 이미 닫혀 있다.** 공백의 실질 크기는
**0**이고, 명목상으로도 두 세션을 같은 날 진행하면 사라진다.
⛔ 이 근거를 *"감시자가 원래 안 중요하다"* 로 확대 해석하지 마라.

---

## §10. 사용자가 직접 해야 하는 일

> ⛔ **실제 토큰·chat_id 값을 커밋·문서·이슈에 남기지 마라**(운영규칙 8).

**TG1 직후**
1. `.env` 에 `TELEGRAM_BOT_TOKEN=` · `TELEGRAM_CHAT_ID=` 두 줄을 넣는다.
2. `.env` 의 `KAKAO_REST_API_KEY` · `KAKAO_REFRESH_TOKEN` (있다면 `KAKAO_TIMEOUT_MS`) 줄을 지운다.
3. 데이터 루트의 `state/kakao-token.json` 을 삭제한다.
4. `node --env-file=.env scripts/telegram-test.mjs` → 텔레그램 수신 확인.

**TG2 직후**
5. Edge Function 재배포:
   `supabase functions deploy notify-daemon-stale --no-verify-jwt`
   (⚠️ 배포가 늦으면 그 사이 감시자 경보만 실패한다 — 매매는 무관)
6. 데몬을 한 번 띄운다 → `0019` 자동 적용 + Vault 4종 자동 충전.
7. `node --env-file=.env scripts/supabase-selftest.mjs` → **Vault 시크릿 4종** 확인.
8. Edge Function 을 직접 한 번 POST 해 실발송을 확인한다
   (`Authorization: Bearer <WATCHDOG_INVOKE_KEY>` · body `{"text":"감시자 발송 점검"}`).
   ⛔ 키를 명령줄 인자로 노출하지 말고 `.env` 에서 읽어 넣는다.

**TG5 직후**
9. `CLAUDE.md` 헤더를 §12.4 문안으로 교체한다(관행상 사용자가 직접 붙인다).

**선택**
10. BotFather 에서 `/setprivacy`·`/setcommands` 는 **건드릴 필요 없다**(1:1 채팅이라 무관).

---

## §11. 검증 방법

| # | 무엇 | 명령·절차 | 통과 기준 |
|---|---|---|---|
| 1 | 게이트 전건 | `node scripts/test-gate.mjs` (선행 빌드는 `docs/COMMANDS.md` 확인) | 전부 ✅ · **신규 9건 포함** |
| 2 | 역주입 | 신규 단언마다 결함을 1건씩 주입 | **`exit code` ≠ 0** |
| 3 | 로컬 실발송 | `node --env-file=.env scripts/telegram-test.mjs` | 텔레그램 1건 수신 |
| 4 | 미설정 무해 | `TELEGRAM_BOT_TOKEN`·`TELEGRAM_CHAT_ID` 를 비우고 `node --env-file=.env engine/daemon.mjs --dry-run` | 기동·tick 정상 · `logs/telegram.log` 에 **skip 1줄만** · 네트워크 오류 0 |
| 5 | 길이 | 4096 초과 메시지를 `telegram-test.mjs` 인자로 | 수신됨 + 끝에 `…(N자 잘림)` |
| 6 | 감시자 | §10-7·§10-8 | selftest 4종 ✅ · 텔레그램 수신 |
| 7 | 환경설정 | `node scripts/test-env-config.mjs` · `npm --prefix gui run build:renderer` · `build:main` | 전부 통과 |
| 8 | 미러 회귀 | `node scripts/test-supabase-mirror.mjs` | 통과(`settings` PATCH 축 무영향 확인) |

⚠️ **드라이런으로 엔진을 돌린 날은 워크플로우 C 1~4 전부를 드라이런 대상으로 한다.**

---

## §12. 백로그·`AG` 연동

### 12.1 후보 `AJ` — **흡수 종결**

`AJ` 는 *"카카오 리프레시 토큰이 만료돼 있다"* 이고, 이 전환은 **카카오를 제거**하므로 문제 공간이
통째로 사라진다. 백로그 `AJ` 절을 다음으로 교체한다:

```markdown
## ~~후보 AJ — `.env` 의 카카오 리프레시 토큰이 만료~~ → **후보 `AK`(텔레그램 전면 대체)로 흡수 종결 (2026-09-21)**

토큰을 다시 받는 대신 **채널을 바꾼다**는 사용자 판정으로 문제 공간이 사라졌다.
스펙: [`WORK-2026-09-21-ak-telegram-notify.md`](WORK-2026-09-21-ak-telegram-notify.md)

**`AJ` 가 남긴 판정 1건은 결론만 승계한다 — *"빈 데이터 루트 첫 기동에서 알림 채널이 죽어
있으면 기동을 막을 것인가"* → ⛔ 막지 않는다(확정).** 막으면 **알림 설정 하나가 그날 손절
감시를 0으로 만든다**(운영규칙 2 역행). 조용함에 대한 답은 **"미설정을 화면에서 시끄럽게
만드는 것"** 이고 그 소유자는 GUI 배지·설정 경고(§7.3)다. ⛔ `isConfigured()` 를 기동 게이트로
승격시키지 마라.
```

### 12.2 후보 표 · `live` 선결 절

**후보 표에 1줄 추가:**
```markdown
| **후보 AK** 알림 채널 **전면 대체** — 카카오톡 → 텔레그램 봇 | M | 🔄 **진행 중 — 스펙이 소유한다**([텔레그램 전면 대체](WORK-2026-09-21-ak-telegram-notify.md)). 🚨 **`AG` `T6` 의 선행 조건**(통지 경로가 없으면 자동화를 열 수 없다) · **감시자까지 포함** · 후보 `AJ` 흡수 · ⛔ 카카오 병행 유지안을 만들지 마라(사용자 판정) |
```

**`live` 선결 "그 밖 — 전환 전 사용자와 확인" 의 `AJ` 항목을 교체:**
```markdown
- **알림 채널이 실제로 살아 있는가** → **후보 `AK` 의 `TG6`**. 이 채널은 **손절·일일손실
  경보와 같은 채널**이라 실거래에서는 침묵의 대가가 다르다. **결함 목록이 아니라 확인
  항목**이다(알림 실패가 매매 판정을 바꾸지 않는다). 확인 수단은 실발송 1건(§11-3·§11-6).
```

### 12.3 `AG` 스펙 — **§8-3 한 곳만**

`docs/WORK-2026-08-12-premarket-two-stage-trigger.md` §8 항목 3 의 **"관측 3거래일의 절차"**
바로 앞에 다음 한 문단을 끼운다. ⛔ **그 밖의 문장·항목·머리말을 고치지 마라.**

```markdown
   - 🚨 **선행 조건 1건 추가 (2026-09-21 · 후보 `AK`).** **알림 채널이 살아 있어야 `T6` 를 연다.**
     2026-09-21 에 카카오 refresh token 이 만료(`KOE322`)해 **자동화의 유일한 통지 경로가 끊겨
     있었다** — 성공도 실패도 `blocked` 도 알 방법이 없는 상태에서 자동 트리거를 켜는 것은
     **무감시 자동화**다. 채널은 **텔레그램으로 전면 대체**한다(후보 `AK` ·
     [스펙](WORK-2026-09-21-ak-telegram-notify.md)). **`AK` 의 `TG1`·`TG2` 가 끝나고 실발송
     1건을 확인한 뒤에 관측 3거래일을 시작한다** — 확인 항목 ⓑ(*"1단계 카톡·2단계 카톡이 각각
     1건인가"*)가 채널 없이는 측정 자체가 불가능하다. ⛔ 이 조건을 `T6` 안에서 처리하지 마라
     (`T6` 는 **상수 1줄만 바꾸는 별도 커밋**이다).
```

⚠️ `AG` 의 확인 항목 ⓑ 문구에 남은 **"카톡"** 두 낱말은 `TG4` 가 아니라 **이 문단을 넣는 `TG5` 에서
함께 "텔레그램" 으로 바꾼다**(같은 항목 안이라 둘로 나누면 문서가 한 문단 안에서 모순된다).

### 12.4 `CLAUDE.md` 문안 (사용자가 직접 교체)

**ⓐ 헤더 최상단 — 다음 작업 줄에 끼운다**
```markdown
> 🚨 **`AG` `T6` 앞에 후보 `AK`(알림 채널 전면 대체 — 카카오톡 → 텔레그램)가 들어왔다.**
> 2026-09-21 에 카카오 refresh token 이 **만료**(`KOE322`)해 자동화의 **유일한 통지 경로가
> 끊겼다** — 성공도 실패도 `blocked` 도 알 방법이 없어 `T6` 를 열 수 없다. 사용자 판정:
> **토큰을 다시 받지 않고 텔레그램으로 갈아탄다(감시자까지 전면 대체).** 스펙:
> [`docs/WORK-2026-09-21-ak-telegram-notify.md`](docs/WORK-2026-09-21-ak-telegram-notify.md).
> ⛔ **카카오를 병행 유지하는 코드를 만들지 마라** · ⛔ **`AUTO_TRIGGER_ENABLED` 를 켜지 마라**(`T6` 소관).
```

**ⓑ 재발 방지 조항 (`AK` 종결 시 남긴다)**
```markdown
> - ⛔ **텔레그램 발송 경로에 토큰 갱신·만료 처리를 만들지 마라 (`AK`).** 봇 토큰은 **만료가
>   없다** — 그것이 이 전환의 목적 전부다. 카카오 시절 `access_token` 6시간 + **갱신 주체가
>   데몬**이라는 조합이 **"데몬이 죽으면 6시간 뒤 감시자도 벙어리"** 를 만들었다(정작 필요한
>   순간에). `G-TG8` 이 잠근다. ⛔ **요청 URL 을 로그·예외·원격 로그에 싣지 마라** — 카카오는
>   토큰이 헤더였지만 **텔레그램은 URL 경로에 있다**(`G-TG5`). ⛔ **`parse_mode` 를 켜지 마라**
>   (본문의 `*`·`_`·`-` 가 400 을 만든다 · `G-TG4`). ⛔ **4096자 초과를 조용히 자르지 마라** —
>   **앞을 남기고** `…(N자 잘림)` 을 본문에 적는다(첫 줄이 무엇/왜를 말한다 · ⛔ 분할 전송 금지).
>   ⛔ **감시자 자격 push 를 부분 성공으로 만들지 마라** — URL·KEY 만 올라가면 `check_daemon_alive`
>   가 stale 을 **claim 하고** 발송에 실패해 **그 사이클 경보가 영영 유실된다**(`0007:207-212` 의
>   claim 되돌리기가 답이다 · `G-TG7`). ⛔ 그 거부 사유 문자열에 **"미설정"** 을 넣지 마라
>   (`engine/mirror/index.mjs:153` 이 원격 경고를 삼킨다 — 켰다고 믿는 사람이 침묵을 만난다).
```

**ⓒ 워크플로우 C·운영 문구** — "카카오톡/카톡" → "텔레그램". ⛔ **규칙 2(손절 우선)·규칙 4·
제0원칙·제1원칙 문장은 손대지 마라.**

---

## §13. 사용자에게 확인할 것 (판단이 갈린다)

1. 🔧 **`pg_net` 직결로 Edge Function 을 아예 없앨 것인가?**
   텔레그램은 `application/json` 을 받으므로 **Edge Function 의 존재 이유(form-encoded 변환)가
   사라진다** — 컴포넌트 하나를 통째로 지울 기회다.
   **기획자 제안: 유지**(§2.4). 기각 근거는 *"봇 토큰이 URL 경로에 있어 `pg_net` 의 요청/응답
   테이블에 남을 수 있다"* 인데 **그 보존 범위가 미측정**이다.
   → 없애는 쪽으로 가려면 **실측이 선행**한다(Supabase 프로젝트에서 `net.http_request_queue` ·
   `net._http_response` 에 URL 이 남는지 1회 확인 · 10분). ⛔ 추측으로 결정하지 마라.

2. 🖥️ **`TELEGRAM_CHAT_ID` 를 GUI 설정에서 값이 보이게 할 것인가?**
   **기획자 제안: 보이게 한다**(비시크릿). 토큰 없이는 쓸모없는 값이고, 보여야 오입력을
   스스로 찾는다. 화면 공유·원격 지원 시 노출을 꺼린다면 시크릿(등록됨/미등록)으로 바꾼다.

3. 📁 **`state/kakao-token.json` 을 코드가 1회 삭제하게 할 것인가?**
   **기획자 제안: 하지 않는다**(§2.2). 파일이 남아도 무해하다(이미 만료). 다수 설치를 관리 중이라
   일괄 정리가 필요하다면 그때 다시 판단한다.

4. 🔔 **그룹 채팅으로 받을 것인가?**
   `CHAT_RE` 가 음수를 허용하므로 그룹도 그대로 동작한다. 단 **그룹은 분당 ~20건 제한**이 개인
   채팅보다 빡빡하다 — 손절이 여러 종목에서 동시에 터지는 날 뒤쪽이 유실될 수 있다.
   **기획자 제안: 1:1 개인 채팅.** 그룹을 쓸 계획이면 알려 달라(§1.2 의 "limiter 신설 금지" 를
   다시 판단해야 한다).

5. 📊 **`TG6` 관측을 며칠 할 것인가?** 실발송 1건으로 충분한지, 아니면 거래일 1~2일 실제 알림을
   받아 본 뒤 `AG` `T6` 로 갈지. **기획자 제안: 실발송 1건 + `TG2` 감시자 실발송 1건으로 종결**
   (알림은 매매 판정을 바꾸지 않으므로 관측 기간의 값이 작다).

---

## §14. 토큰 영향

**LLM 호출 증감: +0회/일.** 전 경로가 결정론이다. 개발 세션 비용만 발생하고, 세션 6개는
각각 독립 커밋이라 컨텍스트가 누적되지 않는다(워크플로우 D 개발 세션 예산 규약).

---

## §15. 면책

본 문서는 자동매매 **모의** 시스템의 내부 설계 문서이며 **투자 자문이 아니다.**
모의투자 성과는 실거래를 보장하지 않는다.
