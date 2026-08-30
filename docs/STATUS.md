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

### 스펙 ③ 월간 트랙 — 초안·리뷰 2회·개정 3회 (2026-08-30 · **코드 변경 없음**)

스펙 [`WORK-2026-08-30-strategy-engine-03-monthly-track.md`](WORK-2026-08-30-strategy-engine-03-monthly-track.md) · **상태 `대기(리뷰 3회차)`**. 전략 엔진 트랙 5단계 스펙 중 **③(월간 트랙)** — 팩터 스코어링 · 고정 유니버스 · 월경계 트리거 · `holdingDays>5` 코어 예외 · 아카이빙.

**한 세션에 5 라운드가 돌았다.** 초안 (`trading-planner`) → 1회차 리뷰 **차단 5 · 권고 3** (지어낸 캔들 경로 `cache/candles/`, `MARKET_OPEN` "신설 필요" 오기 (이미 `risk.mjs::evaluateEntry` L341~356 에 구현), U-3 표기 모순, 근거 없는 "최대 40분", 마스터 파일 실패의 warnings 양방향 정합 위반). 2회차 개정은 **오케스트레이터 직접**(trading-planner rate limit) — CLAUDE.md 경고가 **정확히 4건의 실수로 실현**됐다 (§10.1·§7.2 절차 번호 오기 · §14 U-3 잔존 · `capitalPlan.forcedRebalance` §4.1 스키마 예시 부재 · build-plan pid lock 획득/해제 API 자체 부재로 P-2 실질 미잠금). 2회차 리뷰 판정 **차단 7 · 권고 3 · 승인 불가.** 리뷰어 결론: *"3회차 개정을 오케스트레이터가 직접 수행하지 마라 — `trading-planner` 에게 넘긴다."*

**3회차 개정은 `trading-planner` 담당** — 890 → 1053줄 (220 삽입). 판단 4자리 근거와 함께 잠금: **C1 pid lock 안 A** (`daemonPid.mjs` 유일 소유자 신설 · 30분 상한 · 재배치 비대칭 안전성) · **C5** `capitalPlan.forcedRebalance` 는 ③ 안에서 정의 (② §7-A L629~666 unknown 필드 거부 조항 없음 실측 근거) · **C6 block 격상 apply-plan 안 (b)** (계획 통과 + 카톡 알림 · 거부하면 새틀라이트까지 잃는 안전 축 초과 반응 방지) · **B-1 조합 시나리오** (마스터 실패 + 코어 lastPrice stale 동시 시 ② §11-B-1-fc 축 우선 · 두 warnings 공존). test-gate 6 케이스 신설 (G-M10b·G-M19~G-M23) · `engine/daemonPid.mjs` 배정 신설.

**다음 세션 진입점은 리뷰 3회차.** `code-reviewer` 로 시작. 통과 시 **스펙 ④ 다전략 구조** 착수. ③ 이 잠글 인터페이스 6조항은 archive 로 이관된 스펙 ② (§11-D-1·§11-D-2·§11-D-3·§11-D-4·§11-D-0·§12).


### 스펙 ② 자금 구조 — 승인 완료 · 아카이브 (2026-08-30 · **코드 변경 없음**)

스펙 [`archive/WORK-2026-08-26-strategy-engine-02-capital-structure.md`](archive/WORK-2026-08-26-strategy-engine-02-capital-structure.md). **3회차 리뷰 승인 + 3.5차 문서 정합 개정 완료.**

②는 2026-08-26 에 세 라운드가 돌았다 — 1회차(차단 10·권고 3) → 2회차(차단 6·권고 2 · 오케스트레이터 §11-B 직접 편집의 3중 실수). 2026-08-30 세션에서 `trading-planner` 가 3회차 개정을 완료 · `code-reviewer` 가 **승인** 판정. 3회차 판정의 8건 (R2-1 필드명 `currentPrice`→`lastPrice` · R2-2 종목별 stale 두 조건 AND · R2-3 진짜 fail-closed 재설계 · R2-4 `warnings[]` 스키마 · R2-5 §11-D 월경계 트리거 잠금 · R2-6 강제 리밸런싱 안 미정 · R2-P1 pid lock · R2-P2 `getPrice` 직접 호출) 전부 잡힘. 3회차 리뷰에서 새로 발견한 문서 정합 권고 5건은 3.5차 개정으로 반영 (표기 통일 · 17시간+ 갭 시나리오 · 5초 하드 표기 완화 · 배정표 게이트 범위·리뷰어 필수 확인 목록).

**③ 이 소비하는 인터페이스 계약 6조항** (스펙 ③ 이 실제로 잠글 대상):
- §11-D-1 월경계 트리거 게이트 · §11-D-2 강제 리밸런싱 경로 · §11-D-3 `pricePerTicker` 규약 · §11-D-4 `warnings[]` code 확장 · §11-D-0 `holdingDays>5` 코어 예외 · §12 `lastPriceAt` 이관.




## 면책

본 문서는 시스템 상태 기록이며 투자 자문이 아니다. 모의투자 성과는 실거래를 보장하지 않는다.
