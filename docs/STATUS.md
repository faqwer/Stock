# 현재 상태 · 최근 작업 이력

> `CLAUDE.md` 에서 분리했다(2026-08-24 · 감량 스펙 B안).
> **언제 여는가** — ① 무엇이 이미 돌아가는지 확인할 때 ② 트리 구조·역할을 알아야 할 때
> ③ **드라이런 테스트를 시작하기 전**(더미 데이터 정리 SQL이 여기 있다) ④ 직전 세션이
> 무엇을 했는지 알아야 할 때.

## 지금 무엇이 돌아가는가

데몬(`paper`) + Supabase 미러 + [배포된 웹 뷰어](https://stock-faqwer.vercel.app/) +
**NSIS 설치본**(리포 없이 혼자 돈다). 웹과 설치본 모두 **실기기 실측을 마쳤다 — 재검증 대상이 아니다.**

모드는 `paper`(KIS 모의)이고 `live` 는 미승인이다.

**이행 단계는 전부 닫혔다**(SystemDesign §12) — `0` → `0.5` → `1` Supabase 미러 → `2` 모바일 웹 조회
→ `2.5` 설치본 전환 → `3` 명령 큐·STOP → `4` 전략 테이블화 → `5` 장애 방어. 남은 것은 `live` 승인
스펙과 백로그다. **각 단계 끝에서 시스템이 정합적이었다** — 이 원칙은 앞으로의 작업에도 그대로 적용한다.

## 트리별 역할

- `engine/` — 데몬·리스크 판정·KIS 연동·카톡 + `mirror/`(Supabase 단방향 push). 장중 LLM 0토큰
- `gui/` — Electron 데스크톱 앱. 데몬 제어 + 장전 브리핑·**익일 라인 재배치** 실행 + 로컬 설정(`.env` 편집)
  + 스냅샷 뷰 + 모바일 온보딩 QR + 용어 가이드. **웹 화면의 상위집합이다**(2026-08-25 —
  웹에 있는 화면은 GUI 에도 있다. 새 화면을 웹에 만들면 **같은 세션에서 GUI 에도 만든다**). **`renderer/src/shared/` 가 뷰 컴포넌트를 소유한다**
  (`frontend/src` 를 alias 로 빌려 쓰지 마라 — 두 트리는 목적이 다르다). 런타임 의존성 0 · 번들 의존성은
  `qrcode-generator` 하나. **`npm run electron:build` 로 NSIS 설치본을 만든다**
  (`engine/`·`scripts/`·`supabase/` 가 `extraResources` 로 동봉된다)
- `shared/` — **두 프런트가 함께 읽는 데이터.** 지금은 `glossary.json`(용어 사전) 하나뿐이다. 리포 루트에
  두는 이유는 트리 결합 없이 공유하기 위해서다 — **코드를 넣지 마라**(넣는 순간 `gui/` 와 `frontend/` 의
  빌드 설정이 얽힌다)
- `scripts/` — 에이전트용 CLI + 장전 룰(`premarket.mjs`) + 회귀 테스트 8종([`COMMANDS.md`](COMMANDS.md))
- `supabase/` — 부트스트랩 1회분 + 마이그레이션 v1~v14(데몬이 자동 적용 · 정산의 캔들·Market Pulse push 도 적용한다)
  + `functions/notify-daemon-stale/`(감시자 경보를 카톡 form-encoded 로 옮기는 Edge Function —
  **배포는 사용자 CLI**, `--no-verify-jwt`)
- `frontend/` — Supabase 읽기 전용 웹 뷰어(Vite + React). 온보딩 · 메인(헤더·국면·일일리스크·보유/포착
  통합 보드·상세·**전략 성과**) · 로그. **URL 라우팅을 쓰지 않는다**(fragment 를 QR payload 와 매직링크
  토큰이 이미 쓴다) — 화면 전환은 상태로 가른다. 빌드는 Vercel 이 한다(푸시가 곧 배포다) — 타입 확인은
  `npx tsc --noEmit`

## 드라이런 파티션 — **비어 있다 (2026-08-26 정리 완료)**

**더미를 전부 지웠다.** `fills` 17 · `orders` 17 · `signals` 10 = **44건 삭제**(사용자 요청).
삭제 직후 `positions`·`watchlist`·`signals`·`fills`·`orders` **다섯 테이블 모두 드라이런 0건 ·
실거래 0건**이다. `positions`·`watchlist` 더미는 이 시점에 이미 없었다 — 종전 기재
("positions 3종목 · watchlist 3종목")가 낡아 있었다.

**드라이런 테스트 전 정리 단계는 지금 필요 없다.** 다시 화면 확인용 더미를 넣는 날 아래를 쓴다:

```sql
-- ★ fills·orders 에도 dry_run 조건을 넣는다. 종전 SQL 은 client_key 만 봐서 실거래
--   파티션을 구조적으로 배제하지 못했다(실측상 걸리는 행은 없었지만 조건을 좁히는 비용이 0이다).
delete from public.fills     where dry_run and client_key like 'DUMMY-%';
delete from public.orders    where dry_run and client_key like 'DUMMY-%';
delete from public.signals   where dry_run and source = 'DUMMY';
delete from public.watchlist where dry_run and source = 'DUMMY';
-- 보유·포착 더미는 **티커가 실보유와 겹칠 수 있다**(실제 체결가를 재활용해 만들기 때문).
-- 그래서 티커가 아니라 rationale 접두사로 지운다 — 티커로 지우면 진짜 보유까지 날아간다.
delete from public.positions where dry_run and rationale like '[화면 확인용 더미]%';
```

**신호 더미는 특히 위험하다** — 신호 레이더가 답하는 질문이 "사지 않은 후보가 어땠나" 인데,
가짜 채점이 섞이면 그 통계가 그대로 거짓이 된다.

## 최근 작업 이력

**직전 2건만 둔다.** 그 앞은 `git log` 와 [`archive/`](archive/) 가 소유한다.

### `Z-2` 브리핑 경로 로컬 SSOT 시딩 — **종결 · 리뷰 차단 0** (2026-09-04 · `80321e9`)

스펙 [`archive/WORK-2026-09-04-z2-premarket-seeding.md`](archive/WORK-2026-09-04-z2-premarket-seeding.md).
④ 최종 재리뷰 권고 W1 이 원천이다.

**결함:** `ensureLocalSeed` 의 런타임 호출자가 `engine/daemon.mjs` 하나인데 워크플로우 A 브리핑은
**08:30**, 데몬 자동 START 는 **08:50** 이라 순서가 뒤집혀 있었다. ④ 배포 후 데몬이 한 번도 안 뜬
상태의 첫 코어 트리거일 아침에 `core-monthly-factor` 가 없어 `apply-plan` §8.2 FK 가 **그날 계획을
통째로 exit 1** 시켰다(새틀라이트 편성까지).

**수정 (코드 +14줄):** `build-plan.mjs`·`core-monthly.mjs` 두 진입점의 **pid 락 획득 직후**에 시딩.
`core-monthly` 는 `maybeMonthlyCoreRefresh` **앞**이라 트리거일이 아닌 저녁의 no-op 경로에서도 돈다.

- ⚠️ **`apply-plan.mjs` 는 0줄이다 — 다시 넣으려 하지 마라.** `G-N8b`(strategies 로드 실패 =
  fail-closed)가 정반대 계약을 잠근다. `G-Z2` 가 "apply-plan 에 `ensureLocalSeed` 없음" 을 명시적으로 단언한다.
- 테스트 3건(`G-Z1`·`G-Z2`·`G-Z3`) → `test-gate` **347건**(기준선 344). `G-Z2` 는 spawn 대신 소스 순서
  단언이다 — 빈 임시 루트는 `due=true` 가 되어 **KIS 594회**를 실소비한다.
- 리뷰 권고 1건(부재 가드 비대칭) 반영 후 **락 호출을 변조해 가드가 실제로 잡는 것까지 확인**했다.
- **리포 `state/` 도 치유했다** — `node scripts/seed-strategies.mjs` 1회로 **12키**(코어 상수 1 +
  복수 shape 11) 백필. 기존 값·단수 키 보존 · 재실행 0건(멱등).
- **미해소로 남긴 것:** LLM 브리핑 경로(`trade-strategist` → `apply-plan`, `build-plan` 미경유)에는
  시딩이 없다. 오늘은 코어 후보 생성 주체가 `build-plan` 하나라 창이 닫혀 있고, **브리핑 재개 시
  재확인 대상**이다(`Z-6` 축).

### 스펙 ④ 다전략 구조 — **종결 · 재리뷰 차단 0 통과** (2026-09-04 · `b573a1c`)

스펙 [`archive/WORK-2026-08-30-strategy-engine-04-multi-strategy.md`](archive/WORK-2026-08-30-strategy-engine-04-multi-strategy.md).
**회차별 리뷰 원문은 스펙 §18~§26 · 개정 내역은 스펙 "개정 이력" 이 소유한다** — 여기서 되풀이하지 않는다.

**차단 추이:** 1~3회차 6·6·7 → 4회차 **14** → 5회차 3 → 6회차 6 → 7회차 4 → 8회차 2 → 9회차 3 →
10회차 4 → 11회차 2 → 12회차 2(문서 잔재만) → **최종 리뷰 2 → 재리뷰 0.** 4회차 급증의 원인은
**②·③ 이 구현 0줄이라 ④ 가 존재하지 않는 코드 위에 얹혀 있던 것**이었고, ②·③ 구현 후 실측이
가능해지며 정리됐다. **18회차까지 갔다 — 이 리포에서 가장 긴 개정 트랙이다.**

**최종 산출물:** 스키마 복수화(`<regime>_strategy_keys` 배열 + `_max_positions` + `_exposure_pct`) ·
`resolveActiveStrategies` · **`strategyEligible` + 전략별 정원 소진 배정** · `computeCapitalPlan` 인자 2개 ·
apply-plan 4곳 · 일일손실 원천 복수화 + **§7.4b tick 정지 게이트** · rollover 새틀라이트 전략 보존 ·
GUI 편집 화면 · 마이그레이션 `0017` · **`ensureLocalSeed` 누락 키 병합**(최종 리뷰 차단 2건 대응).
**`frontend/` 는 0줄**(백로그 **Z-1** · 표시 축 · 매매 무관).

**검증:** `test-gate` **344건 / 0 실패**(기준선 269 · +75) · `test-supabase-mirror` **421 / 0** ·
GUI 빌드 2종 · 테스트 총계 68(세는 명령 실측). 실 `state/` 무변경.

**최종 리뷰가 잡은 차단 2건 — 뿌리가 하나이고 ④ 이후 모든 스펙이 밟을 자리다.**
④ 가 로컬 SSOT 에 새 계약을 만들었는데 **기존 설치에 그것을 심는 경로가 0건**이었다. 실측 두 사실이
겹친다 — ⓐ `ensureLocalSeed` 가 `if (existsSync(...)) kept += 1` 로 **파일이 있으면 통째로 건너뛴다**
(불변식이 *"사용자 편집을 뭉개지 않는다"* 라 그 자체는 옳다) · ⓑ **미러는 push 전용**이라 `0017` 이
DB 에 심은 승계가 데몬으로 **돌아오지 않는다.** 결과 둘: ㉠ `state/strategies.json` 에
`core-monthly-factor` 가 없어 **③ 월간 코어가 `apply-plan` §8.2 FK 에서 전부 exit 1**(③ 트랙이 통째로
막힌다) ㉡ `state/settings.json` 에 배열이 없어 **GUI 전략 탭이 렌더 크래시 → START 경로 상실**
(렌더러에 ErrorBoundary 0건). 조치는 **§4B 백필 규약 신설** + `ensureLocalSeed` 를 "누락 키 병합" 으로
확장(사용자 편집값 보존 · 상수는 `engine/state.mjs` 단일 export 를 import 해 사본 0건).

**이 트랙이 남긴 절차 교훈 (CLAUDE.md 에 반영):**
- **로컬 SSOT 의 *키 집합* 을 바꾸는 스펙은 `ensureLocalSeed` 백필을 같은 배정표에 함께 요구한다.**
  마이그레이션만으로는 데몬에 도달하지 않는다(미러 단방향).
- **테스트가 결함을 되살리는 구현을 요구할 수 있다** — G-N23 성공조건이 본문과 정반대로 남아 있었다.
- **절을 고치면 그 절을 가리키는 곳을 함께 grep 한다**(파일명·함수명·라인번호 **세 축 별도**).
  8·9·10·12회차가 이 패턴으로 차단을 받아 스펙 "개정 규율" ②번이 됐다.
- **§16 "유지 확인" 을 빈칸으로 넘기지 않는다** — `Math.min` 질문이 미답으로 남아 `money:` 결함이
  6회차를 관통했다.
- **총계는 세어서 적는다** — 7·8·9·10회차가 증감만 더해 전부 틀렸다.
- **리뷰·백로그가 적어 둔 전제는 착수할 때 실측한다** — 15회차 P6 에서 개발자 전제가 거짓이었고
  결론만 맞았다(**결론을 채택하되 근거는 교체했다**).

**미완 1건 + 백로그 5건:** 리뷰 권고 7건이 **미판정**이다(전부 차단 아님 · `trading-planner` 세션
한도로 중단). 우선순위 1은 **Z-2** — 08:30 브리핑이 데몬 START(08:50)보다 **먼저**라, ④ 배포 후 데몬이
한 번도 안 뜬 상태의 첫 코어일 아침에 계획이 통째로 exit 1 이다(fail-closed · 데몬 1회 부팅으로 자가
치유). 나머지는 백로그 **Z-3**(백필 잔여 4건) · **Z-4**(테스트 강도 2건) · **Z-5**(ARCHITECTURE.md
스키마 블록) · **Z-6**(브리핑 재개 시 판정 2건 — `slots` 원천 · LLM embedded 값).

---
