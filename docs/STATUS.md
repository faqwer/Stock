# 현재 상태 · 최근 작업 이력

> `CLAUDE.md` 에서 분리했다(2026-08-24 · 감량 스펙 B안).
> **언제 여는가** — ① 무엇이 이미 돌아가는지 확인할 때 ② 트리 구조·역할을 알아야 할 때
> ③ **드라이런 테스트를 시작하기 전**(더미 데이터 정리 SQL이 여기 있다) ④ 직전 세션이
> 무엇을 했는지 알아야 할 때.

## 지금 무엇이 돌아가는가

데몬(`paper`) + Supabase 미러 + [배포된 웹 뷰어](https://stock-faqwer.vercel.app/) +
**NSIS 설치본**(리포 없이 혼자 돈다). 웹과 설치본 모두 **실기기 실측을 마쳤다 — 재검증 대상이 아니다.**

모드는 `paper`(KIS 모의)이고 `live` 는 미승인이다.

**아침 3단계가 무인으로 돈다** — 08:30 1단계 · 09:03 2단계 · 09:05 데몬 자동 START(지연 상한 09:20).
`AUTO_TRIGGER_ENABLED = true`(`T6` · 2026-09-22 · `0a54ca6`)이고 ⛔ **끄는 것도 별도 커밋이다.**
🚨 **단 GUI 가 떠 있을 때만이다 — 꺼져 있으면 아무것도 돌지 않는다**(타이머의 주인이 GUI 다).
수동 버튼은 복구 경로로 남아 있다. **장후 정산도 자동이다**(거래일 15:50~22:00 창 · `Y-5`).
**GUI 수명:** 창 X 는 종료가 아니라 **트레이 숨김**이고, 트레이 메뉴 종료는 확인 뒤 **데몬도 함께 내린다**(`AR`).
**PC 시작 시 실행**은 설치본 전용 · 기본 꺼짐 옵션이다(`AS` — GUI 까지만 · 데몬 기동은 별개).
**달력 휴장 평일**에는 09:00~09:03 에 대표 종목 거래량 변화로 실제 개장을 확인하고, 개장이면 경보 + 그날 브리핑·자동 START 를 깨운다(`AW-1`).
**설정·전략 동기화:** `scripts/sync-state.mjs`(`--check` 대조 · `--sync` 동기화)가 로컬 `state/` 와 Supabase 의 settings·strategies 를 맞춘다(`AU-1`·`AU-2` · 기준 `state/sync-base.json`).
🔭 **`AG` 관측 3거래일 중 1일차(2026-09-23) 완료** — 확인 항목 5개 중 3개(ⓐⓑⓓ)가 닫혔다.

**이행 단계는 전부 닫혔다**(SystemDesign §12) — `0` → `0.5` → `1` Supabase 미러 → `2` 모바일 웹 조회
→ `2.5` 설치본 전환 → `3` 명령 큐·STOP → `4` 전략 테이블화 → `5` 장애 방어. 남은 것은 `live` 승인
스펙과 백로그다. **각 단계 끝에서 시스템이 정합적이었다** — 이 원칙은 앞으로의 작업에도 그대로 적용한다.

## 트리별 역할

- `engine/` — 데몬·리스크 판정·KIS 연동·텔레그램 + `mirror/`(Supabase 단방향 push). 장중 LLM 0토큰
- `gui/` — Electron 데스크톱 앱. 데몬 제어 + 장전 브리핑·**익일 라인 재배치** 실행 + 로컬 설정(`.env` 편집)
  + 스냅샷 뷰 + 모바일 온보딩 QR + 용어 가이드. **웹 화면의 상위집합이다**(2026-08-25 —
  웹에 있는 화면은 GUI 에도 있다. 새 화면을 웹에 만들면 **같은 세션에서 GUI 에도 만든다**). **`renderer/src/shared/` 가 뷰 컴포넌트를 소유한다**
  (`frontend/src` 를 alias 로 빌려 쓰지 마라 — 두 트리는 목적이 다르다). 런타임 의존성 0 · 번들 의존성은
  `qrcode-generator` 하나. **`npm run electron:build` 로 NSIS 설치본을 만든다**
  (`engine/`·`scripts/`·`supabase/` 가 `extraResources` 로 동봉된다 · 설치 화면 커스텀은 `gui/build/installer.nsh`)
- `shared/` — **두 프런트가 함께 읽는 데이터.** 지금은 `glossary.json`(용어 사전) 하나뿐이다. 리포 루트에
  두는 이유는 트리 결합 없이 공유하기 위해서다 — **코드를 넣지 마라**(넣는 순간 `gui/` 와 `frontend/` 의
  빌드 설정이 얽힌다)
- `scripts/` — 에이전트용 CLI + 장전 룰(`premarket.mjs`) + 동기화(`sync-state.mjs`) + 개장 확인(`market-open-probe.mjs`) + 회귀 테스트 **14종**([`COMMANDS.md`](COMMANDS.md)) + 분석 스크립트(`analysis/` · ⛔ `test-gate` 미등록)
- `supabase/` — 부트스트랩 1회분 + 마이그레이션 v1~v19(데몬이 자동 적용 · 정산의 캔들·Market Pulse push 도 적용한다)
  + `functions/notify-daemon-stale/`(감시자 경보를 텔레그램으로 보내는 Edge Function —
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

### 후보 `AS` — PC 로그인 시 **GUI 자동 실행** 옵션 종결 (`7bc8283`+`2f0c8ae` · `a4ba279` · `test-gate` **605**(G-AS1 ⓐ~ⓛ) · 마이그레이션 0건 · KIS +0회/일 · LLM +0회/일) (2026-09-25)

스펙은 [`archive/WORK-2026-09-24-as-login-item.md`](archive/WORK-2026-09-24-as-login-item.md).
**설치본 전용 · 기본 꺼짐.** 설정 오버레이 `PC 시작 시 실행` 토글(`AS-1`) + 설치 화면 체크박스·제거 시 정리(`AS-2`). 원천은 OS(Run·StartupApproved) 하나이고 쓰기 지점은 `applyLoginItem` 하나 — 설치기는 Run 을 쓰지 않고 1회용 요청 파일만 남긴다. GUI 를 띄우는 것까지이고 데몬 기동은 무관(인간 관문).

🚨 **되읽기 거짓 2건을 실측으로 잡았다** — ① `openAtLogin` 은 AUMID 이름 항목만 봐서 고정 이름으로 쓴 값을 **항상 off** 로 읽었다(리뷰 `bug:` 차단 · `launchItems` 로 교체) ② Electron 33 은 공백 든 exe 경로를 **따옴표 없이** Run 에 쓰고 되읽을 때 공백으로 잘라 돌려줘 설치본에서 **항상 unknown** 이었다(설치본 실물에서 발견 · path+args 재결합). 게이트 픽스처가 비현실 형태라 둘 다 초록이었다.

**실측.** `AS-1` 사용자(다른 PC · 켜기·로그인 기동·작업 관리자 끄기→경고→켜기·끄기) · `AS-2` 하네스(개발 PC · `/S` 업그레이드·요청 파일 소비·재설치 유지·제거 정리·개발 GUI 무접촉) + 사용자(설치 화면·체크 설치). ⚠️ 작업 관리자 시작 프로그램 탭은 **스스로 새로고침하지 않는다**(결함 아님).

🔄 **`AG` 관측 기준 코드** — 관측 2·3일차(9/28~)는 `AQ`(`05b8f58`+`c2b203a`)·`AP`(`1fccf38`)·`AV`(`371fb16`)·`AR` ⓐ(`2728701`)·`AR` ⓑ(`3beb4fd`)·`AS-1`(`7bc8283`+`2f0c8ae`)·`AS-2`(`a4ba279`) → `AW-1`(`0a191f1`)(휴장 평일 개장 확인 타이머 · 거래일에는 첫 줄에서 건너뜀 · env 부재 시 달력 출력 동일)·`AU-1`(`28c5fdc`)(판독 전용 · 아침 경로 무접촉) → `AU-2`(`ab55cd5`)(미러 부팅 설정 push 게이트 · 표시 축 · 아침 타이머·데몬 매매 경로 무변경)가 들어간 **`ab55cd5`** 기준이다(전부 2026-09-23~25 사용자 판정으로 관측 중 착수).

### 후보 `AR` 축 ⓑ — 트레이 `종료` 는 **확인 후 데몬도 함께** 내린다 종결 (`3beb4fd` · `test-gate` **592**(G-AR2 ⓐ~ⓗ) · 마이그레이션 0건 · KIS +0회/일 · LLM +0회/일) (2026-09-24)

스펙은 [`archive/WORK-2026-09-23-ar-tray-quit-daemon.md`](archive/WORK-2026-09-23-ar-tray-quit-daemon.md).
확인 창은 **보유·시각과 무관하게 항상**(2026-09-23 사용자) · 문구는 데몬 상태 3분기(`gui`/`none`/`external`) · `external` 은 죽이지 않는다 ·
정지 실패는 `취소`/`GUI 만 종료` 로 알린다. 동반 종료는 **트레이 `종료` 하나뿐** — `before-quit`·`session-end`·`detached` 무변경(Windows 종료 비차단).

🚨 **리뷰 3회 · 1회차 `idem:` 차단** — 정지 대기(4~43초) 중 재클릭이 STOP 을 두 번 넣으면 남은 행이 **다음 거래일 09:05 자동 START 데몬을 첫 폴링에서 내린다.**
재진입 가드로 닫았고, 뿌리(명령 큐에 만료가 없다)는 **후보 `AZ`** 로 등록했다(`AG` 관측 뒤 착수 · ⚠️ 그전까지 데몬이 없을 때 웹 STOP 금지).

**실측(2026-09-24).** 리포 무수정 하네스로 `none`·재클릭·`gui`(취소→확인·정지 중 재클릭 · 데몬 ~7초 종료)·`external` 전부 통과 · 명령 큐 pending 0건.
사람 확인: 확인 창 화면 앞 ✅ · 로그오프 비차단 ✅ · 재클릭 시 메인 창은 안 뜨고 확인 창이 남는다(수용).
