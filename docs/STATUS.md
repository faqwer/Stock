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

### 후보 AA — `qty=1` 1차 익절 무력 **닫음 (기획자 판정 · 코드 0줄 · 게이트 0건)** (2026-09-09)

백로그가 요구한 **착수 전 실측**을 하고 그 결과로 **착수하지 않기로** 판정했다. 스펙 파일을
만들지 않았고 런타임 동작은 한 줄도 바뀌지 않았다. 판정·근거·재개 조건은
[`WORK-NEXT-backlog.md`](WORK-NEXT-backlog.md) 후보 AA 절이 소유한다(문서 전용 커밋 · 해시는 `git log`).

**실측 (KIS 실호출 14회 · 추정 0):** 예수금 **1억** · 주문가능현금 99.5M · 보유 0 →
`qty=1` 대역은 비중 8% → `(3.98M, 7.96M]` · 12% → `(5.97M, 11.94M]`. **국내 최고가가
000660 SK하이닉스 1,856,000원**(207940 1,452,000 · 003230 1,265,000 · 003240 925,000)이라
이 계좌에서는 **구조적으로 0건**이다. 과거 빈도를 셀 데이터는 애초에 없다 —
`positions.json`·`trades.jsonl` 부재 · 2026-08-25 이후 `DOWNTREND`(`allowNewEntry=false`).

**⚠️ 백로그 원문의 전제 2건이 코드 실측으로 뒤집혔다.**
- *"트레일링도 영원히 켜지지 않는다"* → **장중 경로(`risk.mjs:210`)에서만 참이다.**
  `rollover-lines.mjs:403-406` 이 `pnlPct >= 6` 에서 `tp1.filled` 와 **무관하게** 켠다.
  청산 경로는 셋이 아니라 **넷**(손절 · tp2 **전량** · `eodExit` · rollover 트레일링).
- *"로그도 남지 않는다(조용한 침묵)"* → **매수 카톡이 이미 보인다.** `daemon.mjs:776-795` 의
  `buyMessage` 가 `qty` 와 `tp1.sellPct` 를 함께 싣는다.

**닫은 이유 한 줄:** `sellPctOfPosition` 이 50/50 고정이라(`build-plan.mjs:360-361` ·
`apply-plan.mjs:210`) `floor(qty×0.5)===0` 은 **정확히 `qty===1`** 에서만 성립한다 —
"1주를 반으로 못 판다"는 **물리 제약**이지 고칠 결함이 아니다.

**갈라져 나온 후보 2건 (표에 행도 함께 넣었다):** **AB** 이익 구간 청산이 `STOP_LOSS` 로
기록됨(표시 축 · `qty` 무관 · 자금 영향 0) · **AC** `position_size_pct` 에 상한이 없음
(GUI·DB CHECK 둘 다 `>= 0` 뿐 · **1종목 100% 집중이 현금 게이트를 통과한다** · ⚠️ 리스크 로직).

⛔ **재추론 금지 항목이 백로그 절에 3개 있다** — 로그 1줄 안 되살리지 마라 ·
AA 안에서 라벨 고치지 마라 · rollover 파생에 `stop < tp1` 층 더하지 마라.

### 스펙 `Z-3`·`Z-4`·`Z-5` — ④ 잔여 백로그 정리 **종결 (2세션 · `b615bb0` · 매매 판정 0줄)** (2026-09-09)

스펙은 [`archive/WORK-2026-09-09-z345-backlog-cleanup.md`](archive/WORK-2026-09-09-z345-backlog-cleanup.md) 로
**이관했다**(커밋 `b615bb0` 뒤). 2세션 독립 리뷰가 **차단 4건**(지표 귀속 `guess:` · `trade-strategist` 소유권
서술 `bug:` · `G-Z6` 합격 기준 미충족 `bug:` · **조기 아카이브 이관**)을 냈고, 그 반영으로 이관을
되돌렸다. 워크플로우 D 5번의 "작업이 끝나면" 은 **구현·리뷰 통과·커밋까지**다(2026-08-31 실패 사례).
커밋 `b615bb0` (11파일 · +939/−99). **푸시·배포는 하지 않았다**(운영규칙 6 — 사용자 요청 시에만).
`test-gate` **432건**(기준선 429 + `G-Z4`·`G-Z5`·`G-Z6`) · 1세션 리뷰 **차단 0건** · 2세션 리뷰 **차단 4건 → 반영** · 재리뷰 **차단 1건**(LW `requiredIndicators` 는 2개가 아니라 9개) **→ 반영**. 잔여 권고는 백로그 `Z-7`.

> **커밋 뒤 `archive/` 로 옮기고 그때 이 절의 링크도 함께 고친다.** `후보 Z` 에 남는 것은
> **`Z-1`**(웹 단수 키 표시 · W3 이관분 포함)과 **`Z-6`**(브리핑 재개 선결) 둘뿐이다.

**1세션 (코드 · `scripts/seed-strategies.mjs`·`scripts/test-gate.mjs`):**
- **W2 — 고치지 않았다. 구분선을 계약으로 못박았다.** **부재(`undefined`)는 물질화 · 빈 배열(`[]`)은
  절대 채우지 않는다.** `[]` 는 *"이 국면에서 돌릴 전략이 없다"* 는 **기록된 상태**이고(GUI 는 만들 수
  없다 — `validateMapping` 이 거부한다), 부재는 ④ shape 에 도달하지 않은 **이행 상태**다. 부재까지
  fail-closed 로 만들면 스키마를 얹은 날 아침 **전 사용자의 매매가 멈춘다**(`Z-2` 와 같은 실패 유형).
- **W3 — `Z-1` 로 이관.** 같은 표시 축이고 소유자가 이미 둘이다(규칙 12 docblock · `mirror/map.mjs::
  settingsRow` 가드). ⛔ **시딩이 단수 키를 배열 첫 원소에서 파생하게 만들지 마라** — 세 번째 소유자가 된다.
- **W4 — 로그 라벨 1줄.** `파싱 실패` → **`읽기 실패`**. 권한(EACCES)·디렉터리(EISDIR)·I/O 가 같은
  `catch` 로 들어오는데 옛 라벨이 사람을 JSON 본문 쪽으로 보냈다. **분기·반환값·파일 보존 0줄** ·
  `e.message` 는 그대로 싣는다.
- **W5 — CLI 진입점에만 pid 가드.** 데몬·계획 편성이 돌면 **아무것도 쓰지 않고 exit 1**. 막는 것은
  **lost update** 다(CLI 의 read-modify-write 사이에 GUI·데몬이 쓰면 그 편집이 조용히 사라진다).
  **읽기 전용 판정이고 락을 획득하지 않는다** · 판독은 `engine/daemonPid.mjs` 가 소유한다(stale 자동 무시).
  ⛔ **`ensureLocalSeed` 안으로 옮기지 마라** — `build-plan`·`core-monthly` 가 **자기 락에 자기가 막혀**
  08:30 계획이 통째로 죽는다(`G-Z5` ⓔ). 동적 `import()` 를 CLI 블록 안에 둔 근거는 **`G-D65` ⓔ**
  (*"import 만으로 파일을 쓰지 않는다"*)와 **TLA 전파 차단**이다(⛔ *"최상위 부작용"* 이 아니다 —
  `daemonPid.mjs` 는 부작용 0 · 스펙 §4.2 규칙 2 를 2세션에 정정했다).
- **`G-N28` 보강** — `correction_max_positions: 0`. `0` 은 **유효값이면서 falsy** 다(허용 0~100 ·
  `0` = 그 국면 진입 금지). 기본값 `2` 로 "고치면" **위험 축에서 완화**다. 이제 `fillMissing` 을
  `!target[k]` 로 뒤집으면 `G-N28` 이 **직접** 빨개진다(전에는 `G-N31` 이 우연히 잡았다).
  ⛔ 백로그 원문의 `uptrend_max_positions: 0` 은 쓰지 않았다 — 그 키는 이미 완화 축으로 쓰인다.

**2세션 (문서 · `docs/ARCHITECTURE.md`·`scripts/test-gate.mjs`):**
- **§4.2 계획 스키마 확장** — `capitalPlan`(14필드 + `unsetFallback`·`coreCycleSkipped` 두 분기의
  값 검증) · `warnings`(원소 shape + code 화이트리스트 7종 + `tickers` 조건부 필수) ·
  `candidates[].capitalBucket`·`strategyKey`·`indicators`. **값은 전부 `apply-plan.mjs` 에서
  대조했다**(추측 0 · 운영규칙 1).
  - ⭐ **`indicators` 는 열린 집합으로 적었다** — `build-plan.mjs:1285` 가 지표 블록을 **통째로**
    싣고 `apply-plan` 은 검증하지 않는다(`G-D12`). 4필드 닫힌 목록으로 적으면 **문서가 거짓**이다.
    대신 소비가 보장된 지점을 명시했다(`intradayTrigger` 의 `prevHigh`·`prevLow` ·
    `matchesCandidate` 의 `prevVolume`·`volAvg20`·`sma5Prev`·`sma20Prev`).
    **"미검증" 이 "안 쓰임" 이 아니다** — 블록을 얇게 만들면 조용히 매매가 준다.
- **`G-Z6` 신설** — 같은 드리프트가 ②·④·⑤ **세 스펙 연속**으로 났으므로 문서만 고치지 않았다.
  `VALID_WARNING_CODES` 와 `validateCapitalPlan` 의 필드명을 **소스에서 추출**해 §4.2 구간과 대조한다.
  ⭐ **추출이 비면 실패로 접는다** — 검증기를 다른 형태로 다시 쓰면 단언 0건 = **영구 초록**이 되는데
  그것이 이 게이트가 막으려는 상태다(`G-D62` 전례).
- **문서 드리프트 2건 동시 수정** — `COMMANDS.md` 에 seed CLI 의 pid 거부를 적고 회귀 건수를
  429 → **432** 로. 스펙 §8.2 의 *"`G-Z2` 가 함께 빨개진다"* 는 **사실 오류**라 정정했다
  (`G-Z2` 는 세 파일의 **호출 순서 인덱스** 비교라 `seed-strategies.mjs` 안쪽 배치에 반응하지 못한다 ·
  실물로 잡은 것은 `G-Z1`+`G-20c`·`G-M22`).

**⭐ 역주입으로 게이트가 실제로 잡는지 확인했다 (2세션분 4건 + 리뷰 반영 후 재측정 4건).**
⚠️ **초판의 `G-Z6` 은 §8.4.6 합격 기준을 못 채웠다.** 검색 구간(`### 4.2`~`### 4.3`)에 **JSON 예시
블록이 포함**돼, 표를 통째로 지워도 같은 토큰이 예시에 남아 초록이었다(리뷰어 실측: `capitalPlan`
표 16줄 전부 삭제에도 `forcedRebalance` 하나만 걸렸다). **구간에서 펜스 블록을 제외하도록 고쳤고**,
이제 **`coreNewEntryCapKRW` 표 1줄 삭제 → ❌** · **`regimeMaxPositions` 표 1줄 삭제 → ❌** ·
**화이트리스트 불릿에서 `CORE_QUOTE_STALE` 1개 토큰 제거 → ❌** 다. 코드→문서 방향도 여전히 빨갛다 —
`finiteGte0('driftProbeKRW')` 주입 → ❌(*"§4.2 에 없다"*) · `intIn`→`intRange` 리팩터 → ❌
(*"추출 집합에 없다"*). **뒤의 둘이 "추출이 비면 실패" 가드가 실제로 동작함을 증명한다.**
예시 블록이 사라지면 제외 로직이 무력해지므로, 게이트는 **```json 펜스의 존재 자체도 단언**한다.
