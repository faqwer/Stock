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

### 스펙 `Z-7` — `G-Z6` 판정식 견고화 **종결 (`4df53ab` · 매매 판정 0줄 · 신규 게이트 0건)** (2026-09-09)

스펙은 [`archive/WORK-2026-09-09-z7-gate-hardening.md`](archive/WORK-2026-09-09-z7-gate-hardening.md) ·
리뷰 **2회**(차단 1 → 0) · `test-gate` **432건 유지**(기준선 그대로 · 게이트 이름 무변경).
고친 것은 `G-Z6` **판정식**과 `ARCHITECTURE.md` §2.2 문구뿐이고 `apply-plan.mjs`·§4.2 본문·
`frontend/`·`gui/` 는 **0줄**이다.

**⚠️ 백로그 원 권고 3건 중 둘의 전제가 착수 실측에서 뒤집혔다** — 정정된 사실은
[`WORK-NEXT-backlog.md`](WORK-NEXT-backlog.md) `Z-7` 절이 표로 소유한다. 요지:
- ⓐ 백로그가 제안한 `filter/some` 은 **오탐 축의 절반만** 고친다(줄 리플로우는 그래도 빨강) →
  **서술 블록 단위**로 갔다. ⛔ 불릿 경계가 상한이다.
- ⓑ *"둘 다 실패가 시끄러운 방향이라 안전"* 이 **틀렸다** — 설명 칸을 비우면 **조용히 초록**이다
  (`G-Z6` 자신이 막으려던 유형). → 한계 주석이 아니라 **고쳤다**(행의 존재 → 행이 담은 계약).

**⚠️ 역주입 하네스가 1차에 거짓 PASS 2건을 냈다 — 되풀이하지 마라.** 리포가 **CRLF** 라
LF 앵커가 조용히 빗나가 **주입이 no-op 인데 초록**이었다(`G-D62` 유형). 규약: ① CRLF→LF 정규화
② **주입 결과 == 원본이면 던지는 no-op 가드** ③ **`readFileSync` 스텁보다 `git worktree` 실경로**
(스텁은 `check()` 배선을 재지 않는다). 최종 검증은 실경로 **17항목** 일치.

**갈라져 나온 후보 1건 (표에 행도 함께 넣었다):** **AD** `G-D5 ⓒ` 가 gitignore 된 Electron
패키징 산출물(`gui/release/win-unpacked/`)을 사본으로 세어 **환경에 따라 빨개진다**(XS ·
`skipDirs` 에 `release` 추가). ⛔ **산출물 삭제는 해법이 아니다** — 다시 패키징하면 돌아온다
(2026-09-09 사용자 판정: 백로그 등록만).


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
