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

### 후보 `Z-8` — 카드의 "최대 보유" 는 **전략 정원**이었다 **종결 (`7ca7512` · 표시 축 · 매매 0줄 · 게이트 439 → 441)** (2026-09-14)

스펙은 [`archive/WORK-2026-09-13-z8-max-positions-display.md`](archive/WORK-2026-09-13-z8-max-positions-display.md) ·
리뷰 **2회**(본체 차단 0 · 델타 차단 0 · 권고 3건 반영) · `test-supabase-mirror` **421 → 442** ·
`test-operating-rules` **22 → 28** · **마이그레이션 0건**(0017 이 컬럼을 이미 갖고 있다 · 0018 유지) ·
쿼리 **0줄**(두 화면 다 `select=*`).

**백로그 문면이 반만 맞았다.** 착수 실측이 *"카드가 국면 상한 대신 전략 행 값을 편다"* 를 뒤집었다 —
**두 숫자 다 살아 있고 축이 다르다.** 전략 정원(`strategies[key].max_positions`)은
`build-plan::assignByPriority` 의 배정 정원이라 **지우면 배열 2번째 이후 전략이 매매에 도달하지
않고**, 국면 동시보유 상한(`settings.<regime>_max_positions`)은 `risk.mjs:320` 이 **계좌 전체**
보유 수와 재는 값이다. 그래서 고침은 "틀린 숫자 교체" 가 아니라 **라벨 정정 + 상한 노출**이 됐다.
**실물 확인 완료**(카드가 DB 값 그대로 UPTREND 상한 5 → 편집 후 9 를 국면당 1회 폈다).

⛔ **되돌리지 말 것** — ① `exposure_pct` 3컬럼 push·실효 부등식 화면 노출(판정 ⓑ·ⓓ — 소유자가
이미 둘이다) ② `RuleRow[]` → `RuleGroup[]` 구조 전환(같은 화면에 비용만) ③ 전략 정원 삭제.

**⚠️ 이 스펙의 진짜 수확은 실물 확인이 잡은 `Z-1` 결함이다 — 게이트 441건이 초록인 채였다.**
`Z-1` 의 배열 **컬럼 단위 생략**이 upsert 경로에서 `22004` 를 냈다: `POST ...?on_conflict=id` 는
`INSERT ... ON CONFLICT` 이고 Postgres 가 **BEFORE INSERT 트리거를 충돌 판정보다 먼저** 제안 INSERT
튜플에 돌리는데, 0017 이 배열에 default 를 주지 않아 생략 컬럼이 `NULL` 이 된다. `settings` 는
drain 맨 앞이라 그 아래 `positions`·`watchlist`·`regime`·`daily_risk`·`trades` 가 **세션 내내
0건**이었고 **하트비트는 맨 먼저 나가 웹·감시자는 계속 초록**이었다. 도달 조건은 예외가 아니라
**⑤ `S6` 첫 부팅 후의 정상 상태**다.

→ **`settings` push 를 `PATCH /rest/v1/settings?id=eq.1` 로 바꿨다**(`pushSettings` 가 소유).
INSERT 튜플이 없으니 트리거가 기존 행의 배열을 본다. 0행이면 **완전 payload 일 때만** upsert 1회
폴백. 삼키는 것은 **HTTP 4xx 뿐**이고(영구 · `daemon_logs` 에 1건) 네트워크·타임아웃·5xx 는
**다시 던져** `failStreak`·슬롯 미소거 재시도에 맡긴다. ⛔ upsert 복귀 · 배열 default 마이그레이션 ·
전부 삼키기 전부 금지.

**게이트 규약이 하나 늘었다 — `settingsRow` 의 *반환값*만 재면 DB 가 그 payload 를 받는지는
아무도 안 잰다.** `test-supabase-mirror` 의 스텁이 이제 **0017 트리거를 흉내낸다**(배열 빠진 POST →
400 + 22004). 그게 없으면 새 게이트마저 초록인 채로 죽는다 — 실제로 첫 시도에서 죽어 있었다.


### 스펙 `Z-1` — 두 화면이 국면별 전략 **배열**을 말한다 **종결 (`db77bb0` · 표시 축 · 매매 0줄 · 게이트 437 → 439)** (2026-09-13)

스펙은 [`archive/WORK-2026-09-13-z1-multi-strategy-display.md`](archive/WORK-2026-09-13-z1-multi-strategy-display.md) ·
리뷰 **3회**(차단 3 → 1 → 0) · `test-operating-rules` **14 → 22**(웹 ↔ GUI 동형 `deepEqual`) ·
`test-supabase-mirror` **418 → 421** · **마이그레이션 0건** · 크기 **S → M** 재산정.

**무엇이 거짓이었나.** 두 카드가 옛 단수 키(`settings.<regime>_strategy_key`)를 읽는데, 그 값의
소유자는 **규칙 12 와 미러 가드 둘뿐이고 둘 다 출하 기본값**이다(GUI picker 는 배열만 저장한다).
실 DB 실측: `uptrend_strategy_keys` 가 **3전략**인데 카드는 **1개만** 폈다 — LW·골든크로스·
볼린저하단이 화면에서 통째로 빠져 있었다. **실물 확인 완료**(GUI 카드가 UPTREND 3행·SIDEWAYS 2행·
CORRECTION 1행을 실제로 그렸다).

**⚠️ 착수 실측이 백로그 전제를 3축 → 5축으로 넓혔다.** 빠져 있던 것은 **GUI 소비층**(별도 사본이
같은 단수 키를 읽고 `gui/main` 이 **같은 Supabase 행**을 읽는다)과 **하트비트**(`r.list[0]?.key` 만
싣는다)다. 그중 **2축은 코드 0줄로 닫았다** — 소비자 술어를 `keys.includes(liveKey)` 로 바꾸니
하트비트 축이 같은 값으로 참인 문장이 됐고, 표시층이 단수 키를 안 읽자 시딩 축(`Z-3` W3)의 해가
사라졌다(`seed-strategies.mjs` 무수정).

⛔ **되돌리지 말 것** — ① 표시층이 단수 키를 다시 읽는 것(`G-Z9` 가 3트리 전역을 잰다 · 옛 컬럼
DROP 도 금지) ② 미러 배열 가드를 **행 전체 스킵**으로(컬럼이 `not null` 이라 옛 배열을 못 지우므로
얻는 것이 0이고 `core_pct` 까지 언다 — **컬럼 단위 생략**이 정답) ③ 맵 미제공 시 **무검사 통과**
(단수 키 계약을 배열로 전용하면 0017 FK 트리거 → **드레인 세션 정지** · 1회차 차단) ④ 원소 판정을
*"맵에 키가 있는가"* 로(기준은 **"`strategyRows` 가 DB 로 올리는가"**) ⑤ 배지 문구를 *"지금 이
국면으로 매매 중"* 으로(출하 기본이 `rsi2-pullback` 을 두 국면에 담아 **한쪽에서 거짓** · 2회차 차단).

**⚠️ 이 작업이 남긴 게이트 규약 — 죽은 단언이 3건 나왔다.** 전부 *"성질이 아니라 그 옆의 것을
쟀다"* 이고 **초록인 채로 죽어 있었다**(`G-D45e` ⓒ 의 함수 경계 이스케이프 · `C4b` 가 배지 대신
docblock 을 앵커 · **역주입 판정을 테스트 이름 grep 으로**). ⛔ **역주입은 `exit code` 로만
판정한다.** 상세는 아카이브 스펙 §8.4.

**갈라져 나온 후보 1건 → `Z-8`** (카드의 "최대 보유" 가 국면 상한이 아니라 전략 행 값 · 0017 의
나머지 6컬럼을 미러가 아직 push 하지 않는다 · **착수 시 실측 선결**).
