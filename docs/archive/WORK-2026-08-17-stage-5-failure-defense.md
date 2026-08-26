# WORK — 단계 5: 2단계 장애 방어

> **상위 설계:** [`SystemDesign.md`](../SystemDesign.md) §9.1 (PC가 꺼지면 손절이 안 걸린다 · 이 시스템 최대의 위험) · §11-4 (하트비트 단절 판정 기준 N · 2단계 경보 채택 여부) · §12 단계 5 · [`ARCHITECTURE.md`](../ARCHITECTURE.md) §7 (카톡 알림 · 기존 인프라)
> **선행 단계:** 단계 4 (전략 테이블화) 종결. 이 단계는 **하트비트 미러**(단계 1)와 **카톡 인프라**(`engine/notify/kakao.mjs`)에 얹는다 — 매매 로직과는 독립이다.
> **작성:** 2026-08-17 · **기획자:** trading-planner
> **상태:** ✅ **종결 (2026-08-18)** — S1·S2 완료·실측 전건 통과(§⑥) · **S3 는 ⑧-5 리서치 결과로 취소**(가격 조건 주문이 KIS 에 없다 · 아래 §⑧-5) · **규모:** M (S1 XS + S2 M · S3 미실행)

---

## 0. 이 단계의 불변식

**이 절은 확정된 것만 담는다. §11 미결로 열린 항목은 여기 넣지 않는다** — 사용자 답변이 오면 결정을 §③으로 옮기고 그때 이 절에 잠근다.

1. **감시자는 클라우드에 있다.** 데몬이 죽었는데 데몬이 알릴 수는 없다. 각자 Supabase의 `pg_cron` + `pg_net`이 자기 프로젝트 안에서 완결한다. **외부 인프라·유료 티어 없음**(제0원칙).
2. **1단계 방어(웹 배너)는 이미 있다.** `frontend/src/lib/freshness.ts`의 `HEARTBEAT_STALE_SEC = 60`이 배지·`SafetyBanners`를 소유한다. **이 단계는 1단계를 대체하지 않고 위에 얹는다** — 화면을 안 보고 있을 때의 채널이다.
3. **판정 원천은 `daemon_heartbeat.last_seen_at`이다.** 단일 행(id=1), 데몬이 30초 주기로 upsert. 새 컬럼·새 테이블은 넣지 않는다. 데몬 재기동·모드 전환에 강건한 이유가 이미 여기에 있다.
4. **카톡 발송 실패가 재시도 폭주를 일으키지 않는다.** `engine/notify/kakao.mjs`가 로컬에서 지키는 원칙 — "실패해도 매매를 안 막는다" — 을 클라우드 감시자도 그대로 지킨다. 한 번 경보를 낸 뒤 복구 신호를 받기 전까지 재발송하지 않는 상태 기계가 필수다.
5. **`SUPABASE_SERVICE_ROLE_KEY`는 감시자 경로에 필요 없다.** 감시자는 데몬 없이 DB 안에서 도는 SQL 함수다. 카톡 REST API 호출에 필요한 `KAKAO_REST_API_KEY`·`refresh_token`은 **Supabase Vault**(또는 Edge Function secrets)에 저장한다 — 데몬의 로컬 `.env`가 SSOT이고 사용자가 초기 1회 감시자용으로도 등록한다.
6. **인간 관문과 정합한다.** 능동 경보는 **알림만** 발송한다. 명령을 발행하지 않는다(원격 STOP은 단계 3의 웹 → `daemon_commands` 경로가 이미 있다). 백스톱 주문(§③-2 미결)은 신규 진입이 아니라 **이미 열린 포지션의 자동 청산**이라 §CLAUDE.md "인간 관문"과 충돌하지 않는다 — 단, 이 정합은 백스톱이 채택될 때 §③에 정식으로 잠근다.
7. **범위 α 확정** (2026-08-17 사용자 승인) — 능동 경보만 이번 단계에서 실장한다. 백스톱은 S1 리서치 결과에 따라 S3(조건부) 또는 단계 6 으로 승격 · 결과 확인 전까지 스코프에 포함하지 않는다. 근거: 능동 경보는 인프라 0·즉시 가능이지만 백스톱은 KIS 실호출 결과가 스코프를 결정한다 — 묶으면 감시자 배포가 KIS 결과에 볼모.
8. **KIS 모의 스톱 주문 실측 승인** (2026-08-17 사용자 승인) — S1 §⑧-5 실측을 허가한다. 소량이라도 계좌 상태를 바꾸는 실측이라 §CLAUDE.md 운영규칙 5 에 준하는 명시적 승인이 필요했고 받았다. 실행 절차·소량 규모는 실측 착수 직전에 사용자와 재확인.
9. **하트비트 단절 임계 N = 5분** (2026-08-17 사용자 승인 · 前 U-1). 배지·배너는 60초로 즉시반응, 카톡은 5분으로 백업. 근거·트레이드오프는 §③-1.
10. **2단계 카톡 경보 채택** (2026-08-17 사용자 승인 · 前 U-2). 근거는 §③-2 — 화면 안 볼 때의 채널.
11. **Vault 를 카톡 자격 저장 SSOT 로 채택** (2026-08-17 사용자 승인 · 前 U-4). `KAKAO_REST_API_KEY`·`KAKAO_REFRESH_TOKEN`·`KAKAO_ACCESS_TOKEN`·`EDGE_FUNCTION_INVOKE_KEY` 모두 Vault. CLAUDE.md "KIS 앱키는 로컬 `.env` 를 벗어나지 마라" 는 **KIS 앱키 한정 원칙**이라 이 결정과 충돌 없음. 카톡 REST 키는 매매 권한 없이 알림 발송만 · Vault anon 스키마 격리 실증(⑧-3) 로 최소 노출 표면.
12. **access_token 6시간 만료 리스크 수용 · 옵션 (i)** (2026-08-17 사용자 승인 · 前 U-7). 데몬이 refresh_token 으로 갱신 후 Vault 에 저장하는 경로만 구현 · 감시자는 갱신 안 함. **감시자 유효 창구는 6h** — 데몬 살아있는 동안 갱신 유지, 6h 초과 정전은 경보 실패(수용). 대안(감시자 자체 갱신) 채택하지 않음 — 복잡도·저장 표면 증가 대비 실익 낮음.

**CLAUDE.md 확정 결정 재확인 (재추론 금지):**

- **`replica identity full`을 걸지 마라** (CLAUDE.md 함정). 이 단계는 Realtime을 건드리지 않지만, 감시자용 인덱스나 트리거를 추가할 때 이 원칙을 위반하는 마이그레이션이 나오지 않도록 selftest 절 [4] FORBIDDEN 목록에 새 테이블·publication이 없는지 재확인한다.
- **하트비트 필드는 단계 4에서 `active_strategy_key`까지 확정됐다.** 감시자는 이 컬럼을 알 필요가 없다 — `last_seen_at`만 본다.

---

## ① 배경·범위

### 왜 이걸 지금 하는가

**§9.1의 진단이 그대로 위험이다.** 정전·윈도우 업데이트 재부팅·인터넷 단절 시 데몬이 죽고 보유 포지션이 무방비가 된다. 단계 2에서 배너가 붙었지만 **화면을 안 보고 있을 때는 배너가 없다** — 카톡이 그 채널을 채운다.

**단계 4까지 필요한 인프라가 전부 준비됐다:**

- 하트비트 미러 (단계 1)
- 웹 배너 (단계 2, 1단계 방어)
- 원격 STOP (단계 3)
- 전략별 손절 파라미터 확정 (단계 4)

**단계 5가 마지막 방어층이다.** 그다음은 `live` 승인 스펙이 이어진다.

### 이 단계가 하는 것

- **§③-1 능동 경보** — Supabase `pg_cron` + `pg_net`이 `last_seen_at`을 주기 감시하고, N분 초과 시 카톡 REST API로 알림 발송. 자기 프로젝트 안에서 완결.
- **§③-2 백스톱 주문 리서치** — KIS 모의투자의 스톱/예약 주문 지원 여부를 **실호출로** 확인. 결과에 따라 단계 6 승격 여부를 결정.
- **§11-4 두 미결 답안 확정** — 하트비트 단절 판정 기준 N · 2단계 경보 채택 근거.
- 회귀 테스트 · 롤백 절차 · `SystemDesign.md` §11-4 해소 문구 갱신.

### 이 단계가 안 하는 것

- **백스톱 주문 실장** — S1의 리서치 결과가 "지원됨"이면 단계 6으로 승격. 이번 단계는 리서치까지만.
- **경보 채널 다양화** — 카톡 외 이메일·푸시·SMS는 만들지 않는다. 카톡이 이미 매매 알림 채널이므로 사용자가 이미 보고 있다.
- **`live` 전환** — `paper` 기준으로만.
- **감시자용 새 테이블** — 상태 기계(마지막 경보 시각·복구 표식)는 `daemon_heartbeat`에 컬럼 2개(§④-1)만 얹는다. 별도 `alert_log` 테이블을 신설하지 않는다(§③-1 근거).

---

## ② 세션 분할

**3세션.** 각 세션 종료 시점에 시스템이 정합적이다. S1·S2는 순차, S3(백스톱)는 리서치 결과가 조건.

| 세션 | 요지 | 정합 조건 (중간에 끊겨도 시스템이 돌아가는가) | 규모 |
|---|---|---|---|
| **S1** | **실호출 확인 · 결정 확정.** §⑧ 항목 전체를 사용자가 실행하고 답을 스펙 §③에 반영. `pg_cron`·`pg_net` 무료 티어 실사·Vault 접근·KIS 모의 스톱 주문 실호출 결과 수집. **코드 변경 0.** 문서만. | ✅ 아무 변경도 없다. 스펙만 갱신 | XS |
| **S2** | **능동 경보 구현.** 마이그레이션 v7 (`daemon_heartbeat`에 `stale_alerted_at`·`last_alive_check_at` 컬럼 추가) + Vault 자격 저장(사용자가 SQL Editor에서 1회) + `pg_cron` 1분 스케줄로 `check_daemon_alive()` 함수 실행(임계 5분) + **Edge Function `notify-daemon-stale` 배포**(pg_net → Edge Function → form-encoded → Kakao · §③-4 확정) + 상태 기계 검증. 데몬 코드는 **감시자 컬럼 upsert 제외 1줄 방어** 만. | ✅ 데몬이 새 컬럼을 안 쓰면 감시자만 조용히 도는 상태 (경보가 반복 안 되게 상태 기계가 지킨다). 매매 무영향. | M |
| **S3** | **백스톱 주문 실장.** S1 결과가 "KIS 모의 스톱 주문 지원됨"인 경우에만 진입. 지원 미확인이면 **단계 6으로 승격하고 이 세션은 생략** — SystemDesign §12에 단계 6을 추가. | ✅ S3가 없어도 능동 경보는 완결. 백스톱은 부가 방어층 | 조건부 |

**중요:** S3는 **S1의 리서치 결과에 따라 존재 여부가 결정된다.** "지원 미확인" 또는 "확인은 되지만 리스크가 큰 예약주문 API만 있음"이면 이 단계에서는 S1·S2만 종결하고 S3 자체를 다음 단계로 미룬다.

---

## ③ 결정 (§11-4 답과 근거)

### ③-1 하트비트 단절 판정 기준 N — **5분** (제안)

**근거 3축:**

- **정규장 하트비트 주기 30초 · 웹 배너 임계 60초(2주기).** 배너는 "즉시 반응이 필요한 사람"이 볼 화면이니 짧게 잡았다. 카톡은 그 반대다 — 화면을 안 보고 있는 사람에게 가는 채널이라 오경보 페널티가 더 크다.
- **오경보 vs 지연경보 트레이드오프.** 30초 하트비트에 대해 5분(10주기)이면:
  - 오경보: limiter 지연·네트워크 순단·데몬 재기동 3~4초는 흡수한다. 실사용 부담 낮음.
  - 지연경보: 사고 발생 시 **최대 5분 손절 미작동.** 이는 배너(60초)가 이미 방어 중이고, 배너를 못 보는 사용자에 대한 백업이므로 허용 가능.
- **`pg_cron` 최소 주기가 1분이다.** 5분 임계면 감시 함수를 1분 또는 5분 주기로 돌린다(§④-2에서 결정).

**단일 임계(배지/배너와 동일)로 두 층 완결이 갈린다는 뜻이다:**

| 층 | 임계 | 목적 |
|---|---|---|
| 1단계 (웹 배너) | 60초 | 즉시 반응 — 화면을 보고 있을 때 |
| 2단계 (카톡) | **5분** | 백업 반응 — 화면을 안 보고 있을 때 |

**대안(사용자 판단 대상):** 3분(더 민감·오경보 위험 ↑) 또는 10분(더 관대·지연 위험 ↑). 이 절은 5분을 제안하되, **사용자 답변이 오면 §0으로 이 결정을 옮긴다.**

### ③-2 2단계 경보 채택 여부 — **채택** (근거)

**질문에 대한 답:** 폰이 켜져 있고 웹을 보고 있으면 1단계로 충분하다. 화면을 안 보고 있을 때가 위험한 순간이다.

**채택 근거 3가지:**

1. **§9.1이 "이 시스템 최대의 위험"으로 명시.** 코드 변경 없이 부가 방어층을 얹을 수 있으면 얹는다.
2. **인프라 0.** `pg_cron`·`pg_net`은 사용자 프로젝트에서 SQL 3~5줄로 켜진다. 외부 서비스·유료 티어 불필요.
3. **카톡은 이미 매매 채널이다.** 사용자가 이미 알림을 받는 앱이므로 별도 앱 설치·구독 부담 0.

**미채택 시 대안:** 웹 배너만 유지 (1단계). 화면을 안 보고 있을 때 손절이 미작동해도 다음 접속 때 알게 된다.

### ③-3 인간 관문과의 정합 — **정합함**

**§CLAUDE.md "데몬 기동은 사용자 버튼으로만" 원칙은 유지된다.**

- **능동 경보**: 알림만 발송한다. 명령·주문을 만들지 않는다. 사용자가 카톡을 보고 PC로 가서 조치한다. **관문 무손상.**
- **백스톱 주문(§③-2 미결, 채택 시)**: "이미 열린 포지션의 자동 청산" 이다. **신규 진입 게이트가 아니다.** 이미 사용자가 GUI로 데몬을 켰고, 그 결과로 열린 포지션에 대해 KIS 서버가 대신 손절을 낸다. 관문은 진입에 있고 청산은 자동이 원칙이므로(§6.1) 정합한다.

**단, 백스톱은 §③에 이 정합 논리를 정식으로 잠그기 전까지 채택하지 않는다.** S1 결과가 "지원됨"으로 나오면 단계 6 스펙에서 §0으로 옮긴다.

### ③-4 감시자 데이터 경로 — **`pg_cron` → `pg_net` → Edge Function → Kakao** (S1 ⑧-4 확정)

**pg_net 단독 직결 불가**가 S1 ⑧-4에서 확정됐다. 사유:

- `net.http_post(url text, body jsonb, ...)` 시그니처는 body 를 jsonb 로만 받고, 기본 `Content-Type: application/json` 을 강제한다. Content-Type 을 다른 값으로 넘기면 `P0001: Content-Type header must be "application/json"` 로 즉시 거부.
- Kakao `/v2/api/talk/memo/default/send` 는 `application/x-www-form-urlencoded` + body `template_object=<url-encoded-JSON>` 요구. JSON body를 받지 않는다.
- **두 요구가 정합하지 않아 중간 변환 계층이 필수**다.

**채택 경로:** Supabase Edge Function (Deno runtime · 무료 티어) 이 form-encoded 변환을 담당.

```
pg_cron (매 1분)
  → check_daemon_alive() SQL 함수
    → daemon_heartbeat.last_seen_at 검사 · stale 이면 (§③-1의 N=5분)
      → stale_alerted_at claim (조건부 UPDATE · 사이클당 1회)
      → pg_net POST → Edge Function `/notify-daemon-stale`
        → Bearer 호출 키 검증 → RPC 로 Vault 의 access_token 조회
        → form-encoded fetch → Kakao Send API
```

**★ S2 구현에서 정정된 것:** pg_net 은 요청을 큐에 넣고 즉시 반환하므로 감시 함수가 발송 성공·실패를 그 자리에서 알 수 없다 — 초안의 "실패 시 stale_alerted_at 재세팅"은 성립하지 않는다. **재시도를 하지 않는 쪽으로 확정**했다(§④ S2 정정 2).

**부담:** Edge Function 1개(`supabase/functions/notify-daemon-stale/`) 추가. Deno 소스 ~50줄. 배포는 `supabase functions deploy` (사용자 CLI). 무료 티어 대역폭 안. `SUPABASE_SERVICE_ROLE_KEY` 는 데몬만 소유(변경 없음) — Edge Function 은 자체 인증 컨텍스트.

**S2 파일 목록 변경**: §④-2 에 Edge Function 소스·배포 스크립트 추가(아래).

---

## ④ 세션별 변경 대상 파일

### S1 — 리서치·결정 확정

**코드 변경 0.** 문서만.

- `docs/WORK-2026-08-17-stage-5-failure-defense.md` — §③ 사용자 답변 반영·§0으로 결정 이관·§⑧ 결과 기록
- `docs/SystemDesign.md` §11-4 — 결과에 따라 "해소" 로 갱신 (S2 종료 시)

### S2 — 능동 경보 구현 ✅ **구현 완료 (2026-08-18)** · 실측은 사용자 대기

**실제로 들어간 것:**

| 파일 | 내용 |
|---|---|
| `supabase/migrations/0007_daemon_watchdog.sql` | 감시자 컬럼 2개 · 임계값 함수 · Vault 통로 3종 · `check_daemon_alive()` · `watchdog_status()` · pg_cron 등록 |
| `supabase/functions/notify-daemon-stale/index.ts` | Deno · form-encoded 변환 + 호출 키 검증 + health |
| `engine/mirror/watchdog.mjs` | URL 파생 · 부팅 시 Vault 주입 · 카톡 토큰 push (전부 no-op 안전) |
| `engine/mirror/index.mjs` | `initMirror` 끝에 `configureWatchdog` 1회 |
| `engine/notify/kakao.mjs` | 토큰 갱신 성공 시 `pushKakaoAccessToken` |
| `engine/mirror/map.mjs` | `heartbeatRow` 위에 "감시자 컬럼 금지" 주석 (화이트리스트가 실제 방어선) |
| `scripts/supabase-selftest.mjs` | 절 [8] 신설 |
| `scripts/test-supabase-mirror.mjs` | +18건 (총 173건) |
| `.env.example` | `WATCHDOG_INVOKE_KEY` 절 + 켜는 순서 5단계 |

**스펙 초안에서 바뀐 것 — 전부 구현 중 드러난 이유가 있다:**

1. **`running = false` 는 경보하지 않는다 (초안에 없던 가드).** 데몬은 15:40 에 스스로 멈추고
   `running=false` 하트비트를 마지막으로 찍는다. 그것을 안 보면 **매일 장 마감 5분 뒤 카톡이
   온다** — 오경보 하나로 채널 전체가 무시된다. 크래시·정전은 `running=true` 인 채 멈추므로
   이 가드가 진짜 사고를 가리지 않는다. 주말·휴일 미가동도 같은 이유로 조용하다.

2. **발송 실패 재시도 없음 (초안 §③-4 의 "500 → 다음 주기 재시도" 폐기).** `net.http_post` 는
   요청을 큐에 넣고 즉시 반환하므로 감시 함수는 성공·실패를 그 자리에서 알 수 없다. 추적하려면
   request_id 를 보관하고 다음 주기에 `net._http_response` 를 뒤져야 하는데, 그 경로는 카톡 API
   가 계속 실패할 때 **매 분 재발송**으로 이어진다(§0 불변식 4 위반). stale 사이클당 1회로
   고정했다. 실패 흔적은 `net._http_response` 에 남는다.

3. **Vault 에 카톡 REST 키·refresh_token 을 넣지 않는다 (초안 §0-5 축소).** 불변식 12 로 감시자가
   토큰을 **갱신하지 않기로** 했으므로 감시자에게 필요한 것은 `KAKAO_ACCESS_TOKEN` 하나다.
   나머지 둘을 올리면 쓰지도 않는 시크릿의 노출 표면만 커진다. Vault 항목은 3종 —
   `KAKAO_ACCESS_TOKEN` · `WATCHDOG_FUNCTION_URL` · `WATCHDOG_INVOKE_KEY`.

4. **사용자의 SQL Editor 작업이 0 이다 (초안 ⑧-3 의 수동 `vault.create_secret` 폐기).** 값은
   데몬이 `.env` 에서 읽어 `watchdog_set_secret()` 으로 채운다. Edge Function 주소는
   `SUPABASE_URL` 에서 파생한다(`${SUPABASE_URL}/functions/v1/notify-daemon-stale`) — 프로젝트마다
   다른 값을 모두가 공유하는 마이그레이션 파일에 넣을 수 없고, 사용자에게 또 하나의 `.env`
   항목을 요구할 이유도 없다. **`.env` 가 SSOT 로 남는다**(불변식 5). 사용자가 손으로 넣는 값은
   `WATCHDOG_INVOKE_KEY` 하나뿐이다.

5. **Edge Function 은 `--no-verify-jwt` 로 배포한다 (초안이 열어 둔 선택 확정).** 플랫폼 JWT 검증을
   켜면 감시자가 보내는 `Bearer <INVOKE_KEY>` 가 JWT 가 아니라 401 로 막힌다. anon 키는 공개값이라
   관문이 못 되고, service_role 키를 Vault 에 올리면 DB 전권 키가 `.env` 를 벗어난다. 전용 키
   하나를 함수가 상수시간 비교로 검증한다.

6. **확장이 없어도 v7 은 통과한다.** 마이그레이션은 모든 사용자에게 적용된다 — pg_cron 미활성
   프로젝트에서 크론 등록이 던지면 v7 전체가 롤백되고 데몬이 매 부팅마다 같은 실패를 반복한다.
   `do` 블록 + exception 으로 감싸 감시자만 조용히 꺼지게 했다. 같은 이유로 selftest 절 [8]은
   `WATCHDOG_INVOKE_KEY` 가 없으면 안내만 남긴다(✗ 아님) — **감시자는 선택 기능이다.**

**권한 배치 (§⑦ `secret:`·`auth:`):**

- `check_daemon_alive()` · `watchdog_secret()` — **어느 롤에도 EXECUTE 없음.** 전자는 열리면
  "카톡을 쏘는 RPC"가 되고, 후자는 "아무 시크릿이나 꺼내는 통로"가 된다. pg_cron 은 잡 소유자
  권한으로 돌고 security definer 안에서는 소유자 권한으로 해석되므로 grant 가 필요 없다.
- `watchdog_set_secret()`(데몬) · `watchdog_kakao_token()`(Edge Function) · `watchdog_status()`(selftest)
  — service_role 전용. 이름 인자는 허용 목록 3개로 좁혔다.
- `watchdog_status()` 는 시크릿 **이름만** 반환한다. `vault.secrets` 를 읽어 복호화조차 하지 않는다.

**롤백 (감시자만 끄기):**

```sql
select cron.unschedule('daemon-alive-check');
drop function if exists public.check_daemon_alive();
```

컬럼·나머지 함수는 남겨도 무해하다 — 데몬이 읽지도 쓰지도 않는다.


### S3 (조건부) — 백스톱 주문

S1 결과에 따라 스코프 확정. 지원 미확인 시 이 세션 자체를 단계 6 스펙으로 이관.

---

## ⑤ 회귀 테스트 계획

**S2 대상 새 회귀 (자동화):**

- `scripts/test-supabase-mirror.mjs` — 마이그레이션 v7 적용 후:
  - `daemon_heartbeat`에 `stale_alerted_at`·`last_alive_check_at` 컬럼 존재
  - `check_daemon_alive` 함수 존재
  - `pg_cron.job` 뷰에 `daemon-alive-check` 등록 확인
  - **데몬 heartbeat upsert가 감시자 컬럼을 덮어쓰지 않음** — 데몬 upsert 후 `stale_alerted_at`이 유지되는지
- `scripts/supabase-selftest.mjs` 절 [8] — 위 항목의 실계정 실증 + Edge Function health-check(`GET <function-url>/health` 200 반환)
- `scripts/test-supabase-mirror.mjs` — heartbeatRow가 `stale_alerted_at`·`last_alive_check_at` 컬럼을 payload에 넣지 않는지(회귀 축)

**Edge Function 자체 검증(수동, S2 마무리 전):**

- `supabase functions deploy notify-daemon-stale` 성공
- 로컬 `supabase functions invoke notify-daemon-stale --body '{"text":"테스트"}'` — Kakao 수신 확인
- 잘못된 Authorization 헤더로 호출 → 401 반환 확인
- Vault 미저장 시 500 반환 · 응답에 secret 노출 없음 확인

**시뮬레이션 검증 (실행은 사용자):**

- 데몬 STOP → 5분 대기 → 카톡 수신 확인
- 데몬 START → `stale_alerted_at`이 null로 리셋되는지 확인
- 데몬 STOP → 5분 대기 → 카톡 수신 → 추가 대기 5분 → **재발송 안 됨** 확인 (상태 기계)
- 데몬 START/STOP 반복 → 각 사이클마다 경보 1회씩만 발송 확인
- **6시간 이상 데몬 STOP** → access_token 만료로 경보 발송 실패 확인(U-7 리스크 실증)

---

## ⑥ 완료 정의

**S1:**
- §⑧ 실호출 확인 항목 전 항목에 사용자 답변이 있고, §③이 갱신됨
- `pg_cron`·`pg_net` 무료 티어 지원 여부 확정
- KIS 모의 스톱 주문 지원 여부 확정 → S3 스코프 확정 or 단계 6 이관 결정

**S2:** ✅ **완료 (2026-08-18) — 코드·실측 전건 통과**

**실측 (실계정·실기 · 2026-08-18 09:43~10:19 KST):**

| 케이스 | 결과 |
|---|---|
| v7 실계정 적용 | ✅ `0007_daemon_watchdog.sql` → schema v7 |
| pg_cron 실가동 | ✅ `last_alive_check_at` 이 1분 주기로 갱신 |
| Vault 주입 (데몬·selftest 두 경로) | ✅ 시크릿 3종 · 데몬 로그 `감시자 설정 완료` |
| Edge Function 배포·health | ✅ 200 `{"ok":true,"fn":"notify-daemon-stale"}` |
| 인증 (`auth:` 축) | ✅ 잘못된 Bearer → 401 `unauthorized` |
| Edge → 카카오 직접 발송 | ✅ 200 `{"ok":true}` · 폰 수신 |
| **크래시 → 5분 → 경보** | ✅ 마지막 신호 `00:58:03` · `01:03` 크론 조용(4분57초) · **`01:04` 발송**(5분57초) · 폰 수신 |
| **재발송 없음** | ✅ `01:05`~`01:10` 6주기 동안 `stale_alerted_at` 불변 · 카톡 1건 |
| **복구 리셋** | ✅ 재기동 후 `01:11` 크론에서 null 해제 |
| **정상 종료 무경보** | ✅ 경과 451초(임계 300초 초과)인데 `running=false` 라 조용 |
| **GUI STOP 실기** (2026-08-18 추가) | ✅ 버튼 → `daemon_commands`(`requested_from='gui'`) → 9초 만에 집어감 → tick 마감 후 `running=false` → **444초 경과에도 무경보**. 리뷰 차단 1번이 실기로 닫혔다 |
| selftest 절 [8] | ✅ 전항목 ✓ · exit 0 |
| 회귀 | ✅ `test-supabase-mirror.mjs` 173건 · 나머지 4종 통과 |

**곁가지로 함께 검증된 것:** 강제 종료 후 `stale lock 감지, 재사용`(단계 2.5 계좌 잠금) · 원격 STOP → tick 마감 후 종료(단계 3 명령 큐).

**실측이 잡은 결함 1건 (수정 완료):** `pushKakaoAccessToken` 이 토큰 **갱신** 시에만 돌아, 캐시된 토큰이 유효한 동안에는 Vault 가 비어 경보가 못 나갔다 — 감시자를 처음 켠 직후가 정확히 그 상태다. `configureWatchdog` 가 부팅 시 현재 토큰을 함께 push 하도록 고쳤고(둘이 서로 보완한다), selftest 도 같은 주입을 하도록 해 실측이 "데몬 띄웠다 다시 selftest" 왕복이 되지 않게 했다.

**리뷰 반영 (code-reviewer · 2026-08-18):** 차단 3건 + 권고 5건. 상태 기계·권한·시크릿 취급·마이그레이션 롤백 내성은 통과했고, 걸린 것은 전부 **"정상 종료"의 정의가 좁아서 생긴 오경보 경로**였다.

1. **`bug:` GUI STOP 이 오경보를 낸다** — `gui/main/daemonControl.ts` 가 `child.kill('SIGTERM')` 인데 Windows 에는 실제 시그널이 없어 핸들러조차 돌지 않는다. `running=true` 인 채 하트비트가 멈춰 5분 뒤 경보가 나간다. STOP 은 정규 종료 수단이라 **오경보가 상시화**된다(실측은 원격 STOP 큐 경로만 덮었다). → **GUI STOP 을 명령 큐 경로로 바꿨다**(사용자 결정). 데몬 코드 변경 0 · 미러가 꺼진 설치는 곧바로 시그널 폴백(그런 설치엔 감시자도 없어 오경보도 없다). **덤으로 in-flight 매도 절단 위험도 닫혔다** — tick 마감 보장이 붙는다.
2. **`bug:` 드라이런을 걸러내지 않았다** — 주문을 내지 않는 데몬이 죽어도 "손절·익절 감시가 멈췄다"가 나간다. 개발 중 빈번해 1번과 곱해진다. → `v_dry_run is true` 제외.
3. **`bug:` 짧은 키가 "미설정"으로 접혔다** — 호출부들이 미설정을 정상으로 흘려 **감시자가 조용히 꺼진다**. 켰다고 믿는 사람이 사고 때 아무 알림도 못 받는 것이 이 기능 최악의 실패 방식이다. → `invokeKeyState()` 로 `ok`/`unset`/`too-short` 를 갈라 경고·✗ 를 낸다.

권고 반영: pg_cron·pg_net **둘 다** 확인 후 크론 등록(하나만 켜지면 매 분 예외→롤백) · `watchdog_set_secret` 의 select→create 경합을 `unique_violation` 으로 접음 · 실패 사유에서 토큰·호출 키 scrub(`daemon_logs` → 웹 로그 화면까지 가는 문자열이다) · 죽은 `lastSeenAt` payload 제거 · `WEB_APP_URL` 세 번째 사본을 `.env.example`·CLAUDE.md 함정에 등록.

**미채택 1건:** `last_alive_check_at` 매분 UPDATE 가 웹 구독자의 `refresh()` 를 매분 유발한다는 지적. 관측 컬럼을 stale 진입 시에만 찍으면 "크론이 살아 있는가"를 볼 수 없게 되는데, 그 관측이 selftest 절 [8]의 핵심 진단(실제로 이번 실측에서 크론 가동을 확인한 유일한 신호)이다. 판정은 `last_seen_at` 기준이라 생사 판정에는 영향이 없고, 분당 1회 갱신은 무료 티어에서 무시할 수 있다.

**배포 함정 (다음 사용자를 위해):** 대시보드 "Deploy a new function" 은 **임의의 기본 이름**(`super-service` 등)을 미리 채워 둔다. 그대로 배포하면 slug 가 어긋나 감시 함수가 파생하는 URL 과 맞지 않고, **Supabase 는 slug 변경을 지원하지 않아 재생성 외에는 방법이 없다.** 파일도 `index.ts` 하나여야 한다(별도 파일을 추가하면 진입점이 아니라서 기본 Hello World 가 응답한다).

**S3 (조건부):** ❌ **취소 (2026-08-18, 사용자 결정)**

⑧-5 리서치가 "KIS 에 가격 조건 주문이 없다"로 나왔다. 백스톱의 전제 — *KIS 서버가 가격 도달 시
대신 팔아준다* — 가 성립하지 않으므로 **단계 6 으로 미룰 이유도 없다.** 우회안(기간예약 지정가
매도)은 이중 매도 위험 때문에 별도 설계가 필요해 `WORK-NEXT-backlog.md` 로 옮겼다.

---

## ⑦ 위험·리뷰 관문

**리뷰 축(code-reviewer 필수):**

- `secret:` — Vault에 저장된 카톡 자격이 로그·응답에 유출되지 않는지 (감시 함수·Edge Function 오류 메시지가 secret을 담아 반환하는 경로 차단). Edge Function 은 catch 블록에서 응답 본문에 stack trace 를 실지 않고 status·code 만 반환.
- `atomic:` — 상태 기계의 UPDATE가 원자적인가 (감시 함수 재진입 시 이중 경보 방지)
- `idem:` — 감시 함수 자체가 멱등한가 (동시 실행 시 이중 경보 방지 — `pg_cron`이 동시 실행을 만들 순 없지만 사용자가 수동 호출할 수 있다)
- `ratelimit:` — 경보 재발송 방지 상태 기계가 있는지 (이걸 놓치면 매 분 카톡 1건씩 나간다 — 카카오 API 일 한도까지 소진)
- `bug:` — **감시자 컬럼을 데몬 upsert가 덮어쓰지 않는지.** heartbeatRow가 이 컬럼을 include하면 매 30초 리셋되어 상태 기계가 무력화된다 (§④ S2에 못박음)
- `auth:` — Edge Function 이 임의 호출자로부터 자기를 지키는가. `Authorization: Bearer <EDGE_FUNCTION_INVOKE_KEY>` 검증 없으면 공개 URL 을 아무나 두들겨 사용자에게 스팸 카톡 발송 가능. Vault + 감시 함수만 이 키를 안다는 규약을 코드에 못박는다.

**마이그레이션 롤백 불가 축:**

- v7 마이그레이션은 컬럼 추가만 한다 (drop 없음). 롤백 시 `alter table ... drop column`으로 되돌리되, **데몬은 이 컬럼을 안 쓰므로 스키마 롤백 없이 함수·크론만 제거해도 무해**하다 → 롤백 절차: `select cron.unschedule('daemon-alive-check'); drop function public.check_daemon_alive();` 2줄로 감시자만 끄기가 가능. 이 절차를 S2 커밋 메시지에 기록.

**Realtime 회귀 축(CLAUDE.md 함정):**

- 새 컬럼이 `positions`·`watchlist`의 replica identity를 건드리지 않는지 (touch 대상은 `daemon_heartbeat`뿐이라 원칙적으로 무관하지만 selftest 절 [4] FORBIDDEN 목록에 신규 테이블이 추가되지 않았는지 확인)

**engine/ 변경 여부:**

- **최소.** `engine/mirror/map.mjs`의 `heartbeatRow` 시그니처가 신규 컬럼을 명시적으로 제외하는 1줄 방어 외 변경 없음. **매매 로직·리스크 로직 무변경.**

---

## ⑧ 실호출 확인 항목

**S1의 본체.** 사용자·별도 세션이 실행할 것. 각 항목의 성공 판정 기준까지 명시.

### ⑧-1 Supabase `pg_cron` 무료 티어 실사

**확인 방법:**
1. Supabase Dashboard → Database → Extensions → `pg_cron` 검색
2. 사용자 계정의 무료 프로젝트에서 **Enable** 버튼이 활성화되는지
3. Enable 후 SQL Editor에서 `select * from cron.job` 실행

**성공 판정:**
- 무료 티어에서 활성화 가능
- `cron.job` 조회 성공 (빈 결과라도 뷰가 존재)
- **최소 스케줄 간격 = 1분** 확인 (`* * * * *`이 유효)

**실패 시 대안:**
- 무료 티어 미지원이면 **Supabase Edge Function + 외부 cron(GitHub Actions 등)** 으로 대체
  - **이 시점에 사용자 승인 재확인 필요** (제0원칙 — GitHub Actions 무료 티어 한도 내인지 명시)

**참고:** 검색 결과가 상충된다. "모든 플랜에서 활성 가능"이라는 자료와 "Pro 이상 필요"라는 자료가 공존한다. **사용자의 실제 프로젝트에서 확인만이 유일한 답이다.**

**S1 실측 결과 (2026-08-17):** ✅ 무료 티어 지원 확정. Enable 후 `select * from cron.job` 성공(빈 결과 · 뷰 존재). 최소 주기 1분 유효. U-6 자연 해소.

### ⑧-2 Supabase `pg_net` 무료 티어 실사

**확인 방법:**
1. Extensions에서 `pg_net` 검색 → Enable
2. SQL Editor에서 테스트:
   ```sql
   select net.http_post(
     url := 'https://httpbin.org/post',
     body := '{"test":1}'::jsonb
   );
   ```
3. `select * from net._http_response order by created desc limit 1`로 응답 확인

**성공 판정:**
- 활성화 가능
- httpbin에 POST 성공 (status 200)
- 응답이 `net._http_response`에 기록됨

**실패 시 대안:**
- 미지원이면 `pg_cron` 대신 Edge Function이 pg_net 없이 fetch를 쓴다 (Edge Function은 Deno runtime이라 fetch 내장)

**S1 실측 결과 (2026-08-17):** ✅ 확장 활성 · Seoul 리전(15.165.4.219)에서 httpbin 왕복 성공(200) · User-Agent `pg_net/0.20.4`. 하지만 §⑧-4 에서 **JSON body 강제** 발견 — 아래 참조.

### ⑧-3 Supabase Vault에 카톡 자격 저장

**확인 방법:**
1. `KAKAO_REST_API_KEY`·`KAKAO_REFRESH_TOKEN`을 Vault에 저장:
   ```sql
   select vault.create_secret('실제값', 'KAKAO_REST_API_KEY');
   select vault.create_secret('실제값', 'KAKAO_REFRESH_TOKEN');
   ```
2. 감시 함수(SECURITY DEFINER)에서 `vault.get_secret('KAKAO_REST_API_KEY')` 접근 확인
3. anon 역할이 Vault에 접근 못 하는지 회귀 (RLS·grant 확인)

**성공 판정:**
- 저장 성공
- SECURITY DEFINER 함수에서 조회 성공
- anon으로 조회 시 거부

**리스크:** Vault는 로컬 `.env`가 아니라 클라우드에 시크릿을 두는 첫 사례다. **CLAUDE.md 함정 "KIS 앱키는 로컬 `.env`를 벗어나지 마라"와의 관계 확인 필요** — 카톡 키는 KIS 키와 다르지만, 원칙 정합성을 사용자가 확정해야 한다.

**대안:** Vault를 안 쓰고 감시 함수 안에 자격을 하드코딩. **강력히 비추천** — 마이그레이션 파일이 리포에 커밋되면 시크릿이 새고, 사용자마다 다른 값이라 마이그레이션 파일이 사용자마다 달라진다(단계 4까지의 원칙 위반).

**S1 실측 결과 (2026-08-17):** ✅ `vault.create_secret` 저장 성공 · `vault.decrypted_secrets` 조회 성공(postgres 롤) · **`set role anon` 후 `ERROR: 42501: permission denied for schema vault`** — 스키마 단위 격리로 anon 접근 원천 봉쇄 확인. `KIS 앱키는 로컬 .env 를 벗어나지 마라` 원칙과의 관계(U-4)는 아직 사용자 판단 대기 — 카톡 키는 KIS 키와 다르지만 원칙 정합성 명시 필요.

### ⑧-4 카톡 REST API를 pg_net으로 직접 호출

**확인 방법:**
1. Vault에서 access_token 발급 로직을 감시 함수에 넣거나(복잡), 데몬이 발급한 access_token을 Vault에 주기적으로 저장(단순)
2. 후자 채택 시 `engine/notify/kakao.mjs`가 발급 후 Vault에 씀 → 감시자가 사용
3. `pg_net`으로 카카오 메시지 API에 POST:
   ```sql
   perform net.http_post(
     url := 'https://kapi.kakao.com/v2/api/talk/memo/default/send',
     headers := jsonb_build_object('Authorization', 'Bearer ' || access_token, ...),
     body := ...
   );
   ```

**성공 판정:**
- 실제 카톡 메시지 수신

**미결:** access_token 갱신(6시간 만료) 경로는 로컬 데몬 vs 감시자 중 어디서? **데몬 발급 → Vault 저장이 답**이지만 데몬이 죽어 있으면 갱신도 안 된다. 6시간 이내 감지·복구는 가능, 6시간 초과 정전은 access_token 만료로 경보 발송 실패. 이 리스크는 S2 종료 시 명시.

**S1 실측 결과 (2026-08-17):** ❌ **pg_net 단독 직결 불가**. `net.http_post` 는 body 를 jsonb 로만 받고 Content-Type 을 `application/json` 으로 강제한다 — `application/x-www-form-urlencoded` 로 넘기면 `P0001: Content-Type header must be "application/json"` 즉시 거부. `pg_get_function_arguments` 로 pg_net 함수 전체 조회 시 텍스트/폼 body 변형 시그니처 없음(v0.20.4). Kakao send API 는 form-encoded 필수라 정합 불가. **S2 아키텍처 확정: pg_cron → pg_net → Edge Function → Kakao** (§③-4 참조). Edge Function 이 form-encoded 변환·자격 조회를 담당. 실측 값진 산출물이라 실제 카톡 수신은 S2 에서 확인.

### ⑧-5 KIS 모의투자의 스톱/예약 주문 지원 여부

**확인 대상:**
- 한국투자증권 [Open API 개발자센터](https://apiportal.koreainvestment.com/intro) → **국내주식 → 주문/계좌** 카테고리
- 예약주문 관련 TR (`TTTC0000U`·`TTTC0001U` 계열 등) — 문서 페이지 정독
- 스톱로스 주문 유형(`ORD_DVSN` 코드)의 지원 여부
- **모의투자 계좌**에서 이 TR/코드가 실행되는지 (실전 전용일 수 있음)

**성공 판정:**
- 문서에 스톱로스·예약주문 TR ID 존재
- 모의 계좌로 실제 주문 요청 → 응답 성공
- 시장가 이하로 하락 시 자동 청산되는지 실측 (테스트 종목 소량 매수 후 매도 예약)

**실패 판정 (예상되는 3케이스):**
1. 스톱로스 유형 자체가 없음 → 백스톱 불가, 단계 6도 존재 이유 없음 → **§9.1의 3단계 방어 발명 필요**(사용자 결정 사항)
2. 문서에는 있으나 모의 계좌에서 미동작 → `live` 승인 스펙과 함께 실측 (단계 7?)
3. 예약주문은 있으나 "특정 가격 이하 시 청산"이 아니라 "특정 시각에 주문" (조건부 주문 미지원) → 백스톱 무의미

**실행 방법:** 실호출 전에 문서·공식 예제 조사만으로 판정이 났다 — **호출할 API 자체가 없다.**

**S1 실측 결과 (2026-08-18):** ❌ **가격 조건 주문 미지원 — 예상 실패 케이스 3번.**

1. **스톱로스 주문 유형이 없다.** KIS 공식 예제 저장소(`koreainvestment/open-trading-api`)의
   국내주식 기능 폴더에 stop·loss 계열이 없다. 주문 API 는 `order_cash`(현금)·`order_credit`(신용)·
   `order_rvsecncl`(정정취소)·`order_resv`(예약) 넷뿐이고, `ORD_DVSN` 에도 지정가·시장가 계열만 있다.
2. **예약주문(`CTSC0008U`, `/uapi/domestic-stock/v1/trading/order-resv`)은 시각 기반이다.**
   공식 예제 주석: *"예약주문 가능시간 : 15시 40분 ~ 다음 영업일 7시 30분"* · *"예약종료일 입력 시
   기간예약주문으로 최초 예약주문수량 중 미체결 된 수량에 대해 예약종료일까지 매 영업일 주문이
   실행됩니다"*. **"특정 가격 이하 시 청산"이 아니라 "특정 시각에 주문 접수"** 다.
   `ORD_DVSN_CD` 의 "02 조건부지정가" 는 장중 미체결분이 종가 단일가로 넘어가는 국내 주문 유형이지
   발동 조건이 아니다.
3. **모의 지원 여부는 미확정으로 남긴다.** `CTSC0008U` 는 다른 주문 TR 과 달리 `VTTC*`/`TTTC*` 쌍이
   없어 실전 전용으로 의심되나, 접수 시간이 15:40 부터라 실호출 확인을 하지 않았다. **판정에 영향이
   없다** — 지원되더라도 가격 조건이 아니어서 백스톱이 되지 못한다.

**결론:** §9.1 의 3단계 방어(백스톱)는 **KIS 경로로는 불가능**하다. 2단계(능동 경보)가 이 시스템이
가질 수 있는 마지막 방어층이다. 발명이 필요하다면 그것은 KIS 밖의 이야기이고, 별도 사용자 결정 사항이다.

**우회안 (백로그로 이관):** 기간예약주문으로 손절가에 매도 지정가를 걸어두면 실질 백스톱이 된다
(주가가 위에 있으면 미체결, 손절가까지 내려오면 체결). **그러나 데몬이 살아 있으면 데몬도 손절·익절을
집행해 보유 수량을 넘겨 파는 이중 매도가 가능하다**(운영규칙 4 위반) — 미체결 주문이 있으면 판정을
스킵하는 현재 구조와도 충돌한다. 손대려면 기획자 스펙이 필요하다.

---

## ⑨ 크기 예산 · 세션 정합 조건 재확인

| 세션 | 규모 | 정합 조건 |
|---|---|---|
| S1 | XS | 문서·리서치만. 코드·스키마 무변경. 언제든 중단 가능. |
| S2 | **M** (Edge Function 추가로 S→M · §③-4) | v7 마이그레이션·감시 함수·크론·selftest·**Edge Function 배포**. 감시자·Edge Function 만 꺼도 정상(§⑦ 롤백: `cron.unschedule` + `drop function` + `supabase functions delete`). 매매 무영향. |
| S3 | 조건부 (S~M) | S1 결과가 "지원됨"인 경우에만. 아니면 단계 6으로 이관. |

**전체 규모:** M (S1+S2). S3는 조건부라 계산에서 뺀다. Edge Function 이 S2 를 S→M 으로 올렸지만 여전히 세션 하나 안에 들어가는 크기 (Deno 소스 ~50줄 · 배포 CLI 1회).

---

## ⑩ CLAUDE.md 최상단 "다음 작업" 갱신 제안

**S1 착수 시점:**

```
> **다음 작업:** **이행 단계 5 — S1(리서치)** — [`WORK-2026-08-17-stage-5-failure-defense.md`](WORK-2026-08-17-stage-5-failure-defense.md).
> §⑧ 실호출 확인 5항목(pg_cron·pg_net 무료 티어 · Vault · 카톡 REST · KIS 모의 스톱)을 사용자가 실행하고
> §③에 답 반영. 코드 변경 0 · 문서만. 크기 XS · trading-planner 담당(사용자 실측 대기).
> S1 종료 후 S2(v7 마이그레이션 + 능동 경보)로 진행. S3(백스톱)는 §⑧-5 결과 조건부.
> 이행 단계 (SystemDesign §12): 0 → 0.5 → 1 → 2 → 2.5 → 3 → 4 → **5(S1 착수 대기)** → (live 승인).
```

**S2 착수 시점:** "S1 완료(요약) · S2(감시자 구현) 착수 대기"로 갱신.

**단계 5 종결 시점:** CLAUDE.md "직전 종결" 항목 갱신, `WORK-2026-08-17-stage-5-failure-defense.md`를 `docs/archive/`로 이관, `SystemDesign.md` §11-4를 "해소" 로 갱신.

---

## ⑪ 미결 사항 (사용자 결정 대기)

**이 절은 §0으로 옮기기 전 격리 공간이다.** 사용자 답변이 오는 즉시 §③으로 이동시키고 §0에 잠근다.

**전건 해소 (2026-08-17):**
- U-3(범위 α) · U-5(KIS 실측 승인) → §0 불변식 7·8 잠금.
- U-6(pg_cron 미지원 대안) → S1 ⑧-1 실측으로 무료 티어 지원 확정 → 대안 불필요.
- U-1(N=5분) · U-2(2단계 경보 채택) · U-4(Vault 저장) · U-7(6h 만료 수용, 옵션 i) → §0 불변식 9·10·11·12 잠금.

**추가 결정 (S1 산출):** 감시자 데이터 경로가 pg_net 단독 → Edge Function 경유로 확정(§③-4).

**§⑪ 미결 없음.** ⑧-5(KIS 스톱 주문 리서치)는 S2 와 독립이라 병행 백로그로 이관 — S3 채택 여부 결정 시점에 필요.

---

**면책:** 본 스펙은 자동매매(모의) 시스템의 장애 방어층 설계이며 투자 자문이 아닙니다.
