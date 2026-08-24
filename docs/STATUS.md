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
  + 스냅샷 뷰 + 모바일 온보딩 QR + 용어 가이드. **`renderer/src/shared/` 가 뷰 컴포넌트를 소유한다**
  (`frontend/src` 를 alias 로 빌려 쓰지 마라 — 두 트리는 목적이 다르다). 런타임 의존성 0 · 번들 의존성은
  `qrcode-generator` 하나. **`npm run electron:build` 로 NSIS 설치본을 만든다**
  (`engine/`·`scripts/`·`supabase/` 가 `extraResources` 로 동봉된다)
- `shared/` — **두 프런트가 함께 읽는 데이터.** 지금은 `glossary.json`(용어 사전) 하나뿐이다. 리포 루트에
  두는 이유는 트리 결합 없이 공유하기 위해서다 — **코드를 넣지 마라**(넣는 순간 `gui/` 와 `frontend/` 의
  빌드 설정이 얽힌다)
- `scripts/` — 에이전트용 CLI + 장전 룰(`premarket.mjs`) + 회귀 테스트 8종([`COMMANDS.md`](COMMANDS.md))
- `supabase/` — 부트스트랩 1회분 + 마이그레이션 v1~v12(데몬이 자동 적용 · 정산의 캔들 push 도 적용한다)
  + `functions/notify-daemon-stale/`(감시자 경보를 카톡 form-encoded 로 옮기는 Edge Function —
  **배포는 사용자 CLI**, `--no-verify-jwt`)
- `frontend/` — Supabase 읽기 전용 웹 뷰어(Vite + React). 온보딩 · 메인(헤더·국면·일일리스크·보유/포착
  통합 보드·상세·**전략 성과**) · 로그. **URL 라우팅을 쓰지 않는다**(fragment 를 QR payload 와 매직링크
  토큰이 이미 쓴다) — 화면 전환은 상태로 가른다. 빌드는 Vercel 이 한다(푸시가 곧 배포다) — 타입 확인은
  `npx tsc --noEmit`

## ⚠ 드라이런 테스트 전에 지울 것 — Supabase 더미 데이터

**Supabase 드라이런 파티션에 화면 확인용 더미가 남아 있다 — 실거래(`dry_run=false`)는 깨끗하다.**
`fills`·`orders` 체결 17건(`client_key` 가 `DUMMY-` 로 시작) + `watchlist` 6종목 + `positions` 3종목
(2026-08-19 T-1·T-1b·T-1c 실측용) + **`signals` 10건**(`source='DUMMY'` · 2026-08-24 T-3 실측용).
**안 지우면 성과·포착·보유·신호 채점이 전부 섞인다.** Supabase SQL 에디터에서:

```sql
delete from public.fills     where client_key like 'DUMMY-%';
delete from public.orders    where client_key like 'DUMMY-%';
delete from public.watchlist where dry_run and ticker in ('079550','322000','039030','067310','007660','064350');
delete from public.positions where dry_run and ticker in ('005930','000660','035420');
delete from public.signals   where dry_run and source = 'DUMMY';
```

**신호 더미는 특히 위험하다** — 신호 레이더가 답하는 질문이 "사지 않은 후보가 어땠나" 인데,
가짜 채점이 섞이면 그 통계가 그대로 거짓이 된다. 드라이런 채점 테스트(`track-signals.mjs
--dry-run`) 전에 반드시 지운다.

## 최근 작업 이력

**직전 2건만 둔다.** 그 앞은 `git log` 와 [`archive/`](archive/) 가 소유한다.

### T-3 신호 레이더 (2026-08-24)

`d34cbd0` · `712e36d` · `a374093` · `e53825a` — 스펙
[`archive/WORK-2026-08-24-candidate-t3-signal-radar.md`](archive/WORK-2026-08-24-candidate-t3-signal-radar.md) ·
세션 3개 + 사용자 실측 개정 1라운드.

**"스크리너가 고른 후보가 좋았는가" 에 답하는 자리다.** 전략 성과(T-1)는 *산 종목*만 보여주므로,
게이트에 걸려 사지 않은 후보의 사후 성과가 선발 규칙을 고칠 유일한 근거다.

- **마이그레이션 v12 `signals`** — `watchlist` 는 계획에서 빠지면 행이 지워지므로(그게 맞는
  동작이다) 채점 기록은 별도 테이블이라야 산다. 포착가를 **방금 확정한** 종목만 신호가 된다
  (PATCH 의 갱신 행 수로 판정 — 0행이면 이미 채워져 있었다는 뜻이고 그때 현재가로 이력을
  만들면 진짜 포착가가 아닌 값이 박힌다).
- **채점은 신호당 KIS 정확히 1회**(2026-08-24 승인 A안). `fetchSeries` 를 재사용하면 3회가 되어
  승인 범위를 조용히 3배로 넘긴다 — `track-signals.mjs` 헤더가 그 이유를 못박고 있다.
- **알맹이는 `hit_stop`·`hit_target`** — 수익률만으로는 20일 뒤 +3% 인 종목이 도중에 -8% 를
  찍었는지 알 수 없다.
- **화면은 미진입 평균을 따로 낸다.** 전체 평균에는 산 종목이 섞여 스크리너만의 성적이 아니다.
  추적 중 신호는 목록에서 빼고 요약 숫자로만 남긴다 — 그 종목들은 전략 포착 종목 패널이 이미
  보여준다(사용자 지적으로 개정).
- 회귀: `test-supabase-mirror.mjs` 350건 · `test-signal-radar.mjs` 22건.

**남은 것: KIS 호출 실측** — 첫 채점이 실제로 도는 날 `KIS N회` 로그로 확인한다. 브리핑 보류로
포착이 0건이라 아직 그날이 오지 않았다.

### T-2 운용 원칙 화면 (2026-08-24)

`1c08b2e` — 스펙 [`archive/WORK-2026-08-24-candidate-t2-operating-rules.md`](archive/WORK-2026-08-24-candidate-t2-operating-rules.md) ·
사용자 실측 확인 완료(개정 라운드 없음).

메인 화면 맨 아래 `OperatingRulesCard` — 국면 4행에 그 국면의 전략과 파라미터 8개(최대 보유·비중·
손절·익절 1·2·트레일링·일일 손실 한도·신규 진입)를 편다. `strategies`+`settings`(v6) **5분 폴링**이라
**마이그레이션·KIS 호출·새 의존성이 전부 0**이다.

- **활성 전략을 유도하지 않는다** — 하트비트의 `active_strategy_key` 하나로만 강조한다. 국면 × 매핑으로
  계산하면 `engine/state.mjs:resolveActiveStrategy` 사본이 웹에 생긴다. **stale 하트비트면 강조를 접는다**
  (`RunningBadge` 규약).
- **리스크 값을 반올림하지 않는다** — `toFixed(1)` 이면 트레일링 `1.875%` 가 `1.9%` 로 보이고 GUI 입력칸과
  대조가 안 된다.
- 화면 값은 **데몬이 마지막 기동 때 읽은 전략**이다(미러 push 가 부팅 시점). GUI 에서 방금 저장한 값과
  다를 수 있고, 그때 *지금 매매에 쓰이는 값*은 웹 쪽이다 — 카드 각주가 그 사실을 쓴다.
- 회귀 `scripts/test-operating-rules.mjs` 14건(실물 `.ts` 를 esbuild 로 실행).

## 면책

본 문서는 시스템 상태 기록이며 투자 자문이 아니다. 모의투자 성과는 실거래를 보장하지 않는다.
