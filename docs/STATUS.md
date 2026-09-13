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
- `scripts/` — 에이전트용 CLI + 장전 룰(`premarket.mjs`) + 회귀 테스트 **14종**([`COMMANDS.md`](COMMANDS.md)) + 분석 스크립트(`analysis/` · ⛔ `test-gate` 미등록)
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

### 후보 `AC` — 종목당 포지션 상한 20% **종결 (`682edd3` · ⚠️ 리스크 로직 · 게이트 432 → 437)** (2026-09-13)

스펙은 [`archive/WORK-2026-09-13-ac-position-size-cap.md`](archive/WORK-2026-09-13-ac-position-size-cap.md) ·
리뷰 **1회 · 차단 1 → 0**(권고 4건 반영) · 마이그레이션 **0건** · **기존 동작 변화 0**
(실사용 값이 전부 8~15 로 상한 아래 · 코어 `core-monthly-factor` 0% 도 통과).

**무엇이 문제였나.** `position_size_pct` 에 상한이 없어 `100` 인 전략 하나면 첫 후보가 기준자산
전액을 먹고 나머지 후보가 전부 skip 됐다. 그리고 그것이 **포트폴리오 상한(`regimeSatelliteCapKRW`)과
`max_positions` 를 둘 다 만족하면서 통과했다** — `max_positions = 1` + 비중 100% 가 그 조합이다.
**간접 조임은 분산의 하한을 보장하지 않는다.** 오늘 자금 손실은 0인 **예방적 조치**다.

**2층으로 막았다 — 서로 다른 입력원이라 중복이 아니다.** `gui/main/strategyFile.ts::validateStrategy`
가 저장을 거부하고(사용자 타이핑), `scripts/apply-plan.mjs::validateCapitalBucket` 이
`budgetKRW > 기준자산 × 20%` 면 계획 **전체를 exit 1** 로 거부한다(파일 손편집 · LLM 경로 —
2026-08-26 `maxPrice` 사례가 정확히 *"룰 경로만 보고 LLM 경로를 놓친"* 지점이다).
**20 인 이유:** 출하값(⑤ 8~12 · 국면 8~15 · 코어 0)보다 엄격히 크고, `max_positions` 최댓값
5 × 20% = 정확히 100% 라 두 축이 모순되지 않으며, 전액 노출 시 최소 5종목 분산이 보장된다.

⛔ **되돌리지 말 것** — ① **어느 층에서도 clamp 금지**(읽기 경로 0줄이 정답이다 · ④ 가 두 번 뒤집은 축)
② **DB CHECK 를 만들지 마라**(`ADD CONSTRAINT` 가 기존 행을 검사하는데 `strategies` 는 데몬이 밀어
넣은 미러 사본이라, 손편집 값이 밀린 설치는 **스키마 버전이 영구히 멈춘다** · 0018 유지)
③ **`KRW_TOL` 금지**(합계가 아니라 단일 값을 같은 산식의 상한과 잰다)
④ **상한 검사를 `caps.every(Number.isFinite)` 가드 앞으로 옮기지 마라**(NaN 이면 조용히 통과한다).

**⚠️ 기존 게이트 3건의 픽스처를 함께 갈았다 — 그중 `G-11` 이 리뷰 차단이었다.** 새 상한이 옛
픽스처를 불법으로 만들어, 큰 예산 1~3건으로 *합계* 축을 재던 게이트들이 **종목당 상한으로 먼저
거부**되게 됐다. `G-11` 은 단언이 `/상한|넘음/` 이라 새 메시지에 그대로 매치돼 **합계 검사 3종을
전부 지워도 초록**이었다. 셋 다 후보를 쪼개고 `doesNotMatch(/종목당 상한/)` 를 붙여 축을 되찾았다.
**본문을 고치면 그 조항을 검증하는 테스트를 함께 보라는 규약이 정확히 이 자리다.**

**`G-AC2` 는 리포 전역 성질을 잰다** — `git grep --untracked` 로 선언이 **정확히 2벌**임을 단언하고
(미추적 신규 파일까지 본다 · `.gitignore` 대상은 자동 제외 — 후보 `AD` 가 지불한 축), 표시 문구와
**`trade-strategist.md` 프롬프트(4번째 사본)**까지 함께 잠근다. 역주입 **7건** 전부 빨강 확인.


### 후보 `AD` — `G-D5 ⓒ` 스캔 범위 **종결 (`f34ee31` · 매매 판정 0줄 · 신규 게이트 0건)** (2026-09-13)

스펙은 [`archive/WORK-2026-09-13-ad-gate-ignore-scope.md`](archive/WORK-2026-09-13-ad-gate-ignore-scope.md) ·
리뷰 **1회 · 차단 0건**(권고 2건 `shrink:` 반영) · `test-gate` **432건 유지**.
고친 것은 `scripts/test-gate.mjs` 의 `G-D5 ⓒ` 본문 하나뿐이고 `engine/`·`gui/`·`frontend/` 는 **0줄**이다.

**무엇이 문제였나.** `G-D5 ⓒ`(평활계수 리터럴 `2 / (n + 1)` 은 리포 전체에서 1건)가 gitignore 된
Electron 패키징 산출물 `gui/release/win-unpacked/resources/engine/indicators.mjs` 를
`engine/indicators.mjs` 의 사본으로 세어 **GUI 를 한 번이라도 패키징한 사람에게만 빨개졌다.**
위험은 빨강 자체가 아니라 **학습**이다 — *"이 빨강은 원래 빨강"* 이 굳으면 옆의 진짜 빨강이
함께 무뎌진다(`G-D62` 유형).

**⚠️ 백로그가 예고한 고침(`skipDirs` 에 `release` 추가)을 쓰지 않았다.** 착수 실측에서
리터럴 5개가 스캔 루트의 gitignore 대상 **6건 중 5건을 우연히 맞힌 것**으로 드러났고, 같은
파일의 `G-D46` 이 이미 *"무시 규칙의 원천은 git"* 규약을 세워 뒀다(`git ls-files`).
→ **무시 판정을 `git check-ignore` 로 옮겼다.** ⛔ `skipDirs` 에 산출물 디렉터리를 더하지
마라 — 원천이 둘로 갈라져 다음 산출물 디렉터리가 생기는 날 같은 결함이 되돌아온다.

⛔ **`git ls-files` 로 갈아타지도 마라.** 파일시스템 순회를 유지한 이유가 **미추적 사본 탐지**다
(검증 V3 · 사본은 바로 그 상태로 태어난다). ⛔ **`--no-index` 금지**(추적 원본까지 무시로 판정될 수 있다).

**리뷰가 남긴 사각지대 2건 — 조치 불요.** ① `engine/__daemon-test-shim.mjs` 는 `.gitignore` 라
이제 이 게이트가 못 본다 — **기계가 만든 축자 사본**이라 안 세는 것이 옳고 오늘 영향 0이다.
② 로컬 `.git/info/exclude`·`core.excludesFile` 도 적중을 억제할 수 있다 — **`G-D46` 이 이미
같은 대가를 지불한다**(원천 일원화의 반대급부 · 별도 방어를 만들지 마라).
