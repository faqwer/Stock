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

### 스펙 ④ 다전략 구조 — **13회차 개정 완료 · 리뷰 없이 구현 착수 허가 · §14 선행 3건 구현 완료** (2026-09-03)

스펙 [`WORK-2026-08-30-strategy-engine-04-multi-strategy.md`](WORK-2026-08-30-strategy-engine-04-multi-strategy.md). **회차별 리뷰 원문은 스펙 §18~§26 · 개정 내역은 스펙 "개정 이력" 이 소유한다** — 여기서 되풀이하지 않는다.

**차단 추이:** 1~3회차 6·6·7 → 4회차 **14** → 5회차 3 → 6회차 6 → 7회차 4 → 8회차 2 → 9회차 3 → 10회차 4 → 11회차 2 → 12회차 **2(문서 잔재만)** → 13회차 정정 완료. 4회차 급증의 원인은 **②·③ 이 구현 0줄이라 ④ 가 존재하지 않는 코드 위에 얹혀 있던 것**이었고, ②·③ 구현 후 실측이 가능해지며 정리됐다.

**지금 상태 (13회차 후):**
- **리뷰 없이 구현 착수 허가** — 12회차 리뷰 판정 *"정정 후 리뷰 없이 구현 착수 허가"*. 13회차가 C1(마이그레이션 파일명 `0016`→`0017` 잔재 6곳)·C2(옛 라인번호 `:1463`→`:1445` 계열 6곳 + 병행 트랙 여파 `:405`→`state.mjs:132`·`:1423`→`:1405`) 를 실측 대체값으로 정정. **매매 로직 신설 없음** — mechanical 대체만.
- **§14 선행 3건 구현 완료** (2026-09-02 · 병행 트랙 · 미커밋):
  - `strategyToParams` 를 `engine/daemon.mjs:395` → `engine/state.mjs:122` 로 이관 + `export` · `daemon.mjs:76` import · 소비자 `:404` 그대로. 사본 0건.
  - `supabase/migrations/0017_multi_strategy_settings.sql` 신설(스펙 §3.3 · `exposure_pct` int · coalesce array_length CHECK · FK 트리거 · `core-monthly-factor` 시딩 · `schema_version` 미상향). **파일명 정정: `0016_monthly_track.sql` 이 ③ 점유라 `0017` 로 밀림** (§3.2 재실측 조항 근거).
  - `scripts/seed-strategies.mjs::STRATEGIES` 에 `core-monthly-factor` 시딩 (마이그레이션 7절 값과 정확 일치).
- **남은 구현:** `loadSettings` 확장(§4.2) · `resolveActiveStrategies`(§5) · `currentRegimeParams` 개정 + `daemon.mjs:1445` 일일손실 원천 복수화 + §7.4b tick 정지 게이트(§6.1·§6.4·§7.4b) · `strategyEligible` + `assignByPriority` 정원 소진(§7.2) · `computeCapitalPlan` 인자 2개·산식 1줄(§6.2·§6.3) · apply-plan §8.1·§8.2 FK·§8.3 unsetFallback·§8.4 intIn · `rollover-lines.mjs` 새틀라이트 전략 보존(§11) · `notifyKakaoBlock` wrapper · GUI `StrategiesView` 확장(dashboard-designer 축).

**④ 의 최종 산출물:** 스키마 복수화(`<regime>_strategy_keys` 배열 + `_max_positions` + `_exposure_pct`) · `resolveActiveStrategies` · **`strategyEligible` + 전략별 정원 소진 배정** · `computeCapitalPlan` 인자 2개 · apply-plan 4곳 · `daemon.mjs:1445` 일일손실 복수화 + **§7.4b 정지 게이트** · rollover 새틀라이트 전략 보존 · GUI 편집 화면. **`frontend/` 는 0줄**(미러가 배열을 push 하지 않아 웹은 배열을 못 본다 — 백로그 **Z-1** · 표시 축 · 매매 무관).

**13회차를 지나며 확정된 것 (재추론 금지):**
- **배정 축은 전략별 정원 소진이다** (2026-09-02 사용자 결정). 술어 `strategyEligible` 은 후보를 보지 않고 **전략 적격성만** 판정하며, 후보를 전략에 나누는 것은 `left` Map 의 정원이다. 후보 의존 조건은 ⑤·백로그 W-2 소유. **실효 조건은 부등식 하나** — `Σ(list[0..n-2].max_positions) < <regime>_max_positions`.
- **전략별 정지(`allow_new_entry`)는 두 축이 다 있어야 성립한다** — §7.2 배정(장전) + §7.4b tick(편성 후에 껐을 때). 국면 단위 OR 집계로는 어느 쪽도 안 잡힌다.
- **`strictestOf` 는 `Math.max` 다** (음수 필드 전용). 스펙이 2~7회차에 `Math.min` 으로 적어 왔고, 실측 `risk.mjs:247` 이 이미 답을 갖고 있었다.
- **손상된 설정값은 두 층으로 방어된다** (12회차 안 A 채택). **수치 손상**(`"150"`·`150.5`) 은 `apply-plan intIn(0,100)` 이 exit 1. **비수치 손상**(`"abc"`·`null`·`{}`) 은 `computeCapitalPlan:499` 접기가 0 으로 접어 `risk.mjs:320` 상한 0 = 진입 없음(안전 방향). **부재**는 기본값 승계. 세 지점(`loadSettings`·`build-plan:655`·`apply-plan intIn`) 중 하나라도 수치 손상을 "고치면" 세탁 chain 이 뚫린다.

**이 트랙이 남긴 절차 교훈 (CLAUDE.md 함정 섹션에 반영):**
- **테스트가 결함을 되살리는 구현을 요구할 수 있다** — G-N23 성공조건이 본문과 정반대로 남아 있었다.
- **절을 고치면 그 절을 가리키는 곳을 함께 grep 한다** — 8·9·10·**12**회차가 이 패턴으로 차단을 받아 스펙 "개정 규율" 에 ②번으로 못박았다(매번 볼 네 곳: §14 배정표 · §15.1 테스트 표 · §12 불변식 · §16 유지 확인). **13회차 확장:** 파일명·함수명·라인번호 세 축을 별도 grep(문단명 목록만으로는 부족).
- **§16 "유지 확인" 을 빈칸으로 넘기지 않는다** — `Math.min` 질문이 2회차부터 미답으로 남아 `money:` 결함이 6회차를 관통했다.
- **총계는 세어서 적는다** — 테스트 개수를 7·8·9·10회차가 증감만 더해 전부 틀렸다(44·43·50/52 → 실측 57 · 12회차 재산정).
- **병행 트랙과 리뷰 타이밍이 겹치면 스펙이 실측보다 뒤에 남는다** — 11회차 리뷰 진행 중 §14 선행 3건이 완료돼 12회차가 C1(문서 실측 어긋남) 을 안았다. 병행 트랙 착수 결정 시 스펙 갱신 회차를 예비해 둔다.
---

### 스펙 ③ 월간 트랙 — **종결 · 리뷰 3회차 차단 0 통과** (2026-09-01 · `9d8986f` + `ecf45e1`)

스펙 [`archive/WORK-2026-08-30-strategy-engine-03-monthly-track.md`](archive/WORK-2026-08-30-strategy-engine-03-monthly-track.md) §16(리뷰 원문) · §17(5회차 개정). **리뷰 3회차를 거쳐 닫았다** — 1회차 차단 7 · 권고 7 반환 → 5회차 개정 → 2회차 차단 1 → **3회차 차단 0.**

**5회차 개정 (`trading-planner`).** **B4 는 리뷰어의 두 안을 모두 기각하고 (c) 시간대 분리를 채택했다** — 무거운 KIS 축(마스터 조달 + 재무 34.6분 + 팩터)을 **전 거래일 장후**로 옮기고 build-plan 은 스냅샷을 **KIS 0회**로 읽기만 한다. (a) `checkStartBlocked` 단독은 `tickAutoStart` 가 차단 시 `autoStartFired` 를 먼저 찍고 **소급 실행이 없어** 그날 감시가 0 이 되고, (b) KOSPI50 강등은 여유가 2.5분뿐인데 21.0초/종목은 평균이고 편차가 미측정이다. (a)는 **지연 재시도**(20초 폴링 · 상한 KST 09:00)로 2차 방어에 남겼다. **B6 은 §7.5 가 아니라 §7.3 을 고쳤다** — 트리거 게이트를 첫 거래일 1일에서 **1~5번째 거래일(재시도 창)** 로 넓히고 apply-plan 이 팩터 스냅샷과 **3자 대조**(`monthKey`·`consumedOnDate`·티커 부분집합)한다. 새 warning code·새 계획 필드 0건이고 **권고 P2(LLM 이 `coreScoring` 을 지어내는 fail-open)가 부수적으로 함께 닫혔다.**

**구현 (`trading-engineer`).** B1 유니버스 캔들 경량 패스(D 단일 창·100봉·**종목당 KIS 1회** · 병합 `want = max(기존 D 길이, 100)` 로 보유 종목 250봉 보존) · B2 채점 커버리지 fail-closed(`>= 0.70` **AND** `>= 30`) · B5 락 15분 + 60초 touch + 소유자 pid 검사 · B7 `.gitignore` `/archive/`. **B3 은 §4.5.1 선행 가드로 흡수됐다** — 코어는 rollover 에서 손절·익절·트레일링이 **재배치되지 않는다.** ⚠️ **가드 위치가 규칙의 일부다** — `STOP_BELOW_CLOSE` 분기 **뒤**여야 하고, 앞에 두면 -8% 손절이 통째로 죽는다(`G-M44` 가 잠근다).

**리뷰 2회차 차단 1건 — B6 이 반대 방향으로 남긴 창.** `loadCoreSnapshot` 의 스냅샷 일치 경로에 재시도 창 게이트가 없어, 1~5거래일이 DOWNTREND 라 `consumedOnDate` 가 안 찍힌 달에 **6번째 거래일 이후 국면이 풀리면** build-plan 이 코어를 담고 apply-plan 이 **계획 전체를 거부**한다 — 그날 새틀라이트 편성까지 잃는다. 개발자가 리뷰어 제안에 **`&& !forcedRebalance` 를 더했고**(그대로 두면 §7.4 강제 리밸런싱이 통째로 죽는다) 리뷰어가 *"내 제안이 불완전했다"* 로 철회했다.

**§7.3.2 — 소비 표기 소유자를 apply-plan acceptance 경계로 옮겼다.** `apply-plan` 거부 사유의 **절반이 환경류**(장전 갭·현금 부족·시세 조회 실패)이고 `errors` 를 모아 마지막에 `exit(1)` 하므로 **새틀라이트 1종목 실패가 코어 10종목을 함께 떨어뜨린다.** 결정타는 빈도가 아니라 **침묵** — 그 달 코어(자산 40%)가 통째로 빠진 사실이 어디에도 안 남았다. 조치는 호출 지점 이동뿐이고 **코드가 늘지 않고 줄었다.** 순서는 **표기 → 저장** 고정(반대 순서 실패 = 한 달에 두 번 매수 `money:` · 이 순서 실패 = 그 달 코어 상실).

**기각 1건 — 캔들 신선도 가드(§6.6.1).** 오케스트레이터가 제안했다가 사용자 반론으로 **근거 4건이 전부 무너져 철회**했다: ① 수집이 멈추면 전 종목이 똑같이 낡아 순위는 일관 ② `build-plan.mjs:800 ref = q.previousClose` 라 **가격 축은 캔들과 무관** ③ `screenStatus` 가 정지 종목을 이미 막는다 ④ **`fetchSeries` 가 `to=today` 창 기반 재수집이라 갭이 자가 치유되고**, 워크플로우 C 가 캔들 수집과 편성을 같은 장후 실행에 붙였다. 근거 표를 §17.6.1 에 남겼다 — **재판단 대상이 아니라 기각**이다.

**검증:** `test-gate` **269건 / 실패 0**(기준선 244 · +25) · `test-supabase-mirror` **419건 / 0 실패** · GUI 빌드 2종 (오케스트레이터 독립 재실행). **동어반복 방지 관측** — G-M35(현행 코드가 편성 락을 무시하고 실제로 데몬을 spawn), G-M4b(코어 손절 -8% → -3.95%), G-M42(본전 상향 + 트레일링 동시 발화), G-M44 위치 변이(가드를 앞에 두니 코어 손절이 삼켜짐).

**미완·부채:** §9 월중 배율 축소 매도 미배선(**Y-2**) · `forcedRebalance` 스냅샷 미대조(**Y-6** · ⚠️ 장전 브리핑 재개 선결) · `plan.warnings[] block` 런타임 소비자 0건(**Y-7** · ③ 이 만든 결함 아님) · 장후 정산 자동화(**Y-5** · 사용자 승인 2026-09-01 · 별도 스펙).

## 면책

본 문서는 시스템 상태 기록이며 투자 자문이 아니다. 모의투자 성과는 실거래를 보장하지 않는다.
