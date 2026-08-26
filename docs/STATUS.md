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

## ⚠ 드라이런 테스트 전에 지울 것 — Supabase 더미 데이터

**Supabase 드라이런 파티션에 화면 확인용 더미가 남아 있다 — 실거래(`dry_run=false`)는 깨끗하다.**
`fills`·`orders` 체결 17건(`client_key` 가 `DUMMY-` 로 시작) + **`signals` 10건**
(`source='DUMMY'` · 2026-08-24 T-3 실측용) + **`positions` 3종목 · `watchlist` 3종목**
(2026-08-25 통합 보드 레이아웃 확인용 · `rationale` 이 `[화면 확인용 더미]` 로 시작한다).
**안 지우면 성과·포착·보유·신호 채점이 전부 섞인다.** Supabase SQL 에디터에서:

```sql
delete from public.fills     where client_key like 'DUMMY-%';
delete from public.orders    where client_key like 'DUMMY-%';
-- 2026-08-19 T-1 실측 잔재(이미 비어 있을 수 있다)
delete from public.watchlist where dry_run and ticker in ('079550','322000','039030','067310','007660','064350');
delete from public.positions where dry_run and ticker in ('035420');
-- 2026-08-25 통합 보드 레이아웃 확인용 — rationale 로 식별한다(실보유와 티커가 겹친다)
delete from public.positions where dry_run and rationale like '[화면 확인용 더미]%';
delete from public.watchlist where dry_run and source = 'DUMMY';
delete from public.signals   where dry_run and source = 'DUMMY';
```

**보유·포착 더미는 티커가 실보유와 겹친다**(005930·000660·207940 등 — 실제 체결가를 재활용해
현실적인 화면을 만들었기 때문이다). 그래서 티커가 아니라 **`rationale` 접두사와 `source='DUMMY'`
로 지운다.** 티커로 지우면 나중에 진짜 보유가 생겼을 때 그것까지 날아간다.

**신호 더미는 특히 위험하다** — 신호 레이더가 답하는 질문이 "사지 않은 후보가 어땠나" 인데,
가짜 채점이 섞이면 그 통계가 그대로 거짓이 된다. 드라이런 채점 테스트(`track-signals.mjs
--dry-run`) 전에 반드시 지운다.

## 최근 작업 이력

**직전 2건만 둔다.** 그 앞은 `git log` 와 [`archive/`](archive/) 가 소유한다.

### O-5 — 리뷰 후속 4건 (2026-08-26)

`1477a65` — 스펙 [`archive/WORK-2026-08-26-o5-review-followups.md`](archive/WORK-2026-08-26-o5-review-followups.md).
직전 커밋(`c7e4097`)의 리뷰가 백로그로 넘긴 권고를 처리했다.

- **`entry.maxPrice` 필수 승격 — 코드·프롬프트·문서 3곳 동시.** 착수 조사에서 **직전 리뷰가
  놓친 것**이 나왔다: `trade-strategist` 프롬프트는 `minPrice` 만 알고 `maxPrice` 를 모른다.
  검증만 올렸으면 **장전 브리핑 재개일에 LLM 계획이 통째로 거부**됐다(브리핑 보류 중이라
  발현이 몇 주 뒤로 미뤄진 채 원인은 그 커밋에 남는 형태). `ARCHITECTURE.md` 스키마 예시도
  `minPrice` 가 빠져 있어 **실제와 반대로 읽혔다**
- **`BREAKOUT` 의 기준가는 `triggerPrice` 다 (리뷰 차단 2)** — 프롬프트가 `maxPrice` 만
  트리거 기준으로, 손절·익절·R:R 은 현재가 기준으로 두고 있었다. `maxPrice < tp1` 검증 때문에
  **트리거가 현재가 대비 +4.95%(UPTREND)·+2.97%(SIDEWAYS)·+1.98%(CORRECTION) 를 넘으면 계획
  전체가 거부된다** — 돌파 트리거는 통상 그보다 위다. "실제로 살 가격이 기준" 으로 못 박았다
- **`maxPrice ↔ takeProfit[0]` 대칭 검증** — 상한이 1차 익절선 위면 진입 즉시 익절이 나간다.
  룰 경로는 R:R 하한이 그 조합을 앞서 자르지만, **LLM 이 `maxPrice` 를 직접 고르므로 도달 가능**
- **`state/rollover.pid` 락 (`race:`)** — E-1 의 역방향. GUI 의 `rolloverBusy` 는 in-process
  플래그라 `node scripts/rollover-lines.mjs` 를 못 본다. **write-then-check**(각자 자기 락을
  먼저 쓰고 상대를 확인 — 최소 한쪽은 반드시 상대를 본다) · **stale 은 자동 무시**(pid 생존 +
  **나이 10분 상한**) — 이 축에서 fail-closed 는 오답이다(막는 대상이 수초, 대가가 하루치
  손절 감시). Windows 는 SIGTERM·작업 관리자 종료에서 exit 훅을 태우지 않는다(리뷰어 실측)
- **`engine/daemonPid.mjs` 신규** — pid 락 판독의 소유자를 하나로. `fetch-candles.mjs` 의
  export 는 제거하고 소비자 4곳을 옮겼다. **두 번째 락이 생기므로 겸사가 아니라 선행이었다**

**리뷰 차단 2건**(살아 있는 남의 락을 덮어씀 · `BREAKOUT` 기준 혼재) **전부 수정 후 재검증.**
GUI 파일 락 검사는 `checkStartBlocked` 로 옮겨 **버튼을 누르기 전에 배너로 보인다.**

**검증:** test-gate **159건 통과**(신규 12건 · 데몬 거부 행위 테스트 포함) ·
test-supabase-mirror 404건 · GUI `build:main`·`build:renderer` 통과.


### XS 4건 묶음 — E-1 · J · O-1 · O-2 (2026-08-26)

`c7e4097` — 스펙 [`archive/WORK-2026-08-26-xs-quartet.md`](archive/WORK-2026-08-26-xs-quartet.md).
**넷 다 "발현하면 조용한" 부채**였다 — 로그도 예외도 남지 않는 실패들.

- **E-1 · `rollover-lines.mjs` CLI 데몬 가드** — GUI 버튼 경로는 단계 2.5 S5 에서 닫혔지만
  `node scripts/rollover-lines.mjs` 한 줄은 무방비였다(데몬이 틱마다 positions 를
  read-modify-write → 재배치 통째 유실). `fetch-candles.mjs` 의 `runningDaemonPid()` 재사용,
  **`--force` 로도 안 뚫린다**(그 플래그는 "같은 날 재실행" 용이지 동시 쓰기 허용이 아니다).
  `--preview` 만 경고 후 통과 — 저장하지 않으므로 경합이 없다
- **J · `entry.maxPrice` 배선** — `build-plan` 이 매일 채우고 미러·스냅샷·GUI 타입까지 흐르는데
  `evaluateEntry` 가 **읽지 않았다**. `minPrice` 와 대칭으로 상한을 걸었다. 실제로 작동하는
  것은 `MARKET_OPEN`(갭상승 차단)이고, **룰 브리핑 경로(`LIMIT_ON_DIP`)는 영향 0**
  (진입 조건 `price <= splits[0].price` 가 이미 상한 아래). `BREAKOUT` 에서
  `triggerPrice > maxPrice` 면 **조용한 데드락**이라 `apply-plan` 이 계획 단계에서 거부한다
- **O-1 · 자식 출력 캡처를 뒤에서 남긴다** — `childProc.ts` 가 16KB 초과 시 **앞**을 남겨,
  stdout 맨 끝의 `PREMARKET_RESULT` 마커가 잘리면 **성공한 브리핑이 `failed` 로 뒤집힌다**
- **O-2 · `STAGE_GAP_MS` 를 limiter 에서 파생** — `KIS_RATE_LIMIT_PER_SEC` 를 0.66 아래로
  내리면 1500ms 가정이 깨져 단계 경계에서 EGW00201. `limiter.mjs` 가 `CALL_GAP_MS` 를
  export 하고 `premarket.mjs` 가 `max(1500, ceil(CALL_GAP_MS × 1.2))` 로 파생한다
  (기본 한도에서 값 변화 없음 · 0.5건/초면 2400ms)

**검증:** test-gate **148건 통과**(신규 16건 — maxPrice 4 · rollover 가드 4 · 캡처 2 ·
`apply-plan` 검증 spawn 6) · GUI `build:main`·`build:renderer` 통과.

**리뷰 차단 0건.** 리뷰어가 ②의 무영향 주장을 확인했다 — `evaluateEntry` 호출부는
`daemon.mjs:525` 하나뿐이고, 그 입력인 `plan-<오늘>.json` 의 writer 는 `apply-plan` 뿐이며
`asOfDate` 를 오늘로 강제한다(**구버전 계획은 데몬에 도달할 수 없다**). 권고 4건 반영:
`apply-plan` 검증 회귀 테스트(최우선) · 죽은 폴백 분기 제거 · `premarket.mjs` 의
`runningDaemonPid` 마지막 사본 제거 · test-gate `repoRoot` 7사본 통합. 나머지 4건은 백로그 O-5.


## 면책

본 문서는 시스템 상태 기록이며 투자 자문이 아니다. 모의투자 성과는 실거래를 보장하지 않는다.
