# CLAUDE.md

> **다음 작업:** [`WORK-2026-08-11-mobile-web-viewer.md`](docs/WORK-2026-08-11-mobile-web-viewer.md) **단계 2 — 모바일 웹 조회 (스펙 확정, 구현 착수 가능).** **단계 0·0.5·1은 완료했다.** 2026-08-10 사용자 결정으로 **전체 구조를 재설계했고, 이쪽으로 갈아탄다.**
>
> **단계 2 스펙 확정 (2026-08-11):**
> - 하트비트 판정 **안 A** — 60초 단일 임계, 배지 + 배너 (§9)
> - 웹 위치: `web/` 신설 안 함. `frontend/`를 개편하되 **`src/`는 전면 재작성** — 이관 대상은 값 2건(면책 문구 · 3테마 CSS 변수 값)뿐
> - `frontend/api/quote.ts`(KIS 서버리스 프록시) 폐기 — 재설계 원칙("KIS 앱키 로컬 국한") 위배
> - `webPush.ts` 폐기를 이번 단계 **S9로 앞당김** (안 (b) 확정) — 소비자 없는 stale 스냅샷 자동 커밋 리스크 제거
> - 총 10세션(S1~S10). S1·S2·S9는 병렬 착수 가능, S3~S7은 순차. **순차(i) 진행 결정.**
>
> **S1 — 구현·리뷰·실측 완료 (2026-08-11). 다음은 S2다.**
> - **리뷰 3회전.** 차단 6건을 전부 닫았다: ① 0002 실패가 미러 전체를 끄던 구조(Realtime이 단계 1을 인질로 잡음) ② **Realtime DELETE 이벤트가 RLS를 안 타 anon으로 청산 시점이 새던 결함** ③ anon 키 칸 검증 fail-open ④⑤ selftest의 성공 위장 2건 ⑥ 회귀 테스트 간헐 실패(9회 중 2회).
> - **DELETE 유출 대응(재추론 금지):** `positions`·`watchlist`는 **publication에서 뺐다** — 이 둘은 데몬이 행을 실제로 지우는데 Realtime DELETE는 RLS를 우회한다. **웹은 이 둘을 60초 폴링으로만 읽는다(`postgres_changes` 금지, 스펙 §3.4).** 구독 3종은 `daemon_heartbeat`·`orders`·`fills`(upsert·append 전용이라 DELETE가 안 난다).
> - **`replica identity full`을 걸면 유출이 되살아난다** — DELETE 페이로드에 행 전체가 실린다. `supabase-selftest.mjs`가 매 실행 감지한다.
> - 마이그레이션 `0002`(publication 3종) · `0003`(positions·watchlist 회수 — 초판 0002를 적용한 프로젝트용) · `0004`(publication 실조회 RPC, service_role 전용). **`schema.mjs`는 `version >` 파일만 적용하므로 기존 프로젝트에 닿으려면 새 파일이 필요하다.**
> - **`VITE_APP_MIN_SCHEMA_VERSION`은 `3`이다(4 아님).** v4는 selftest 전용이라 웹이 안 쓴다 — 보안상 의미 있는 하한이 정확히 v3다.
> - **실계정 실측 완료 (2026-08-11) — 재검증 불필요, 스펙 §19.0에 기록.** v1→v4 적용 성공(`must be owner of publication` **미발생**) · `security invoker`로 카탈로그 읽힘(`definer` 전환 불필요) · **anon RPC 호출 401/42501** · `positions`·`watchlist` 미등록 · replica identity 전부 `default` · RLS 정상.
> - **남긴 권고(다음 정리 세션):** `hidden`/`secret` 통합 · `schema.mjs` 중복 import · `0002` 자기검증 블록 삭제 · 불변식 테스트 파서 일반화. 전부 간결성 항목이고 돈·데이터와 무관하다.
>
> **단계 1(Supabase 미러) — 구현·리뷰·병합 완료 (2026-08-10, `1ac3158`).** 스펙 [`WORK-2026-08-10-supabase-mirror.md`](docs/WORK-2026-08-10-supabase-mirror.md). `engine/mirror/`가 포지션·관심종목·주문·체결·일일리스크·국면·하트비트·경보로그를 자기 Supabase로 push한다. **의존성 0**(내장 `fetch` + PostgREST — SDK를 쓰지 않는다). 회귀 테스트 `scripts/test-supabase-mirror.mjs` 117건(오프라인, 계정 불필요 — 단계 2 S1에서 늘었다).
> - **미러는 매매를 인질로 잡지 않는다.** `mark*()`는 동기 매핑만 하고 즉시 반환하며, 실제 push는 별도 코얼레싱 드레인 루프가 한다. 모든 요청에 타임아웃. **어떤 실패도 tick으로 던지지 않는다.**
> - **`SUPABASE_*` 미설정이 기본 상태다.** 그러면 미러가 조용히 꺼지고 매매는 그대로 돈다.
> - **부트스트랩만 수동이다** — PostgREST에 DDL이 없어 `supabase/0000_bootstrap.sql`을 SQL Editor에 1회 붙여넣어야 한다. 이후 마이그레이션은 데몬이 자동 적용(§8.1).
> - **실계정 실측 완료 (2026-08-10).** 사용자 Supabase 프로젝트에서 부트스트랩 → 마이그레이션 자동 적용(v1) → 하트비트 왕복 → **RLS 실측(anon 키로 안 읽힘)** 까지 통과. 데몬 `--dry-run --once` 왕복도 확인 — 하트비트·포지션·일일리스크·국면·경보로그가 `dry_run=true` 파티션에 올라간다.
> - **실측이 잡은 결함 1건:** 기동 경보가 `daemon_logs`에 안 올라갔다. `initMirror`가 잔고 대조·손절선 점검 **뒤**에 오는데(클라우드 왕복이 손절 감시 준비를 지연시키면 안 된다), 원격 지원에 가장 필요한 경보가 전부 그 앞에서 난다. `markLog`가 초기화 전에도 버퍼링하도록 고쳤다.
> - **리뷰 통과 후 main에 fast-forward 병합.** 후속 권고 4건은 별도 커밋 대상 — `gui/main/webPush.ts:132` `SUPABASE_SERVICE_ROLE_KEY` 마스킹 대칭 · `engine/mirror/index.mjs:319` `daemon_logs` UNIQUE 부재로 재전송 중복 여지 · `engine/mirror/index.mjs:239` 드레인 실패 시 백오프 부재 · `engine/mirror/index.mjs:129` `stopMirror` 종료 시 drain 경합. 넷 다 매매·손절과 무관하고 실운영 영향 미미.
>
> **재설계 요지:** 1인용 self-hosted 도구를 여러 명이 각자 복제해 쓴다. 사용자마다 자기 PC 데몬 + 자기 Supabase + 자기 KIS 계좌를 갖고, **데이터는 완전히 격리된다.** 데몬이 상태를 Supabase로 **단방향 push**하고, Vercel의 웹 껍데기 한 벌을 모바일에서 열어 조회한다. **KIS 앱키는 로컬 `.env`를 벗어나지 않는다.** 회원·권한·키 위탁은 없다.
>
> **이행 단계 (SystemDesign §12):**
> ~~`0` 데이터 루트 통일(`STOCK_ROOT`)~~ **완료** → ~~`0.5` `.env` 편집 UI~~ **완료** → ~~`1` Supabase 미러~~ **완료** → **`2` 모바일 웹 조회 (스펙 확정, `WORK-2026-08-11`)** → `2.5` `.git` 검증 제거 + 설치본 전환(`webPush.ts` 관련은 단계 2 S9에서 이미 정리됨. `extraResources`에 `supabase/`도 넣는다) → `3` 명령 큐·STOP → `4` 전략 테이블화 → `5` 장애 방어.
> **각 단계 끝에서 시스템이 정합적이다. 순서를 지킨다** — 특히 2.5는 단계 2 이후여야 웹 데이터가 끊기지 않는다.
>
> **확정된 설계 결정(재추론 금지):** START는 로컬 GUI만·STOP은 웹도 허용(RLS로 DB 강제) · 데이터 루트는 설치 폴더 **밖**(NSIS가 `$INSTDIR`을 지운다) · `TRADING_MODE` 기본 `paper`이고 `KIS_BASE_URL`은 여기서 파생(§7.1.3) · 전략 전환 시 **진입 당시 전략 유지**(§5.2.1) · 수동 추가 종목도 **게이트 우회 없음**(§7.3).
>
> ---
>
> **[`WORK-2026-08-06-rule-based-premarket.md`](docs/WORK-2026-08-06-rule-based-premarket.md) — 장전 룰화:** 세션 1~3.5 **완료**(`test-gate` 109건). 산출된 엔진 룰은 **재설계에서도 그대로 쓴다** — SystemDesign §11-1(`strategies.params`)이 이 파라미터를 담을 그릇이다.
> - **세션 4**(`premarket.mjs` + GUI IPC + 08:30 트리거) — **구현·리뷰 완료 (2026-08-10).** 구현은 `5880053`으로 먼저 들어왔으나 리뷰를 건너뛴 상태였고, 뒤늦게 받은 리뷰의 **차단 4건을 모두 닫았다**(데몬 가드 양방향 · 전 종목 제외의 성공 위장 · KIS 앱키 마스킹 무동작). 상세는 스펙 "세션 4 진행 결과".
>   - **08:30 자동 트리거는 계속 꺼둔다**(`AUTO_TRIGGER_ENABLED = false`). **남은 실측 1건이 선결 조건이다** — 08:30~09:00 동시호가에서 `stck_prpr`이 0이면 전 종목이 제외되고, 전일 종가면 `priceIsSane`이 무조건 통과해 **어제 종가로 오늘 손절선이 잡힌다**(스펙 §8-6). 켤 때 `new_mkop_cls_code`로 동시호가 구간을 거부하는 편이 안전하다.
>   - **GUI 버튼이 붙었다(단계 0.5).** `DaemonControl`의 "장전 브리핑 실행" — 오늘 계획이 이미 있으면 덮어쓰기 확인을 받고, 데몬 가동 중에는 막는다. CLI 경로도 그대로 산다.
> - **세션 5**(GUI 버튼·상태 패널) — **SystemDesign §7.1 로컬 설정 UI 개편에 흡수됐고 단계 0.5로 완료.**
> - **세션 6**(문서 갱신) — 마지막에 SystemDesign 반영과 함께.
> - **§8-8 결정 (2026-08-10, 사용자): 안 A — 게이트를 그대로 둔다.** R:R 1.5는 SIDEWAYS·CORRECTION을 통과율 0%로 막고 UPTREND도 절반을 자르지만, 방향이 fail-closed라 손실 위험은 없다. **근거 없는 숫자를 새로 만들지 않고, 며칠 운용해 "UPTREND가 얼마나 자주 오는가"를 관측한 뒤 재판단한다.** 관측 데이터가 쌓이기 전에는 임계값을 건드리지 않는다.
>
> **인간 관문:** 계획 생성까지만 자동화한다. **데몬 기동은 사용자 버튼으로만** — 자동 기동은 만들지 않는다. 원격(웹)에서도 START는 불가하다.
>
> **보류 항목:** **후보 N(`rollover-lines` 익절가가 호가단위를 무시해 KIS가 주문을 거부한다 — 사전 존재, 돈이 걸린 결함)** · 후보 E-1/E-2(rollover 동시 쓰기·pid 모드 공유) · 후보 J/K/L(`entry.maxPrice` 미배선 · 공시 기반 배제 · 선발 백테스트) · 후보 M ≡ SystemDesign §11-6(LLM 선택적 증강 — **빼기 전용**) · H-2·후보 F(`live` 전환 스펙과 함께).
> **재판단 대상:** [`WORK-2026-08-05-h-candidates.md`](docs/WORK-2026-08-05-h-candidates.md)의 H-0·H-3·H-4와 후보 I는 **현행 `frontend/` 스냅샷 뷰어 기반**이다. 단계 2에서 웹이 Supabase를 읽게 되면 전제가 바뀐다 — SystemDesign §11-9와 함께 판단한다.
>
> **`live`(실거래) 전환은 아직 승인 없음.** 승인 시 별도 스펙 필요 — 그 안에 F·H-2·UNTRACKED 소액 실측을 묶는다. 지금 모드는 `paper` 유지.
>
> **직전 종결:** 단계 1 Supabase 미러 병합 (2026-08-10) — `f0fce28`·`63aab77`·`1ac3158`. 그 앞은 장전 룰화 세션 3.5 (2026-08-06), H-1(`/api/quote` 남용 방지) — `4cb5723`·`b1172bf`, D-3(Electron 이관) — `7a5c5f8`·`55ec5d7`·`7745fe9`·`3c64302`·`d294ceb`.

## 프로젝트

국내(KOSPI/KOSDAQ) 주식 **자동매매(모의) 시스템**. 시장 국면을 판정하고 종목을 선발해 KIS 모의투자 계좌로 실주문을 내며, 손절·익절선을 관리하고 매매마다 카카오톡으로 전략 근거를 알린다.

**상세 설계는 `docs/ARCHITECTURE.md`가 SSOT다.** 이 파일은 오케스트레이션 규칙만 담는다 — 매 세션 로드되므로 얇게 유지한다. 스펙이 필요하면 ARCHITECTURE.md의 해당 §절만 읽는다(전체를 읽지 않는다).

---

## 제0원칙 — 비용은 사용자 승인 사항 (최우선)

**현재 서비스에 비용이 들어가는 변경을 임의로 하지 않는다.** 꼭 필요하다고 판단되면 **먼저 사용자에게 알리고 승인을 받는다.** 다른 모든 원칙보다 우선한다.

승인 없이 하지 않는 것:

- **유료 인프라 추가** — Vercel Blob·KV·Edge Config, Redis, DB, 외부 큐·모니터링 등. 무료 티어라도 초과 과금이 가능하면 승인 대상이다.
- **유료 플랜 전환** — Vercel Hobby → Pro, API 요금제 상향 등.
- **과금·한도에 걸리는 호출량 증가** — 폴링 주기 단축, 배치 확대, 크론 신설. KIS 호출 한도(§9.3)와 LLM 예산(제1원칙)도 여기 포함된다.
- **유료 의존성 도입** — 상용 라이선스 패키지·SaaS 연동.

설계 단계에서 비용이 드는 선택지가 유일한 답으로 보이면, **구현하지 말고 비용·대안을 정리해 사용자에게 묻는다.** 무료로 가능한 방식이 있으면 그쪽을 기본으로 제안한다.

---

## 제1원칙 — 토큰 예산

**LLM은 판단에만 쓴다. 반복·계산·감시는 Node 코드가 한다.**

- 장중(09:00~15:30) 감시 루프는 **LLM 0토큰**. 하루 약 2,000틱을 결정론적 엔진이 처리한다.
- 정상 운영일 LLM 호출 상한 **8회** (장전 4~7 + 장후 1~2). 상세: §2.2
- 새 기능을 만들 때 먼저 자문한다: **"이걸 결정론적 룰로 표현할 수 있나?"** 대부분 가능하다.
- 장중 LLM 호출은 원칙적으로 금지. 예외는 에스컬레이션(§2.3)뿐이며, **엔진이 스스로 에이전트를 부르지 않는다** — 사용자에게 카톡으로 알리고 사용자가 판단해 호출한다.

### 개발 세션 예산 (워크플로우 D)

위 예산은 장전·장중만 통제한다. **실제 토큰의 대부분은 개발 세션이 쓴다** — 실측 1건이 406턴·캐시읽기 8,071만 토큰(그 세션 비용의 69%)이었다. 컨텍스트가 커진 상태로 턴을 이어가면 비용은 초선형으로 늘어난다.

- **작업 단위 = 세션 단위.** 스펙 하나를 구현·리뷰·커밋했으면 세션을 끝낸다.
- **파일을 확인 목적으로 다시 읽지 않는다.** Edit·Write는 실패 시 에러를 낸다.
- **같은 파일을 5회 넘게 Edit하고 있으면 멈춘다.** 접근이 틀렸다는 신호다 — 설계를 다시 보고 Write 한 번으로 끝낸다.
- **넓은 탐색은 `Explore` 서브에이전트에 맡기고 결론만 받는다.**

---

## 에이전트 (9개)

### 조직 5역할

| 에이전트 | 역할 | 모델 | 담당 |
|----------|------|------|------|
| `trading-planner` | 기획자 | Opus | 요구사항→스펙, 전략 규칙 정의, 작업 분해·배정, 토큰 예산 관리 |
| `trading-engineer` | 개발자 | Opus | `engine/`·`scripts/` Node 구현, KIS 연동, 리스크 로직, 카톡 |
| `code-reviewer` | 리뷰어 | Opus | 정확성·리스크 결함 차단 + 과잉 설계 지적. **수정하지 않고 보고만** |
| `dashboard-designer` | 디자이너 | Sonnet | `frontend/` React·CSS, 포지션·손절선 시각화, 3테마 |
| `git-release-manager` | git 담당자 | Haiku | 커밋·푸시·Vercel 배포, 시크릿 유출 차단 |

**개발 방식: ponytail(게으른 시니어).** 개발자는 코드를 쓰기 전에 결정 사다리를 오른다 — 필요한가 → 이미 있나 → 표준 라이브러리인가 → 플랫폼 기능인가 → 기존 의존성인가 → 한 줄인가 → 그래도 필요하면 최소 코드. 요청되지 않은 추상화·보일러플레이트를 만들지 않고, 동작하는 가장 짧은 diff를 택한다.

**단, 안전장치는 간결성의 대상이 아니다.** 멱등성 가드·rate limiter·원자적 쓰기·입력 검증·보안은 짧아서 가치 있는 게 아니라 있어서 가치 있다. 리뷰어도 이들을 `yagni:`/`shrink:`로 지적하지 않는다.

### 도메인 4역할 (장전 판단 — LLM 예산 대상)

| 에이전트 | 역할 | 모델 | 호출 빈도 |
|----------|------|------|-----------|
| `market-regime-analyst` | 시장 국면 판정 | Sonnet | 하루 1회 (장전) |
| `stock-screener` | 종목 선발 | Sonnet | 하루 1회 (장전) |
| `fundamental-analyst` | 재무 등급 판정 | Sonnet | **캐시 미스 종목만** (0~3회) |
| `trade-strategist` | 진입가·손절·익절·수량 확정 | Opus | 하루 1회 + 장후 조건부 |

**알림·정산·라인 재배치는 에이전트가 아니다.** 전부 스크립트가 하는 일이며 토큰이 들지 않는다.

---

## 워크플로우

### A. 장전 브리핑 (08:30, 순차 — 앞 단계 출력이 뒤 단계 입력)

1. `market-regime-analyst` → `state/regime.json` (국면 + 리스크 파라미터)
2. `stock-screener` → 후보 5~8종목. **`DOWNTREND`면 빈 리스트로 끝내고 3~4단계를 건너뛴다**
3. `fundamental-analyst` → 캐시 미스 종목만 등급 판정. D등급 제외
4. `trade-strategist` → `state/plan-YYYY-MM-DD.json` (실시간 시세 기준 가격 확정)
5. `node --env-file=.env scripts/apply-plan.mjs <계획파일>` — 스키마·정합성 검증

병렬 실행하지 않는다. 국면이 종목 선발을, 재무가 계획을 제약하므로 순서가 의미를 갖는다.

### B. 장중 집행 (08:50~15:40, LLM 0토큰)

```bash
node --env-file=.env engine/daemon.mjs
```

데몬이 보유 10초·관심 60초 주기로 폴링하며 손절·익절을 판정하고 KIS 모의주문을 내고 카톡을 보낸다. **Claude는 개입하지 않는다.**

### C. 장후 정산 (15:40)

1. `node --env-file=.env scripts/settle-day.mjs` — 정산 + 프론트 스냅샷
2. `node --env-file=.env scripts/rollover-lines.mjs` — 익일 손절·익절선 룰 재배치 (§6.4)
3. **국면 변경 또는 룰 처리 불가 포지션이 있을 때만** `trade-strategist` 호출
4. 사용자가 요청하면 `git-release-manager`로 스냅샷 커밋·배포

**드라이런으로 엔진을 돌린 날은 1~3 전부를 드라이런 대상으로 한다.** 1·2는 `--dry-run`을 붙이고, 3의 에이전트에게는 `state/positions.dryrun.json`을 고치라고 명시한다. 빠뜨리면 테스트가 실보유 종목의 손절선을 바꾼다(§4.3).

### D. 개발·변경 요청

1. `trading-planner` — 스펙 확정 (사다리 1번 YAGNI 판단은 기획자 권한)
2. `trading-engineer`(엔진) 또는 `dashboard-designer`(UI) — 구현 + 드라이런 검증
3. `code-reviewer` — 리뷰. **차단 항목이 있으면 2번으로 돌아간다**
4. 사용자 요청 시 `git-release-manager` — 커밋·배포

**스펙 없이 구현에 들어가지 않는다.** 리스크 로직 변경은 특히 기획자를 먼저 거친다.

**리뷰 없이 커밋하지 않는다.** `engine/`의 주문·리스크 코드는 예외 없이 3번을 거친다. 리뷰어의 차단 항목(`idem:` `ratelimit:` `atomic:` `money:` `order:` `stoploss:` `guess:` `secret:` `race:` `live:` `bug:`)은 권고가 아니라 커밋 게이트다.

### 단일 영역 요청

사용자가 특정 작업만 명시하면 파이프라인 없이 해당 에이전트만 단독 실행한다.
예: "삼성전자 재무만 봐줘" → `fundamental-analyst` 단독 / "대시보드 정리해줘" → `dashboard-designer` 단독

---

## 운영 규칙

1. **가격 추측 금지.** 모든 가격은 `scripts/get-price.mjs` 또는 KIS API에서 온 값만 쓴다. 조회 실패 시 추측으로 메우지 말고 해당 종목을 제외하거나 사용자에게 알린다. (과거 LLM 추측가가 실제와 10~25% 어긋난 사례 있음 — 손절선이 현재가 위에 놓이면 진입 즉시 청산된다.)
2. **손절 우선.** 손절 판정이 항상 익절보다 먼저 검사된다(§6.1). 손절선은 **상향만 허용, 하향 금지**(§6.4).
3. **`DOWNTREND`에서 신규 진입 금지.** 어떤 에이전트도 이 규칙을 우회하지 않는다.
4. **현금 현물만 거래한다.** **미수·신용융자·선물·옵션·ELW·CFD·공매도(대주)·레버리지/인버스 상품은 전면 금지**다. 매수 금액은 **주문가능현금(`ord_psbl_cash`)을 절대 넘지 않고**, 매도 수량은 보유 수량을 넘지 않는다. 상세와 4층 방어는 [`docs/SystemDesign.md`](docs/SystemDesign.md) §4.4. **이 제한을 완화하는 변경은 사용자 승인 사항이다.**
5. **`TRADING_MODE=live`는 기본 비활성.** 실전 전환은 사용자의 명시적 지시가 있을 때만. **전환 전 [`docs/WORK-NEXT-backlog.md`](docs/WORK-NEXT-backlog.md)의 "실운영 전 선결 과제"가 비어 있어야 한다** — 남아 있으면 사용자에게 그 목록을 먼저 알린다.
6. **배포는 사용자 요청 시에만.** 분석·구현이 끝났다고 자동 커밋·배포하지 않는다.
7. **로컬 `npm run build` 금지.** Vercel이 빌드한다. 타입 확인은 `npx tsc --noEmit`.
8. **시크릿 보호.** `.env`·`state/`·`cache/`는 커밋하지 않는다. 앱키를 프론트 번들에 넣지 않는다.
9. **투자 자문 아님.** 모든 산출물에 면책 문구를 포함한다. 모의투자 성과는 실거래를 보장하지 않는다.
10. **한국어.** 모든 산출물·주석·커뮤니케이션은 한국어로 작성한다.

---

## 자주 쓰는 명령

```bash
# 시세 단건
node --env-file=.env scripts/get-price.mjs 005930 KOSPI

# 장전 지표 / 스크리닝
node --env-file=.env scripts/market-indicators.mjs
node --env-file=.env scripts/screen-candidates.mjs --regime UPTREND

# 엔진 (드라이런 — 주문 전송 없음. positions·daily-risk는 *.dryrun.json으로 갈린다.
#        trades.jsonl은 공유하되 레코드의 dryRun 표식으로 구분한다)
node --env-file=.env engine/daemon.mjs --dry-run

# 드라이런 장후 처리 (--dry-run 없으면 실거래 상태를 건드린다)
node --env-file=.env scripts/settle-day.mjs --dry-run
node --env-file=.env scripts/rollover-lines.mjs --dry-run
node --env-file=.env scripts/rollover-lines.mjs --dry-run --preview  # 계산만, 저장 안 함

# 연동 점검
node --env-file=.env scripts/kakao-test.mjs
node --env-file=.env scripts/supabase-selftest.mjs   # 미러 실연결 (부트스트랩·마이그레이션·Realtime·RLS)

# 회귀 테스트 (전부 오프라인 — 계정·네트워크 불필요)
node scripts/test-gate.mjs                # 113건
node scripts/test-supabase-mirror.mjs     # 117건 (약 17초 — selftest 자식 프로세스 3회 포함)
node scripts/test-env-config.mjs          # 59건. 선행: npm --prefix gui run build:main
```

---

## 현재 상태

`docs/ARCHITECTURE.md`는 완성. `engine/`과 신규 `scripts/`는 **아직 미구현** — `trading-engineer`가 구현할 대상이다. 기존 자산: `scripts/get-price.mjs`(KIS 인증·토큰 파일 캐시의 검증된 참조 구현), `frontend/`(리포트 뷰어 — 대시보드로 전환 필요).
