# 아키텍처 — 자동매매(모의) 시스템

> **이 문서는 엔진 내부의 SSOT다** — 상태 스키마(§4) · KIS 연동(§5) · 리스크 판정(§6) · 텔레그램 알림(§7) · 환경변수(§8) · 안전장치(§9).
> **배포·데이터 모델·화면·신뢰 경계는 [`SystemDesign.md`](SystemDesign.md)가 SSOT다**(2026-08-10 재설계). **두 문서가 겹치면 SystemDesign이 이긴다.**
> 재설계로 갈아탄 영역(§3 디렉토리 일부 · §11 배포)에는 그 사실을 절 안에 표시했다.
>
> 에이전트 정의는 이 문서를 참조만 하고 내용을 복사하지 않는다. 필요한 절만 §번호로 지정해 읽는다.

---

## §1. 시스템 개요

국내(KOSPI/KOSDAQ) 주식을 대상으로,

1. **시장 국면**(상승/조정/하락/횡보)을 판정해 국면별 리스크 파라미터를 정한다.
2. 정량 스크리닝 + 재무제표 분석으로 **상승 확률이 높은 종목**을 선발한다.
3. 선발 종목에 **진입가·손절선·익절선·포지션 사이즈**를 확정한 당일 매매계획을 만든다.
4. 장중에는 **LLM 없이** 결정론적 엔진이 계획을 집행한다(감시·진입·손절·익절).
5. 매수/매도 시점마다 **텔레그램으로 전략 근거를 포함한 메시지**를 보낸다.
6. 당일 청산되지 않은 포지션은 **장후에 손절·익절선을 재배치**해 다음 날로 넘긴다.

주문은 **KIS 모의투자(VTS) 실주문 API**로 전송한다. 체결·잔고·수익률은 증권사가 관리한다.

### 실행 구조

```
[로컬 PC — 트레이딩 엔진]                      [Supabase]        [Vercel — 모바일 웹]
08:00  장전 브리핑 1단계 (룰 · LLM 0토큰)
         [상태 동기화 sync-state ⇄ Supabase] → 지표 → 국면 → 선발 → 재무 캐시 워밍
         → state/regime.json · state/premarket-stage1-YYYY-MM-DD.json
08:55  데몬 자동 START (1단계가 아직 돌면 지연 · 20초 재시도 · 상한 09:20)
09:00  장 시작 (시가 단일가 체결 — 여기서 처음 stck_oprc > 0 이 된다)
09:03  장전 브리핑 2단계 — 가격 확정 (데몬 가동 중 · KIS 한도 임대 guest)
         → state/plan-YYYY-MM-DD.json (데몬이 다음 tick 에 싣는다)
         → 보유 10초 / 관심 60초 폴링
         → 손절·익절 판정 (룰, LLM 0토큰)
         → KIS 모의주문 전송              단방향   사용자별      anon 키 + RLS
         → 텔레그램 알림                  ──push─→  프로젝트  ←──읽기 전용 조회
         → 미러가 상태를 push (실패해도 매매는 계속)
15:30  장 종료
15:40  장후 정산 + 익일 라인 재배치 + 종목마스터 갱신 + 상태 동기화 (GUI 자동 · 15:50~22:00 창)
```

> **미러(`engine/mirror/`)는 push 전용이다.** 원격 → 로컬 방향은 `scripts/sync-state.mjs`(판정 `engine/sync/`) 하나가 소유하고, 장전 1단계 첫 스텝과 장후 자동 패스 끝에서만 돈다(후보 `AU` · 2026-09-25 사용자 판정으로 "단방향 push" 를 뒤집었다).

> **아침 시각·순서의 소유자는 [`archive/WORK-2026-08-12-premarket-two-stage-trigger.md`](archive/WORK-2026-08-12-premarket-two-stage-trigger.md) §2.7·§3.3 하나다(2026-09-29 종결 · 규칙은 살아 있다).** 08:35·08:50 의 `stck_prpr` 은 **전일 종가**이고(4거래일 실측 · §T0), 그래서 가격을 만드는 단계는 **09:00 이후**여야 한다 — `quoteIsLive(q) = q.open > 0` 을 통과하지 못한 시세로는 후보를 담지 않는다. 현행 순서는 **1단계 08:00 → 자동 START 08:55 → 2단계 09:03(guest) → 지연 상한 09:20** 이다(후보 BG-3 · 원천 `STAGE_TIMES`·`AUTO_START_TIMES`). ⛔ **자동 START 를 09:00 이후로 미루지 마라**(정규장 무감시) · ⛔ **BG-2(데몬 가동 중 브리핑 허용 · KIS 한도 임대) 없이 이 순서를 쓰지 마라**(2단계가 매 거래일 차단 = 신규 진입 영구 0).
>
> ✅ **위 그림의 세 슬롯이 전부 자동이다 (`T6` · 2026-09-22 · `0a54ca6`).** 08:00 1단계 · 08:55 데몬 자동 START · 09:03 2단계가 `AUTO_TRIGGER_ENABLED = true` 로 돈다 — **단 GUI 가 떠 있을 때만이다**(타이머의 주인이 GUI 다 · 꺼져 있으면 아무것도 돌지 않는다). 수동 버튼은 복구 경로로 남아 있고 ⛔ **끄는 것도 별도 커밋이다.** 08:55~09:00 은 `PRE_AUCTION` 이라 보유 감시가 원래 0건이고 데몬은 부팅(잔고 대조·기준 자산)만 끝낸다 — 정규장 첫 분부터 손절 감시가 선다(BG-3 이전에는 09:00~09:05 가 무감시였다).
>
> ⏰ **지연 개장일(`engine/calendar.mjs::LATE_OPEN_MINUTES` · 현재 2027-01-04 = +60분 · 후보 `GN`)** 은 `PRE_AUCTION → REGULAR` 경계와 **2단계 시각만** 그 분만큼 뒤로 민다(→ 정규장 10:00 · 2단계 10:03). 1단계 08:00·재시도 마감·자동 START 08:55·상한 09:20 은 그대로다. 표는 KRX 공고 확인 뒤에만 갱신한다(매년 `Y-3` 와 한 묶음).

**KIS 앱키는 로컬 `.env`를 벗어나지 않는다.** 웹은 Supabase만 읽고 KIS에 직접 닿지 않는다 — 그래서 `frontend/api/quote.ts` 프록시는 폐기됐다(리포에 없다 · §11). ⛔ 되살리지 마라.

**Vercel Cron은 사용하지 않는다.** Hobby 플랜은 크론 최소 간격이 **1일 1회**이고 실행 시각 정밀도가 **±59분**이어서(`*/5 * * * *` 같은 표현은 배포 자체가 거부됨) 장중 감시에 쓸 수 없다. Vercel은 껍데기일 뿐이고, 감시는 전부 로컬 데몬이 한다.

> `frontend/public/state/` git 스냅샷 경로는 **단계 2.5 에서 폐기가 끝났다**(리포에 없다 · 스냅샷은 데이터 루트 `state/snapshot.json`). 이행 경로는 [`SystemDesign.md`](SystemDesign.md) §12.

---

## §2. 토큰 예산 — 설계 제1원칙

LLM은 **판단이 필요한 곳에만** 쓴다. 반복·계산·감시는 전부 Node 코드가 한다.

### 2.1 절감 레버 (효과 순)

| # | 레버 | 내용 | 효과 |
|---|------|------|------|
| 1 | **장중 LLM 0토큰** | 09:00~15:30 감시 루프는 순수 결정론 엔진. 하루 약 2,000틱을 LLM에 태우지 않는다 | 절감의 99% |
| 2 | **사전 정량 압축** | LLM에 넘기기 전 스크립트가 후보를 수백 종목 → 12~15종목으로 축소 | 입력 토큰 20배↓ |
| 3 | **지표만 전달** | 원시 캔들·재무 원문 금지. 스크립트가 계산한 숫자 요약(20~40줄)만 전달 | 입력 토큰 10배↓ |
| 4 | **재무 분석 캐시** | 종목당 `cache/fundamentals/<code>.json`, TTL 30일. 분기 실적 발표 시에만 무효화 | 재분석 대부분 제거 |
| 5 | **모델 등급 배분** | git·정산은 Haiku, 분석은 Sonnet, 최종 판단·설계만 Opus | 단가 최적화 |
| 6 | **JSON 전용 출력** | 에이전트 산출물은 구조화 JSON. 산문 설명 금지 | 출력 토큰 3~5배↓ |
| 7 | **에이전트 정의 경량화** | 정의 파일은 목표 2~5KB. 공용 스펙은 이 문서를 §참조 | 스폰당 고정비↓ |
| 8 | **일일 호출 상한** | `state/llm-budget.json`에 호출 카운트. 상한 초과 시 중단하고 사람에게 보고 | 폭주 방지 |
| 9 | **ponytail 개발 방식** | 코드를 쓰기 전 결정 사다리로 필요성 검증. 요청되지 않은 추상화·보일러플레이트 금지 | 생성 토큰 20%대↓ |

레버 9의 근거: [ponytail](https://github.com/DietrichGebert/ponytail) 벤치마크(FastAPI+React 12개 실과제)에서 LOC 54%↓, 토큰 22%↓, 비용 20%↓, 안전성 준수 100% 유지. 코드가 짧아지면 그 코드를 **읽고 수정하는 이후 모든 세션**의 입력 토큰도 함께 줄어들기 때문에 복리로 작용한다.

**단, 이 레버는 §9 안전장치에 적용되지 않는다.** 멱등성 가드·rate limiter·원자적 쓰기·입력 검증은 짧아서 가치 있는 코드가 아니라 있어서 가치 있는 코드다. 간결성을 이유로 이들을 줄이는 것은 절감이 아니라 손실 위험이다. `code-reviewer`도 이 구분을 지킨다.

### 2.2 일일 LLM 호출 예산

| 시각 | 에이전트 | 모델 | 호출 | 조건 |
|------|----------|------|------|------|
| 08:00 · 09:03 | **없음** — `scripts/premarket.mjs` 룰 파이프라인 | — | **0** | 매일. LLM을 부르지 않는다 |
| 08:0x (1단계 꼬리) | **없음** — `scripts/enrich-candidates.mjs` → `claude` CLI(Pro/Max 구독 로그인) | Sonnet 고정 | **0~1** | **옵트인**(`PREMARKET_LLM_PROVIDER=claude-cli` · 기본 꺼짐 · 운영 1대) · 자동 1단계 · 후보 ≥1 · 구독 양성 판정 통과 날만. **M1-S 섀도 — 계획 무반영**(후보 `M` · [스펙](archive/WORK-2026-10-19-m-llm-exclusion.md)) |
| 08:20 (메인 PC · 예약) | **없음** — `scripts/analysis/ai-pick.mjs` → `claude` CLI(Pro/Max 구독 로그인) | Sonnet 고정 | **0~2** | 후보 `HA` 기록 시험을 켠 PC 만(보통 1 · 실패한 날 2). **주문·계획 무반영**([스펙](WORK-2026-12-29-ha-ai-pick-record-spec.md)) — 아래 운영일 상한에 넣지 않는다 |
| 15:40 | `trade-strategist` | Opus | 0~1 | **국면 변경 or 룰 처리 불가 포지션이 있을 때만** |
| 사용자 요청 시 | `git-release-manager` | Haiku | 0~1 | **커밋·배포를 요청했을 때만**(운영규칙 6) |

**정상 운영일 상한: 2회이고, 아무 일도 없는 날은 0회다.** 장중 추가 호출은 원칙적으로 0. 예외는 §2.3.

> 🔒 **장전 LLM 0회는 룰화(2026-08-06 스펙 · [아카이브](archive/WORK-2026-08-06-rule-based-premarket.md))가 만든 상태이고, 2단계 분리(`AG`)가 그 파이프라인을 1단계/09:03 으로 나눴다(1단계는 BG-3 이후 08:00).** 정례 경로는 `market-indicators` → `decide-regime` → `screen-candidates` → `build-plan` → `apply-plan` **5개 Node 스크립트**이고 `claude`·`anthropic`·`agent` 참조가 0건이다. 예외는 후보 `M` 의 1단계 꼬리 하나다 — 옵트인일 때만 별도 스크립트(`enrich-candidates.mjs`)를 부르고, M1-S 에서는 그 결과가 계획에 닿지 않는다(2단계 알림 1줄뿐 · 정례 5스크립트의 참조는 여전히 0).
>
> **에이전트 4개(`market-regime-analyst`·`stock-screener`·`fundamental-analyst`·`trade-strategist`)는 정의 파일만 남아 있고 정례 호출이 없다** — 룰이 판정을 거부했거나 테마·맥락 판단이 필요할 때 **사용자가 수동 호출하는 에스컬레이션 경로**다(§2.3). 그 산출물도 `apply-plan` 의 검증 게이트를 그대로 지난다. 정의 파일은 **존재만으로 토큰을 쓰지 않는다**(스폰 시에만 비용이 든다). ⛔ 이 표를 근거로 에이전트 정의를 지우지 마라.
>
> ⚠️ **이 스펙의 실제 제약은 LLM 이 아니라 KIS 초당 호출 한도(§5.3)다.** 장전 룰 파이프라인은 하루 **약 205~295건**을 쓴다(1단계 약 183건(예산 정렬용 주문가능현금 1건 포함 · `CV`) + 재무 워밍 0~90건 + 2단계 ≤22건(일시 오류 재시도 시 실패 종목당 +1 · 정규장 세션 확인 `build-plan`·`apply-plan` 각 1건 — 조회 실패 재시도 시 각 +1 · 시세 조회 후보 0건이면 0 · `BA`) · 주문가능현금 일시 오류 시 `build-plan`·`apply-plan` 각 +1). **KIS 일시 장애일에만** 자동 1단계가 61초 간격으로 마감(2단계 발화 − 1회 편성 상한)까지 재시도해 **최악 +154건/일**(실패 시도 1회 ≤ 7건 × 22회 · `BH` · 정상일 +0)이다.
> 섹터 지도(§4.10)는 **KIS 0건**이다(`DK` · KRX Open API 로 교체 — DI 장중 ~10건/일 · DH 장후 1건/일 반납).

> **이 표는 예산 대상 호출만 담는다.** 개발 5역할(`trading-planner`·`trading-engineer`·`code-reviewer`·`dashboard-designer`·`git-release-manager`)이 개발 세션에서 쓰는 호출은 장전·장중 예산 합계에 들지 않는다 — `git-release-manager` 는 **장후 커밋·배포 호출만** 예산 대상이라 위 표에 있다(운영규칙 6 이 그것을 사용자 요청 시로 묶는다). **모델의 소유자는 `.claude/agents/<이름>.md` frontmatter 의 `model:` 하나다** — 이 문서에서 모델 값을 담는 곳은 **위 표의 `모델` 칸뿐이고**(예산 산정에 단가가 필요하다), 그 밖에는 사본을 만들지 마라(드리프트 원천이 된다).

### 2.3 장중 LLM 호출이 허용되는 유일한 경우

엔진이 **룰로 판정 불가한 이상 상황**을 만났을 때만, `state/escalation.json`에 사유를 쓰고 사람에게 텔레그램으로 알린다. 엔진이 스스로 에이전트를 부르지 않는다 — 사용자가 판단해 호출한다.

에스컬레이션 대상: 거래정지·VI 발동 반복, 주문 거부 3회 연속, 지수 -3% 이상 급락, KIS 인증 실패 지속.

---

## §3. 디렉토리 구조

```
Stock/
├── CLAUDE.md                     # 오케스트레이션 규칙 (얇게 유지)
├── docs/
│   ├── SystemDesign.md           # 배포·데이터·화면 SSOT (재설계 이후)
│   ├── ARCHITECTURE.md           # 이 문서 — 엔진 내부
│   └── archive/                  # 종결 스펙 (재설계 이전 전제 포함)
├── .env                          # 시크릿 (git 무시)
│
├── engine/                       # 장중 트레이딩 엔진 — LLM 0토큰
│   ├── daemon.mjs                # 메인 루프. 08:55 자동 START → 15:40 종료
│   ├── calendar.mjs              # 휴장일·장 시간·동시호가 구간 판정
│   ├── paths.mjs                 # STOCK_ROOT 결정 — 데이터 루트 단일 진입점 (단계 0)
│   ├── version.mjs               # DAEMON_VERSION (하트비트·버전 스큐 판정용)
│   ├── daemonPid.mjs             # pid 락 판독의 유일한 소유자 (데몬·재배치 양방향 락 · 남은 번호를 다른 프로그램이 쓰면 시작 시각으로 가려낸다 `GX`)
│   ├── accountLock.mjs           # 계좌 단위 데몬 잠금 (데이터 루트가 달라도 같은 계좌면 하나만)
│   ├── hostGuard.mjs             # 다른 PC 데몬 기동 차단 (부팅 시 원격 하트비트 판독 + claim · 계좌 잠금이 못 보는 PC 간 축)
│   ├── httpTimeout.mjs           # 아웃바운드 fetch 타임아웃 값 (새 fetch 는 반드시 이걸 쓴다)
│   ├── commands.mjs              # 명령 큐 소비 (원격 STOP · 단계 3)
│   ├── indicators.mjs            # 지표 계층 (⑤ §5)
│   ├── strategyRules.mjs         # 전략별 규칙 — 순수 상수·함수 (⑤ §7)
│   ├── intradayTrigger.mjs       # 장중 트리거 해석 (LW 전용 · 순수)
│   ├── pricing.mjs               # 호가 단위 산술
│   ├── marketPulseIntraday.mjs   # Market Pulse 장중 5분봉 수집
│   ├── sessionWatch.mjs          # 누적거래량 변화로 개장 판정 (AW · 순수 · 확인 CLI 가 쓴다)
│   ├── kis/
│   │   ├── auth.mjs              # 토큰 발급 + 파일 캐시 (§5.1)
│   │   ├── quote.mjs             # 현재가·캔들 조회
│   │   ├── order.mjs             # 매수·매도·정정취소 (§5.2)
│   │   ├── orderResv.mjs         # 예약주문 (후보 S 백스톱 전용 · 🧊 동결)
│   │   ├── balance.mjs           # 잔고·체결 조회
│   │   └── limiter.mjs           # 전역 rate limiter (§5.3) — 필수
│   ├── mirror/                   # Supabase push 전용 (단계 1) — 의존성 0, PostgREST 직접 · pull 은 sync/
│   │   ├── index.mjs             #   mark*() 동기 매핑 + 코얼레싱 드레인. 실패를 tick에 던지지 않는다
│   │   ├── rest.mjs              #   fetch 래퍼 (타임아웃·MirrorError)
│   │   ├── map.mjs               #   상태 → 행 매핑
│   │   ├── schema.mjs            #   마이그레이션 자동 적용 (version > 현재값만)
│   │   ├── candles.mjs           #   캔들 push — 일회성 경로 (정산)
│   │   ├── market-pulse.mjs      #   Market Pulse push — 일회성 경로
│   │   └── watchdog.mjs          #   클라우드 감시자 설정 주입 (AK TG2)
│   ├── sync/                     # 로컬 state ↔ Supabase 대조·동기화 판정 (후보 AU)
│   │   ├── decide.mjs            #   순수 판정 (AU-1)
│   │   └── base.mjs              #   state/sync-base.json 판독
│   ├── risk.mjs                  # 손절·익절·트레일링 판정 + 잔고 대조 (§6)
│   ├── executor.mjs              # 시그널 → 주문 실행 + 멱등성 보장
│   ├── summary.mjs               # 정산 집계
│   ├── notify/                   # telegram.mjs(봇 발송) · templates.mjs (§7)
│   └── state.mjs                 # 원자적 상태 read/write (§4.6)
│
├── scripts/                      # 에이전트가 호출하는 CLI — 토큰 절감 도구
│   ├── get-price.mjs             # 단건 현재가 (토큰은 engine/kis/auth.mjs)
│   ├── market-indicators.mjs     # 지수·이평·등락비율 → 국면 지표 JSON
│   ├── decide-regime.mjs         # 국면 판정 (룰 — LLM 0토큰)
│   ├── screen-candidates.mjs     # 정량 스크리닝 → 상위 N 후보
│   ├── build-plan.mjs            # 계획 생성 (룰)
│   ├── premarket.mjs             # 장전 브리핑 일괄 실행 (워크플로우 A 룰화)
│   ├── financial-snapshot.mjs    # KIS 재무비율 → 재무 원시지표
│   ├── apply-plan.mjs            # 계획 JSON 스키마 검증 후 저장
│   ├── rollover-lines.mjs        # 익일 손절·익절선 룰 기반 재배치 (§6.4)
│   ├── settle-day.mjs            # 장후 정산 → 스냅샷
│   ├── kis-master.mjs            # 종목마스터 갱신 (EU ① · 발동 조건 자체 판정)
│   ├── seed-strategies.mjs       # 로컬 전략·설정 시딩 (ensureLocalSeed)
│   ├── fetch-candles.mjs · fetch-market-pulse.mjs · track-signals.mjs   # 정산 부속 수집·채점
│   ├── market-open-probe.mjs     # 달력 휴장 평일 개장 확인 (AW-1 · §4.7)
│   ├── sync-state.mjs            # 로컬 ↔ Supabase 대조(--check)·동기화(--sync) (AU)
│   ├── backstop-probe.mjs        # 예약주문 실호출 프로브 (후보 S 전용)
│   ├── telegram-test.mjs         # 텔레그램 연동 점검
│   ├── supabase-selftest.mjs     # 미러 실연결 점검 (--read-only 지원)
│   └── test-*.mjs                # 오프라인 회귀 — gate·supabase-mirror·env-config 외
│
├── supabase/                     # 사용자별 프로젝트 스키마 (단계 1~2)
│   ├── 0000_bootstrap.sql        #   수동 1회 (PostgREST에 DDL이 없다)
│   └── migrations/00{01..19}_*.sql#  데몬이 자동 적용 (SystemDesign §8.1)
│
├── <STOCK_ROOT>/                 # ★ 런타임 데이터 — 설치 폴더 밖 (engine/paths.mjs가 결정)
│   ├── state/                    #   plan·positions·trades·regime·daily-risk·daemon-status
│   │                             #   *.dryrun.json은 실거래와 절대 공유하지 않는다 (§4.3)
│   ├── logs/daemon-YYYY-MM-DD.log
│   └── cache/fundamentals/<code>.json   # 재무 분석 캐시 (TTL 30일)
│
├── frontend/                     # Vercel 웹 — Supabase 읽기 전용 뷰어 (단계 2)
│   └── public/                   #   favicon·icons만. state/는 단계 2.5 S1에서 폐기했다 —
│                                 #   스냅샷은 데이터 루트 state/snapshot.json으로 옮겼다
│
├── shared/glossary.json          # 용어 사전 — GUI와 웹이 함께 읽는 단일 원본 (단계 2 S8b)
│
└── gui/                          # Electron 데스크톱 앱 — 데몬 제어·관측·로컬 설정
    ├── main/
    │   ├── index.ts              # 앱 진입 + 자동 트리거 타이머
    │   ├── daemonControl.ts      # spawn·하트비트·상태 판정
    │   ├── settings.ts           # 로컬 설정 UI 필드 정의·검증 (단계 0.5)
    │   ├── envFile.ts            # .env 원자적 read/write + 키 역할 검증
    │   ├── premarket.ts          # 장전 브리핑 트리거 IPC
    │   ├── postmarket.ts         # 장후 정산 자동 패스 (Y-5 · 15:50~22:00 창)
    │   ├── schedule.ts           # 아침·장후 타이머 판정
    │   ├── marketOpenProbe.ts    # 휴장 평일 개장 확인 타이머 (AW-1)
    │   ├── loginItem.ts          # PC 시작 시 실행 (AS · 설치본 전용)
    │   ├── childProc.ts · logSink.ts   # 배치 spawn · 출력 마스킹 보관 (AQ)
    │   ├── rollover.ts           # 익일 라인 재배치 IPC
    │   ├── strategyFile.ts · strategies.ts   # 전략 편집 (GUI 전용)
    │   ├── supabaseRead.ts · board.ts · candles.ts · fills.ts · signals.ts · dailyRisk.ts · marketPulse.ts · operatingRules.ts
    │   │                         #   웹과 같은 화면용 판독 (GUI ⊇ 웹)
    │   ├── qrOnboarding.ts       # 모바일 온보딩 QR
    │   ├── config.ts             # repoRoot 결정
    │   └── preload.ts            # contextBridge
    ├── renderer/                 # React UI
    ├── build/installer.nsh       # NSIS 커스텀 스크립트 (AS-2 · PC 시작 시 실행 체크박스·제거 시 정리)
    └── electron-builder.yml      # NSIS installer, win x64
```

**엔진과 에이전트의 경계**: `engine/`은 사람도 LLM도 개입 없이 돌아야 한다. `scripts/`는 LLM이 부르는 도구다. 이 경계를 흐리면 토큰 예산이 무너진다.

**데이터 루트는 설치 폴더 밖이다** (단계 0). NSIS 언인스톨러가 `$INSTDIR`을 지우므로 `state/`가 그 안에 있으면 업데이트 때 매매 이력이 사라진다. 경로 결정은 `engine/paths.mjs` 한 곳에만 있다 — 직접 `path.join(process.cwd(), 'state')` 같은 걸 새로 쓰지 않는다.

---

## §4. 상태 스키마

### 4.1 `state/regime.json` — 시장 국면

```json
{
  "asOfDate": "2026-07-28",
  "regime": "UPTREND",
  "confidence": 0.72,
  "evidence": ["KOSPI 20일선 상회 12일 연속", "등락비율 1.4", "외국인 5일 순매수"],
  "params": {
    "maxPositions": 5,
    "positionSizePct": 15,
    "stopLossPct": -4.0,
    "takeProfit1Pct": 6.0,
    "takeProfit2Pct": 12.0,
    "trailingStopPct": 3.0,
    "maxDailyLossPct": -5.0,
    "allowNewEntry": true
  }
}
```

`regime` 값: `UPTREND`(상승) · `CORRECTION`(조정) · `DOWNTREND`(하락) · `SIDEWAYS`(횡보)

**국면별 기본 파라미터** — 단계 4 이후로는 `state/strategies.json`(로컬 SSOT) + `strategies` 테이블(Supabase 미러)이 원천이다. 아래 표는 시딩된 초기값이고, GUI 전략 관리 화면에서 편집할 수 있다:

| 국면 | 최대 종목 | 종목당 비중 | 손절 | 1차 익절 | 2차 익절 | 트레일링 | 일일 손실 한도 | 신규진입 |
|------|-----------|-------------|------|----------|----------|-----------|----------------|----------|
| UPTREND | 5 | 15% | -4% | +6% | +12% | 3% | -5% | 허용 |
| SIDEWAYS | 3 | 10% | -3% | +4% | +8% | 2.25% | -5% | 허용 |
| CORRECTION | 2 | 8% | -2.5% | +3% | +6% | 1.875% | -5% | 신중 |
| DOWNTREND | 0 | 0% | -2% | +2% | — | — | — | **금지**(예외 1개 · 아래) |

**`params.maxPositions` 는 판정 원천이 아니다 — 원천은 `settings.<regime>_max_positions` 다 (후보 BY · R3b).** `build-plan` 빈 슬롯·`allocateCandidates`·`apply-plan` 후보 수·데몬 `evaluateEntry` 네 곳이 모두 그 값을 쓰고, 손상값은 상수(5/3/2)가 아니라 0(그 몫 신규 0)으로 본다. **국면 최대 종목 수는 전 보유를 센다**(후보 `EU` ② — 월간 보유 삭제로 몫이 하나가 됐다 · 잔여 코어 행도 센다). 몫의 정의는 `engine/state.mjs::positionBucket` 하나다(옛 행 판독용).

**★ 종목당 비중에는 상한 20% 가 걸려 있다 (후보 AC · 2026-09-13).** GUI 전략 편집(`gui/main/strategyFile.ts::MAX_POSITION_SIZE_PCT`)이 저장을 거부하고, 손편집·LLM 경로는 `scripts/apply-plan.mjs` 가 후보 예산(`budgetKRW > 기준자산 × 20%`)으로 잡아 **계획 전체를 exit 1** 로 거부한다. 어느 층도 값을 고치지 않는다(clamp 금지). 20 인 이유는 `max_positions` 최댓값 5 × 20% = 100% 이고 출하값(8~15)보다 엄격히 커서 동작 변화가 0 이기 때문이다. 포트폴리오 축(`regimeSatelliteCapKRW`·`exposure_pct`)은 **종목당 상한이 아니다** — `max_positions = 1` + 비중 100% 는 그 축을 전부 통과한다.

DOWNTREND에서는 신규 진입을 하지 않고 보유분 청산만 한다 — 예외는 **하락장 허용 목록(`engine/state.mjs::DOWNTREND_ELIGIBLE_KEYS` · 현재 `downtrend-rs-breakout` 1개)에 있고 하락장 매핑 `settings.downtrend_strategy_keys` 에 넣은 전략뿐**이다(`CN` · `CN-4` · 2026-10-20 사용자 승인 · 합계 정원 ≤ 2 · 노출 ≤ 20% · 일일 손실 −2% 바닥 · 하루 보유 = 익일 시가 청산 · 신규 설치 기본 매핑 `[]`). 국면 표(위 행 · `regime.json` `allowNewEntry:false`)는 그대로이고 예외는 **전략 축**에서 연다: `resolveActiveStrategies` 가 DOWNTREND 에서 매핑 배열을 순회해 허용 목록 ∩ 맵 존재 ∩ `active !== false` ∩ `allowed_regimes` 정확히 `['DOWNTREND']` 만 남기고(상한은 상수 `DOWNTREND_MAX_POSITIONS`·`DOWNTREND_EXPOSURE_PCT` · 목록 길이 무관), `apply-plan`(허용 목록)·`evaluateEntry`(`entryStrategyKeys` = 그 목록)·GUI 저장 경계·`0031` CHECK 가 다른 키를 막는다. 매핑 `[]` 은 정상 opt-out 이라 무경고이고 부재·손상은 경고 1건과 함께 진입 0 이다. 허용 키 행의 `active` 는 매핑의 거울이며 쓰는 곳은 GUI 매핑 저장 1곳이다(끄기 = `active:false` 먼저 · 켜기 = 매핑 먼저). 상세: [`CN` 스펙](archive/WORK-2026-10-20-cn-downtrend-rs-breakout.md) · [`CN-4` 스펙](archive/WORK-2026-10-20-cn4-downtrend-mapping.md). `trailingStopPct`는 시딩 시점에 `|stopLossPct| × 0.75`로 계산된 명시값이며 이후에는 컬럼 값이 유일한 진실이다(§③-2).

### 4.2 `state/plan-YYYY-MM-DD.json` — 당일 매매계획

```json
{
  "asOfDate": "2026-07-28",
  "regime": "UPTREND",
  "generatedAt": "2026-07-28T08:45:00+09:00",
  "cashKRW": 10000000,
  "candidates": [
    {
      "ticker": "005930",
      "name": "삼성전자",
      "market": "KOSPI",
      "conviction": "HIGH",
      "strategyTag": "HBM 수급 개선 + 20일선 돌파",
      "financialGrade": "A",
      "capitalBucket": "satellite",
      "strategyKey": "turtle-20d-breakout",
      "entry": {
        "mode": "BREAKOUT",
        "triggerPrice": 78500,
        "minPrice": 76900,
        "maxPrice": 79300,
        "splits": [
          { "seq": 1, "pctOfBudget": 60, "price": 78500 },
          { "seq": 2, "pctOfBudget": 40, "price": 79000 }
        ]
      },
      "budgetKRW": 1500000,
      "stopLoss":   { "price": 75400, "pct": -4.0 },
      "takeProfit": [
        { "seq": 1, "price": 83200, "pct": 6.0,  "sellPctOfPosition": 50 },
        { "seq": 2, "price": 87900, "pct": 12.0, "sellPctOfPosition": 50 }
      ],
      "trailingStop": { "activateAtPct": 6.0, "trailPct": 3.0 },
      "riskReward": 1.5,
      "rationale": "재무 A등급·부채비율 28%, 뉴스 긍정 68%, 반도체 업황 회복 초입",
      "indicators": { "prevHigh": 79100, "prevLow": 77200, "high20": 78500, "sma20": 76800 }
    }
  ],
  "cashCheck": {
    "checkedAt": "2026-07-28T08:45:12+09:00",
    "orderableCash": 99500000,
    "plannedCashKRW": 100000000,
    "requiredKRW": 98000000,
    "gatedKRW": 98000000,
    "scaleFactor": 1,
    "skipped": false
  },
  "capitalPlan": {
    "baseEquityKRW": 10000000,
    "regimeExposurePct": 60,
    "regimeSatelliteCapKRW": 6000000,
    "regimeMaxPositions": 5
  },
  "warnings": []
}
```

`entry.mode`: `MARKET_OPEN`(시초가) · `LIMIT_ON_DIP`(지정가 눌림목) · `BREAKOUT`(돌파 시 추격)

> **위 예시를 그대로 베끼지 마라 — 두 곳이 함수적으로 묶여 있다.** ① `entry.mode`는 `strategyKey`가 정한다(`engine/strategyRules.mjs`의 `entryMode` · 예시의 `turtle-20d-breakout`은 `BREAKOUT`이다). 임의로 고르는 값이 아니다. ② `indicators`는 **위에 보인 4개가 전부가 아니다** — 선발 지표 스냅샷을 통째로 싣는 **열린 집합**이고(아래 `candidates[].indicators` 절), 전략마다 읽는 키가 다르다.

`entry.minPrice`·`entry.maxPrice`: **둘 다 필수다** — `apply-plan.mjs`가 누락을 거부한다. 진입 가격의 창을 정한다: 하한 아래는 갭하락이라 손절선이 이미 진입가 위이고(진입 즉시 손절), 상한 위는 갭상승이라 익절폭이 깎인 자리에서 시작한다. 룰은 `minPrice = 기준가 × (1 + stopLossPct/200)`(내림) · `maxPrice = 기준가 × 1.01`(올림)로 잡는다. `risk.evaluateEntry`가 두 값을 모두 읽고, **없으면 그 검사만 건너뛴다** — 그래서 "채우지 않으면 조용히 상한 없이 도는" 상태가 생기지 않도록 계획 단계에서 필수로 막는다. `BREAKOUT`이면 `triggerPrice ≤ maxPrice`여야 한다(둘이 어긋나면 진입 조건과 상한이 동시에 성립하지 않아 **영원히 진입하지 않는다**).

`cashCheck`(선택): `apply-plan.mjs`가 KIS 주문가능현금과 예산 합계(`sum(budgetKRW)`)를 대조한 기록. 구속 조건은 `cashKRW`가 아니라 예산 합계다 — 실제로 나갈 돈이기 때문. 부족률 10% 이내면 각 후보 `budgetKRW`를 `scaleFactor`로 비례 축소하고, 초과하면 계획을 거부한다(exit 1). 통과 후 `cashKRW`는 항상 KIS 실측값이거나 `cashCheck.skipped === true`다. 조회 실패는 fail-closed(추측값으로 메우지 않는다). `--no-cash-check`는 탈출구.

`gatedKRW`는 축소 계수의 분모다 — `MARKET_OPEN` 후보는 장중 게이트가 시장가 슬리피지 여유(`MARKET_SLIPPAGE`)를 얹어 현금을 요구하므로 여기에도 같은 여유를 반영한다. 반영하지 않으면 축소된 계획의 마지막 후보가 게이트에 걸려 진입 자체를 못 한다. 후보가 0건(DOWNTREND)이면 KIS를 호출하지 않으므로 `{ requiredKRW: 0, skipped: true, reason: "no-candidates" }`로 남긴다(`cashKRW`가 실측값이 아님을 명시).

`screening`(선택 · **진단용 · `apply-plan` 미검증**): `build-plan.mjs`가 초안에 `{ inputs, accepted, skipped, reasons }`를 싣고 계획 파일에도 그대로 실린다. `reasons`는 거부한 게이트별 건수 `[{ code, label, count }]`(`count > 0`만 · 내림차순 · 동률은 `PLAN_SKIP_REASON` 선언 순서 · `Σcount === skipped`)이고, 유일한 소비자는 `premarket.mjs::formatScreeningFailure`(후보 전부 제외 시 실패 알림)다. `code`는 `trades.jsonl`의 `reason`과 **별개 열거형**이다(후보 AV). 룰 경로는 `apply-plan` 가격 sanity 와 같은 술어(`quoteLineViolations`)로 후보 단위 제외한다(`QUOTE_OUTSIDE_LINES` · `CS`) — 손으로 쓴 초안은 여전히 계획 전체 거부.

#### `capitalPlan` — 자본 배분 스냅샷 (**필수**)

소유자는 `apply-plan.mjs::validateCapitalPlan`이다. **없거나 객체가 아니면 계획을 저장하지 않는다** — 근거 없는 예산으로 주문을 내지 않는다. 금액 비교의 허용오차는 **±1원**(`KRW_TOL` · 백분율 나눗셈의 `floor` 때문). `baseEquityKRW`가 양수가 아니면 **그 자리에서 검증을 멈춘다**(뒤의 산식이 전부 기준자산을 분모로 써서 파생 오류만 쏟아진다).

**필드는 정확히 넷이다** (후보 `EU` ② R3-2 · Q1 ⓐ · 2026-12-09 — 월간 보유 삭제로 몫이 하나가 됐다). 원천 산식은 `build-plan.mjs::computeCapitalPlan` 1벌 · 목록은 세 곳이 함께 갖는다(여기 · `apply-plan.mjs::CAPITAL_PLAN_FIELDS` · `.claude/agents/trade-strategist.md` · `G-EU10` 이 드리프트를 잰다). **목록 밖 필드는 거부한다** — 옛 코어 계약(`corePct`·`satellitePct`·`unsetFallback`·`coreBudgetKRW`·`forcedRebalance` 등)을 믿고 쓴 손 초안·LLM 초안을 저장하지 않는다.

| 필드 | 필수 | 검증 |
|---|---|---|
| `baseEquityKRW` | 필수 | 유한 **양수**. 모든 산식의 분모 |
| `regimeExposurePct` | 필수 | **0~100 정수** · 국면 노출 상한 스냅샷(`settings.<regime>_exposure_pct`) |
| `regimeSatelliteCapKRW` | 필수 | 0 이상 · `floor(base × regimeExposurePct/100)`(±`KRW_TOL`) · 후보 예산 합계의 상한 |
| `regimeMaxPositions` | 필수 | **0~100 정수**. **후보 수**가 이 값을 넘으면 계획 거부 — **상한 100 을 반드시 건다**(`>= 0`만 보면 손편집된 `150`이 통과해 동시보유 상한이 사실상 해제된다) |

#### `warnings` — 편성 중 관측된 이상 (**필수 배열 · 없으면 `[]`**)

배열이 아니면 계획을 거부한다. 원소 shape은 `{ code, severity, message, at, tickers? }`.

- **`code`는 화이트리스트다 — 지금은 비어 있다**(`EU` ② · 옛 코드 7종은 전부 월간 보유 편성용이었다). 목록의 소유자는 `apply-plan.mjs::VALID_WARNING_CODES`이고 **새 code 는 스펙 개정 대상이다**(임의 추가는 계획 전체를 거부시킨다 — 그래서 지금은 원소가 하나라도 있으면 거부된다).
- `severity`: `block` · `warn` · `info`.
- `message`: 비어 있지 않은 문자열.
- `at`: **ISO 8601 UTC**(`2026-07-28T08:45:12Z` · `Z` 필수 · 파싱 가능해야 한다). 계획 안의 다른 시각 필드가 KST 오프셋인 것과 다르다.
- `tickers`: 넣었으면 비어 있지 않은 배열이어야 한다.

`severity: 'block'`이라고 해서 `apply-plan`이 계획을 막지는 않는다 — 경고는 **사용자 알림 축**이다. `block` 의 소비자(후보 Y-7 · code 가 아니라 severity 로 고른다): 2단계 완료 텔레그램(`premarket.mjs::stage2DoneLines`) · GUI 배너(`premarket:status.todayPlanBlocks`).

#### `candidates[].capitalBucket` — 예산 몫 (**필수**)

**`satellite` 하나뿐이다**(`EU` ② · `core` 후보·`coreRebalance`·`coreScoring` 이 실린 계획은 `validateCoreRemoved` 가 **전체** 거부한다 — 구 빌드·손 초안 방어). **누락을 통과시키지 않는다.** 빈 `takeProfit`은 **주도주 L1·EI 후보(`apply-plan` 판정 파일·신호 파일 대조 통과분)만 허용**한다(주간 교체 매도·15:00 매도가 청산을 대신한다 · DN-8 Q9 ⓐ · `riskReward` 면제도 같은 술어 `noTakeProfitAllowed`). 예산 합계는 `regimeSatelliteCapKRW`·`baseEquityKRW`를 넘지 못하고, 종목당 예산은 기준자산의 20%(`AC`)를 넘지 못한다.

#### `candidates[].strategyKey` — 전략 FK (**필수**)

비어 있지 않은 문자열이고 `state/strategies.json`의 키를 가리켜야 한다. **누락·미존재·`active === false`·그 국면 미허용은 계획 전체를 exit 1로 거부한다** — 후보 하나가 틀리면 그날 계획 전체가 사라진다.

#### `candidates[].indicators` — 선발 지표 스냅샷 (선택 · **미검증**)

`build-plan.mjs`가 선발 단계의 지표 블록을 **통째로** 싣는다. **닫힌 필드 목록이 아니다**(열린 집합 · 지표가 늘면 그대로 늘어난다). `apply-plan`은 이 블록을 **검증하지 않는다** — 표시·감사용이기 때문이다. 다만 **소비가 보장된 필드가 있고, 그것들은 계획 밖에서 읽힌다**:

- **장중 트리거** `engine/intradayTrigger.mjs` 가 `prevHigh`·`prevLow`를 읽어 LW 목표가(`open + (prevHigh − prevLow) × k`)를 재계산한다 — **장중 KIS 조회 0건**으로 돌기 위한 배선이다. 셋 중 하나라도 없으면 지어내지 않고 그날 그 종목을 제외한다. LW 계열의 계획 기준가는 2단계 `build-plan` 이 같은 산식(`strategyRules.mjs::lwTriggerAtOpen`)으로 당일 시가 기준 목표가를 잡는다(`CU`). 데몬 재판정과 `CT` 검사는 안전망이고 같은 시가에서 no-op 이다.
- **전략 배정** `engine/strategyRules.mjs::matchesCandidate` 가 각 전략의 `requiredIndicators`를 읽는다 — `prevVolume`·`volAvg20`(**볼린저 스퀴즈 돌파** `bollinger-squeeze-breakout` · `strategyRules.mjs:137`) · `sma5Prev`·`sma20Prev`(**골든크로스** `golden-cross-align` · t-2 기준 · `:187`) 등. ⚠️ 이 넷은 "변동성 돌파"(`volatility-breakout-lw`)의 것이 아니다 — 그 전략이 읽는 것은 `prevHigh`·`prevLow` **와 공통 모멘텀 7필드**(`MOMENTUM_INDICATORS` · `:35`)로 모두 9개다(`:118`).

즉 **검증되지 않는다는 것이 "안 쓰인다"는 뜻이 아니다.** 이 블록을 얇게 만들면 조용히 매매가 줄어든다(트리거 산출 불가 → 그날 제외 · 배정 조건 불충족 → 후보 0건).

> **이 계약은 세 곳이 함께 갖는다** — 코드(`scripts/apply-plan.mjs`) · `.claude/agents/trade-strategist.md` 프롬프트 · 이 문서. **한 곳만 고치면 LLM 경로의 계획이 통째로 거부된다.**

### 4.3 `state/positions.json` — 보유 포지션

> **드라이런은 `positions.dryrun.json`을 쓴다.** 코드에서 경로는 `state.positionsPath(dryRun)` 한 곳에서만 계산한다 — 각자 계산하면 한 곳을 빠뜨렸을 때 조용히 실거래 파일을 건드린다. 이 파일은 전체 rewrite 방식이라 `trades.jsonl`처럼 레코드 표식으로 섞을 수 없다(두 프로세스가 서로의 포지션을 날린다).
>
> **소비처는 넷이다:** `engine/daemon.mjs` · `scripts/rollover-lines.mjs` · `scripts/settle-day.mjs` — 그리고 **`trade-strategist` 에이전트**(장후 라인 재배치, 워크플로우 C-3). 앞의 셋은 헬퍼를 지나지만 **에이전트는 코드가 아니라 지침으로 통제된다** — 새 소비처를 만들 때 코드 밖 경로를 빠뜨리지 않는다.
>
> **미러는 실거래 파티션에서 이 세션이 가졌던 티커만 지운다(`BT`)** — 원격 전용 행의 삭제는 KIS 잔고로 중재하는 `sync-state` 만 한다.

```json
{
  "updatedAt": "2026-07-28T10:12:33+09:00",
  "positions": [
    {
      "ticker": "005930",
      "name": "삼성전자",
      "qty": 19,
      "avgPrice": 78500,
      "entryDate": "2026-07-28",
      "holdingDays": 1,
      "strategyTag": "HBM 수급 개선 + 20일선 돌파",
      "stopLoss":   { "price": 75400, "pct": -4.0, "rolledOver": false },
      "takeProfit": [
        { "seq": 1, "price": 83200, "sellPctOfPosition": 50, "filled": false },
        { "seq": 2, "price": 87900, "sellPctOfPosition": 50, "filled": false }
      ],
      "trailingStop": { "activateAtPct": 6.0, "trailPct": 3.0, "active": false, "peakPrice": null },
      "lastPrice": 79100,
      "lastPriceAt": "2026-07-28T06:31:05.000Z",
      "unrealizedPct": 0.76
    }
  ]
}
```

> **`lastPrice`·`lastPriceAt` 저장 주기 (후보 `BR`).** `lastPriceAt` 은 **그 종목의** 시세 관측 시각이다(파일 `updatedAt` 은 다른 종목 갱신으로도 전진한다). 데몬은 모든 쓰기를 `savePositions`(파일+미러 동반) 한 경로로 하고, 저장 시점은 셋이다 — ① 손절선·트레일링·주문·체결 등 **변경 시 즉시** · ② **가격만 바뀌었으면 ≤60초에 1회**(보유 패스 루프 밖 · 가격이 그대로면 쓰지 않는다 · `lastPriceAt` 이 오늘 것이 아니면 첫 패스에 채운다) · ③ **15:35~15:40 종가 패스 1회**(관측값 · 표시·폴백용 · `CLOSED` 이고 `CLOSING_PASS_START_HHMM` 이후 · 실패 시 30초 간격 최대 3회 · 판정·주문 없음 · 후보 `BR-2`). **장후 재배치의 종가는 오늘 D봉 `close`(캔들 파일 `updatedAt` 이 KST 오늘 15:35~16:00 일 때만 — 앞은 미확정 · 뒤는 애프터마켓 체결이 섞인다 · 아니면 `lastPrice` + 경고)다**(`engine/summary.mjs::closeOf`) — `settle-day` 스냅샷은 `lastPrice` 그대로이고 종가와 다르거나 D봉이 없으면 **경고만** 낸다.

> **`takeProfit[].filled` (후보 `DQ`).** `true` = 그 단계 매도가 KIS 에 **수락됐거나 미확정 pending 으로 등록됐다**(체결이 아니다) — 데몬은 전송이 성공한 뒤에만 기록하고, 억제·미전송·거부는 단계를 소비하지 않는다. 수락 뒤 체결 0 으로 끝나도(지정가 90초 취소 · 미확정 `RELEASED`) 되살리지 않는다.

> **`strategy_key` (후보 `CL` · snake_case — 계획 후보의 `strategyKey` 와 다른 필드다).** 진입 시 데몬이 계획 후보의 `strategyKey` 를 심는다 — **진입 당시 확정 · 이후 불변.** 전략 정원(`strategies.<key>.max_positions` = 그 전략 단기 매매 **동시 보유** 상한)의 보유 계수 원천이고, 계수·정원 판독은 `engine/state.mjs::strategyHeldCount`·`strategyCapacity` 하나씩이다(`build-plan` 배정 · 데몬 `evaluateEntry` · 1단계 정렬). 귀속 불명(문자열 아님 · 전략 맵에 없는 키)은 **모든 전략에 +1** 로 센다. 정원은 매수 게이트일 뿐 — 초과 보유를 팔지 않는다. ⚠️ `EU` ③ 이후 `core-monthly-factor` 는 로컬 전략 맵에 없으므로 잔여 코어 행은 귀속 불명(+1)으로 센다(잔여 0 확인 후 배포).

> **`capitalBucket: 'core'` 잔여 행 (후보 `EU` ② · 월간 보유 삭제).** 새로 만들어지지 않는다. 남은 행(옛 `coreGen` 필드 포함)은 판독만 하고 **단기 매매와 같은 규칙**을 받는다 — 손절 예외 없음 · 손절선을 지어내지 않음 · 재배치가 라인 부여 없이 통과시키고 무감시 청산 예약(`F` · `UNARMED_STOPLOSS` 익일 시가)이 회수한다 · 데몬 무감시 경보 · 부팅 시 `noticeResidualCore` 텔레그램 1건. 옛 지수형 설계(DN-3)는 [스펙](archive/WORK-2026-11-05-dn3-index-core-spec.md)·`git log` 가 소유한다.

> **`eiBasis`·`eiExitCheck` (후보 EI · 하락장 신고가 뒤 재눌림 `downtrend-second-pullback` 포지션만 · [스펙](WORK-2026-11-18-ei-downtrend-second-pullback-paper-spec.md) §12.5·§12.6).**
> - `eiBasis: { basisDate: "YYYY-MM-DD", closes19: [원 단위 종가 19개] } | null` — 15:00 20일선 판정의 기준(SMA20 = (Σ closes19 + 현재가) ÷ 20). 진입 시 데몬이 계획 후보 `ei.signalDate`·`ei.closes19`(apply-plan 이 신호 파일과 대조한 값)로 심고, 이후 바꾸는 곳은 **장후 재배치 EI 분기 하나**(오늘 종가를 넣고 가장 오래된 1개를 빼는 롤포워드 · `basisDate` = 오늘). 기준일 ≠ 직전 거래일·형식 위반·전일 종가 괴리 > 30% = 기준 없음(`null` · 15:00 은 보유 상한만 본다 · 손절은 그대로).
> - `eiExitCheck: { date, verdict, price, sma20 }` — 15:00~15:20 하루 1판정 래치(`verdict` ∈ `SELL_SMA20` · `SELL_MAX_HOLD` · `HOLD` · `NO_BASIS`). 데몬이 판정 직후 주문 **전에** 세운다(재시도 0 · 재기동해도 파일에서 승계). 장후 재배치가 같은 날 래치를 읽어 매도가 끝나지 않은 포지션을 `eodExit: { reason: 'BELOW_SMA20' | 'MAX_HOLDING_DAYS', scheduledAt: 'NEXT_OPEN' }` 으로 넘긴다(판정이 없던 날은 종가로 대체 판정 · `HOLD` 인 날은 종가 이탈로 예약하지 않는다). ⛔ 데몬은 EI 에 `eodExit` 을 쓰지 않는다(같은 날 재매도).
> - 둘 다 원격에는 `doc`(v22+)으로만 간다(컬럼 0).

### 4.4 `state/trades.jsonl` — 매매 로그 (한 줄 = 한 이벤트)

**주문과 체결이 섞인 append-only 로그다.** `event` 필드 유무로 구분한다 — 주문을 냈다고 체결된 것이 아니므로 두 레코드가 별개로 쌓인다.

**주문 이벤트** (`event` 없음). 주문 전송 직후 기록:

```json
{"ts":"2026-07-28T00:03:11.482Z","ticker":"005930","side":"buy","qty":19,"price":78500,"reason":"PLAN_ENTRY_1","strategyTag":"HBM 수급 개선 + 20일선 돌파","orderId":"0000123456","notified":true}
```

**체결 이벤트** (`event: "FILL_CONFIRMED"`). 주문이 종료될 때 기록:

```json
{"ts":"2026-07-28T00:03:19.115Z","ticker":"005930","orderId":"0000123456","event":"FILL_CONFIRMED","side":"buy","filledQty":19,"remainingQty":19,"avgFillPrice":78450,"avgPrice":78450,"realizedPnl":0,"dryRun":false}
```

- **`ts`는 UTC ISO다**(`new Date().toISOString()`). KST가 아니다 — 09:00 KST가 00:00 UTC이므로 **문자열을 그대로 잘라 날짜·시각을 얻으면 안 된다.** 그렇게 하면 PRE_AUCTION(08:30~09:00 KST) 체결이 전일로 잡혀 당일 집계에서 통째로 빠진다. 날짜 비교와 표기는 `kstParts(new Date(ts))`를 거친다.
- `side`는 **소문자**(`buy`/`sell`)로 관통한다. 정규화 지점을 따로 두지 않으므로 새 경로도 소문자로 쓴다.
- 체결 레코드에는 `reason`·`strategyTag`가 없다. 필요하면 **`orderId`로 주문 이벤트와 조인**한다. 어제 주문이 오늘 체결될 수 있으므로 조인 원천은 당일분이 아니라 로그 전체다. 단 ODNO는 주문일자 단위로만 유일하므로 `ticker`가 일치할 때만 조인을 채택한다.
- **`FILL_CONFIRMED`는 "체결"이 아니라 "주문 종료"를 뜻한다.** 취소도 종료 사유라 `filledQty: 0`인 레코드가 남는다(`applyPendingFill`: `canceled`면 체결량 0이어도 `closed`). 데몬이 30초 만기 주문을 상시 취소하므로 흔하다. **체결 건수를 세거나 체결 내역을 표기할 때는 `filledQty > 0`으로 걸러야 한다.**
- **`dryRun`은 집계 경계다.** 드라이런 레코드는 실거래 집계에 섞이지 않는다. 소비자(`daemon.restoreRealizedToday`, `settle-day`)는 자신의 `--dry-run` 플래그와 `!!t.dryRun === DRY_RUN`으로 대조해 한쪽만 읽는다. 같은 식을 쓰는 것은 **필요조건일 뿐이다** — 두 집계의 나머지 필터는 다르고(`settle-day`만 `side === 'sell'`·`filledQty > 0`을 본다), 합계가 일치하는 것은 매수의 `realizedPnl`이 `0`이고 취소의 기여분도 `0`이라는 별도 사실에 기댄다. **어느 한쪽에 조건을 더할 때 이 등식이 깨지지 않는지 확인해야 한다.** (`TRADING_MODE`와는 **별개 축**이다 — `paper`여도 실제 모의주문이 나가므로 `dryRun`은 `false`다.)
- **`confirmedBy`(선택 · 후보 BO).** 체결 조회 상세 행(`output1`)이 없어 대체 경로로 확정된 `FILL_CONFIRMED` 에만 붙는다 — `"ccld-summary"`(종목·방향·주문일 체결 요약 `output2`) · `"balance-delta"`(잔고 `hldg_qty` 증분). 부재 = 상세 행으로 확정. `balance-delta` 매도는 체결가를 모를 수 있어 `realizedPnl: null`(아래 ①)이 된다. 미러는 명시 매핑이라 원격에 가지 않는다.
- **`submittedAt`(후보 GW · GY 부터 모든 `FILL_CONFIRMED` 에).** 그 주문의 제출 시각. 옛 줄에는 없을 수 있다(그때는 `ts` 로 본다). 두 곳에 쓴다 — ① 앞 체결의 "같은 날" 은 확정한 날이 아니라 이 날짜다(KIS 합계가 주문일로 센다) ② 확정 줄을 적은 뒤 보유를 저장하기 전에 꺼지면 같은 주문의 줄이 두 개 남는데, 둘을 하나로 세는 열쇠다(§6.2 `executor.mjs::bookedFills`). ⛔ 실현손익·정산의 날짜는 `ts` 다.
- `realizedPnl`이 `null`인 경우는 둘이다: **① 체결가 미확인**(체결은 됐으나 가격이 안 넘어옴) **② 취소**(위 항목). ①은 낙관치로 메우지 않고 집계에서 제외한 뒤 건수만 표기한다(§7.3). ②는 애초에 체결이 아니므로 `filledQty`로 먼저 걸러낸다.

- **판독 불가 줄(후보 BN).** 쓰기는 줄 단위 원자성이 없어 크래시 뒤 잘린 꼬리가 남을 수 있다. **데몬**(기동 · 기준 자산 지연 확정 · 미확정 주문 확정 §6.2)은 `state.mjs::readJSONLTolerant` 로 읽어 **깨진 줄에서 멈추지 않는다** — 그 줄이 오늘 것일 수 있으면(파일 mtime 과 파일상 뒤 행의 KST 날짜로 과거를 증명하지 못하면) **그날 신규 진입만 동결**(M4)하고, 과거로 증명되면 경고만(M5) 보낸다. 과거 판정은 `state/trades-damage.json`(줄 번호 + sha256)으로 같은 날 재기동이 승계한다. 기동 시 마지막 바이트가 `\n` 이 아니면 `\n` 1바이트만 덧붙인다(다음 레코드가 잘린 줄에 붙어 함께 유실되는 것을 막는다) — **그 밖에 파일은 고치지 않는다**(원문 보존 · 사람이 고친다). `readJSONL`(settle-day 등)은 **여전히 던진다** — 조용히 건너뛰면 정산이 표시 없이 과소 집계된다.

`reason` 값: `PLAN_ENTRY_1|2` · `STOP_LOSS` · `TAKE_PROFIT_1|2` · `TRAILING_STOP` · `DAILY_LOSS_LIQUIDATE` · `EOD_LIQUIDATE` · `REGIME_EXIT` · `CORE_REBALANCE`(옛 행 전용 — `EU` ② 로 `REASON` 상수에서 빠졌고 새로 쓰이지 않는다 · 라벨은 `REASON_KO` 에 남는다) · `AFTERNOON_EXIT`(후보 EI — 하락장 신고가 뒤 재눌림 전략 **전용** 15:00 판정 시장가 매도 · 하위 사유는 알림 라벨 `afternoonExitLabel` 만 · ⛔ 다른 전략이 쓰게 하지 마라). `reason` 은 **발동한 메커니즘**의 축이다 — 손익 결과는 `realizedPnl` 이 소유한다. 손절선이 평단 위로 올라간 뒤 발동한 이익 청산도 `STOP_LOSS` 로 기록된다(후보 AB 판정).

### 4.5 `daemon-status.json` — 데몬 하트비트 (GUI 관측 전용)

```json
{
  "pid": 12345,
  "dryRun": true,
  "mode": "paper",
  "startedAt": "2026-08-05T08:50:02.001Z",
  "lastTickAt": "2026-08-05T10:12:30.417Z"
}
```

- **쓰기 주체는 `engine/daemon.mjs` 단독.** 기동 시 1회 + 틱 루프마다(5초). 로컬 제어 서버는 이 파일을 **읽기만** 한다.
- **어떤 판정에도 입력되지 않는다.** `risk.mjs`·`rollover-lines`·`settle-day` 어느 것도 읽지 않는다. 순전히 관측용이다.
- **쓰기 실패는 삼킨다**(로그만). 하트비트 실패가 틱을 중단시키면 관측이 감시를 죽인다.
- **드라이런/실거래로 파일을 가르지 않는다.** `daemon.pid` 공유로 두 모드는 동시 실행이 불가능하고(E-2), 하나여야 장후에 "오늘 어느 모드로 돌았나"를 읽어 정산 명령을 안내할 수 있다.
- **종료 시 삭제하지 않는다.** 위 장후 안내가 종료 후에 필요하다.
- 소비 측은 `pid`가 실제 실행 중인 pid와 **일치할 때만 신뢰한다.** 불일치하면 모드 불명(`null`)으로 다룬다 — 죽은 데몬의 stale 하트비트를 현재 프로세스의 모드로 오인하면 안 된다.

### 4.6 상태 쓰기 규칙 — 원자성

모든 상태 쓰기는 **임시파일 → rename** 방식이다. 데몬이 중간에 죽어도 파일이 반쪽으로 남지 않아야 한다. `trades.jsonl`만 append 허용.

```js
// engine/state.mjs 패턴
writeFileSync(path + '.tmp', JSON.stringify(data, null, 2))
renameSync(path + '.tmp', path)   // 같은 볼륨에서 원자적
```

### 4.7 `state/market-open-probe-YYYY-MM-DD.json` — 달력 오판 확인 기록 (후보 `AW-1`)

```json
{
  "date": "2026-09-25",
  "checkedAt": "2026-09-25T01:18:13.420Z",
  "ticker": "005930",
  "verdict": "CLOSED",
  "volume1": 20864376,
  "volume2": 20864376,
  "intervalMs": 120000,
  "error": null
}
```

- **쓰기 주체는 `scripts/market-open-probe.mjs` 단독**(GUI 가 달력 휴장 평일 정규장 개시~2단계 시각 사이에 하루 1회 spawn). 판정은 `engine/sessionWatch.mjs::volumeVerdict` — 누적거래량 **증가 = `OPEN` · 동일 = `CLOSED` · 감소/결측/조회 실패 = `UNKNOWN`**. `NOT_IN_SESSION`·`SKIPPED_DAEMON` 은 KIS 를 부르지 않고 **기록도 남기지 않는다**(마커만).
- **소비자는 GUI 하나** — `verdict === 'OPEN'` 이고 `date` 가 오늘이면 `process.env.<MARKET_OPEN_OVERRIDE_ENV>` 를 오늘로 심는다(재시작 재수화). 그 뒤 `isTradingDay` 가 그날 하루만 개장으로 답하고 GUI 가 띄우는 자식은 env 상속으로 따라온다.
- **부재 = 오버라이드 없음**(마이그레이션 불필요). 드라이런 파티션 없음(시장 사실). 파일이 있으면 그날 다시 확인하지 않는다(`already-done`).
- ⛔ `engine/calendar.mjs` 는 이 파일을 읽지 않는다 — 달력 판정이 파일 I/O 에 흔들리면 안 된다.

### 4.8 `state/sync-base.json` — 동기화 기준 해시 (후보 `AU-2`)

마지막으로 로컬·원격이 일치했던 `settings`·`strategies` 투영의 해시(3방향 판정의 기준). **쓰기는 `scripts/sync-state.mjs` 의 동기화 성공 뒤 하나**, 판독은 `engine/sync/base.mjs` 하나(데몬 부팅 설정 push 게이트도 이것을 쓴다). 부재·판독 실패 = 기준 없음(첫 대면 절차). 상세 규칙은 [`AU` 스펙](WORK-2026-09-25-au-bidirectional-sync.md)이 소유한다.

### 4.9 `state/premarket-enrich-YYYY-MM-DD.json` — 장전 LLM 섀도 관측 기록 (후보 `M` · M1-S)

1단계 꼬리가 옵트인일 때 남기는 관측 기록(R4·R4-S). **계획에 반영하지 않는다** — 판독은 `scripts/premarket.mjs::readShadowEnrich` 1곳이고 2단계 완료 알림에 `🔍 LLM 섀도(미반영)` 1줄을 싣는 데만 쓴다(`build-plan`·`apply-plan`·`engine/` 판독 0 · `G-LX20`). 쓰기는 `scripts/enrich-candidates.mjs` 하나(원자적 · 모든 결말에서 1회). **부재 = 미실행**(제공자 꺼짐·수동 실행·DOWNTREND·후보 0). 필드는 [스펙](archive/WORK-2026-10-19-m-llm-exclusion.md) R4·R4-S 가 소유한다 — 자격·이메일·응답 본문·stderr 는 어떤 필드에도 없다.

### 4.10 `state/sector-map.json` — 섹터 지도 (후보 `DH`·`DI`·`DK` · 표시 전용)

GUI·웹 "섹터" 탭이 읽는 KOSPI100 업종 트리맵 + KOSPI 업종 지수 띠(`schema: 1` · 단일 파일 · 매일 덮어씀 · 이력 없음 · 드라이런 축 없음). **하루 1장 · 전 거래일 지도 · 원천 KRX Open API**(`DK` · [스펙](WORK-2026-11-03-dk-krx-sector-map.md) §4). 쓰기 주체 = `scripts/sector-map.mjs::runSectorMapKrx` 1곳(인자 없는 CLI · GUI 아침 트리거가 spawn · 원자적 `writeJSON` 1지점 `writeSectorDoc`). 대상일 = KST 오늘 이전 마지막 거래일 · KRX `sto/stk_bydd_trd` + `idx/kospi_dd_trd` 각 1건(인증키 `KRX_API_KEY` 는 **헤더 `AUTH_KEY` 로만** · URL·응답 본문·키를 로그·파일에 싣지 않는다 · 원천 응답 저장 0) · 두 응답이 다 있어야 쓴다(0행 = 미게시 · 기준일 불일치 = 폐기 · 실패 = 직전 지도 유지). 값(종가 `TDD_CLSPRC` · 등락률 `FLUC_RT` · 칸 크기 `MKTCAP` · 업종 지수 등락률·거래대금)은 **KRX 그대로**(재계산·혼합 금지) · 종목마스터(`cache/master/kospi_code.mst.zip` · 읽기만)는 KOSPI100 소속·업종 코드·KOSPI200 섹터만 맡는다(KRX Open API 에 업종분류·구성종목 서비스가 없다). 업종 띠 = `KRX_SECTORS` 24칸(KRX `IDX_NM` 정확 일치 · 금융·제조 포함). 필드: `phase: 'CLOSE'` · `asOfDate`(= 대상일) · `source.provider: 'KRX'` · `closeReason` 에 `KRX_NO_VALUE` · 경고 `NOT_IN_KRX`·`NO_SIZE`·`KRX_NO_VALUE`·`BAND_MISSING`·`MASTER_OLD`·`TICKER_FORMAT`. 판독은 `gui/main/sectorMap.ts`(로컬) + 데몬의 웹 전파 `markSectorMapIfChanged`(mtime·키 변경 시에만 `sector_map` 미러로 · `DI-2`). **매매 경로(`engine/`·`build-plan`·`apply-plan` 등)는 0줄 읽는다 · `sector-map.mjs` 를 import 하는 파일 0**(`G-DK8`).
옛 문서의 `phase` `EARLY`·`JUST_CLOSED`·`priceAt`·`NOT_LIVE`(DI 장중 2장)는 더 이상 생기지 않는다 — 화면은 전환기에 남은 문서를 위해 그 표기를 계속 읽는다.

### 4.11 주도주 L1 원천·판정 — `cache/krx-daily/` · `cache/leader-l1/` · `state/leader-l1-alerts.json` (DN-8 · [스펙](WORK-2026-11-09-dn8-leader-paper-spec.md) R2·R4·R11)

- `cache/krx-daily/{KOSPI|KOSDAQ}-YYYYMMDD.json` — KRX 일별매매(`sto/stk_bydd_trd`·`sto/ksq_bydd_trd`) 행을 백테스트 `raw-ext` 와 같은 12필드 배열로 저장(`[코드, 이름, 시, 고, 저, 종, 거래량, 거래대금, 시총, 상장주식수, 등락률, 대비]` · `krxNum` · 판독 불가 = `null`). 쓰기 주체 = `scripts/leader-l1.mjs` 1곳(원자적). 직전 거래일부터 비어 있지 않은 316일을 갭만 채운다(첫 백필 ≈632호출 · 이후 거래일당 2호출 · KIS 0). 검증 = 전 행 `BAS_DD` 일치 · 행 수 하한(KOSPI 700 · KOSDAQ `KRX_MIN_ROWS_KOSDAQ`) · 중복 코드 0 — 어기면 저장하지 않는다. 두 시장 모두 0행 = KRX 휴장 `[]`(직전 거래일은 미게시로 보고 저장하지 않는다). 창보다 20거래일 넘게 오래된 파일은 지운다. ⛔ 커밋·원격 업로드 금지(KRX 약관 · 미러 대상 아님).
- `cache/leader-l1/judgment-<체결일>.json` — 주간 판정(`version: 1` · `rule: 'DN6_L1'` · `judgedOn`·`basisDate`(= 판정일 직전 거래일 · Q10 ⓐ)·`effectiveDate` · `leadOn` · `lead{D,median,sectors,reason}` · `top[5]{rank,ticker,name,market,ratio,closeJ,atr20}`). 판정 순수 함수 원천 = `engine/leaderL1.mjs` 1벌 · 형식 검사 = `checkJudgment` 1벌(재배치·계획·마지막 게이트 공용). 시장 사실이라 드라이런 축 없음 · 옛 파일은 지우지 않는다(관찰 원천). 부분 원천이면 쓰지 않는다.
- `state/leader-l1-alerts.json` — 중단 기준(R11) 알림 래치(`cumLossAlertedOn` · `monthlyAlertedFor`) · 없으면 빈 것 · 알림만(자동 중단 없음).

### 4.12 하락장 신고가 뒤 재눌림 신호 — `cache/ei-signal/signal-<체결일>.json` (후보 EI · [스펙](WORK-2026-11-18-ei-downtrend-second-pullback-paper-spec.md) §12.1~§12.4)

- 쓰기 주체 = `scripts/ei-signal.mjs` 1곳(원자적 · 같은 값이면 재쓰기 생략). `premarket.mjs::runStage2` 가 **2단계 머리(09:03 · `build-plan` 앞)** 에서 하락장 ∧ 하락장 매핑 활성 목록에 EI 가 있는 날만 부른다 — KRX 일별매매가 익일 아침 게시라 장후에는 J(직전 거래일) 자료가 없다(⛔ 장후 판정으로 옮기지 마라 · 하루 당기면 미검증 변형).
- 원천 = §4.11 `cache/krx-daily/`(J 하루치가 없을 때만 `leader-l1.mjs::fetchSnapshotDay` 가 2호출로 채워 캐시에 저장 · 그날 장후 `leader-l1` 은 다시 받지 않는다 · KIS 0). 창 = J 로 끝나는 비어 있지 않은 90일 — 하루라도 없으면 파일을 쓰지 않는다(그날 EI 입력 0 · 재시도·폴백 없음).
- 형식: `version: 1` · `rule: 'EH1_SECOND_PULLBACK'` · `signalDate`(J) · `effectiveDate`(오늘) · `picks[0~5]{rank,ticker,name,market,atr20,closeJ,closes19[19]}`(시총 상위 100 순서 · 원 단위 J 축척) · `universeSize`. 판정 순수 함수 원천 = `engine/secondPullback.mjs::judgeEi` · 형식 검사 = `checkEiSignal` 1벌(`build-plan` 입력 · `apply-plan` 대조 공용 — 대조 위반은 계획 전체 거부 · 빈 익절 면제의 근거). 시장 사실이라 드라이런 축 없음 · ⛔ 커밋·원격 업로드 금지(KRX 약관).

### 4.13 하락장 투매일 반등 신호 — `cache/panic-signal/signal-<체결일>.json` (후보 FT-E · [스펙](WORK-2026-12-14-ft-downtrend-panic-rebound-spec.md) §12.1~§12.4)

- 쓰기 주체 = `scripts/panic-signal.mjs` 1곳(원자적 · 같은 값이면 재쓰기 생략). `premarket.mjs::runStage2` 가 **2단계 머리(09:03 · EI 신호 뒤 · `build-plan` 앞)** 에서 하락장 ∧ 하락장 매핑 활성 목록에 투매 키가 있는 날만 부른다(⛔ 장후 판정으로 옮기지 마라 — §4.12 와 같은 이유).
- 원천 = §4.11 `cache/krx-daily/`(J 하루치는 EI·투매 중 먼저 부른 쪽만 받는다 · KIS 0). 창 = J 로 끝나는 비어 있지 않은 20일 — 하루라도 없으면 파일을 쓰지 않는다(그날 투매 입력 0 · 재시도·폴백 없음). **투매가 아닌 날(`triggered:false`)도 쓴다** — 그날 B 가 관측 대장의 원천이다.
- 형식: `version: 1` · `rule: 'FT_PANIC_REBOUND'` · `signalDate`(J) · `effectiveDate`(오늘) · `universeSize`(≤ 200) · `computable`(≥ 150) · `below` · `ratio`(= below / computable) · `triggered`(= ratio ≥ 0.20) · `picks[0~5]{rank,ticker,name,market,z,closeJ}`(z 오름차순 · 비트리거 `[]`) · `generatedAt`. 판정 순수 함수 원천 = `engine/panicRebound.mjs::judgePanic` · 형식 검사 = `checkPanicSignal` 1벌.
- 대조 소비자 2 — `build-plan`(투매 입력 · `triggered:true` 만 · 이 전략 보유 중이면 파일을 읽지 않고 입력 0) · `apply-plan`(투매 후보 대조 · 위반·`triggered:false` 파일 = 계획 전체 거부 · 빈 익절 면제의 근거). 포지션 필드 신설 없음(§4.3 변경 0). 시장 사실이라 드라이런 축 없음 · ⛔ 커밋·원격 업로드 금지(KRX 약관).

---

## §5. KIS Open API

### 5.1 인증

- `POST /oauth2/tokenP` — `grant_type=client_credentials` + appkey/appsecret
- 토큰 유효 24h, **발급은 1분당 1회 제한**(초과 시 `EGW00133`)
- 파일 캐시 필수: `tmpdir()/kis-token-cache.json`, 권한 0600, 만료 60초 전 갱신
- 토큰 캐시·발급은 `engine/kis/auth.mjs` 가 유일한 구현이다(`scripts/get-price.mjs` 포함 전부 이것을 쓴다 · 사본 금지 · 후보 GJ)
- 토큰 무효 응답(`msg_cd` = `EGW00121` 무효 · `EGW00123` 만료 · HTTP 상태 무관)이면 `noteTokenFailure` 가 **그 토큰일 때만** 캐시 항목을 지운다 → **다음 `getToken`** 이 재발급한다. **원 요청은 재시도하지 않는다**(주문 POST 재전송 금지). 같은 토큰의 폐기는 프로세스당 1회(래치) · 조회 경로는 그 오류에 `transient` 를 단다
- 데몬은 이 사건을 텔레그램으로 **데몬 프로세스당 하루 1건** 알린다(`daemon.mjs::noticeTokenInvalid` · 토큰 문자열 미적재). 스크립트는 로그만 남긴다

### 5.2 주요 엔드포인트

| 기능 | 경로 | tr_id (모의) | tr_id (실전) |
|------|------|--------------|--------------|
| 국내 현재가 | `/uapi/domestic-stock/v1/quotations/inquire-price` | `FHKST01010100` | 동일 |
| 일/주/월봉 | `/uapi/domestic-stock/v1/quotations/inquire-daily-itemchartprice` | `FHKST03010100` | 동일 |
| **현금 매수** | `/uapi/domestic-stock/v1/trading/order-cash` | `VTTC0012U` | `TTTC0012U` |
| **현금 매도** | `/uapi/domestic-stock/v1/trading/order-cash` | `VTTC0011U` | `TTTC0011U` |
| 주문 정정·취소 | `/uapi/domestic-stock/v1/trading/order-rvsecncl` | `VTTC0013U` | `TTTC0013U` |
| 잔고 조회 | `/uapi/domestic-stock/v1/trading/inquire-balance` | `VTTC8434R` | `TTTC8434R` |
| 주문 체결 조회 | `/uapi/domestic-stock/v1/trading/inquire-daily-ccld` | `VTTC0081R` | `TTTC0081R` |
| 매수가능(주문가능현금) 조회 | `/uapi/domestic-stock/v1/trading/inquire-psbl-order` | `VTTC8908R` | `TTTC8908R` |

구 TR(`0802U`·`0801U`·`0803U`·`8001R`)은 공식 문서상 사전고지 없이 막힐 수 있어 2026-12 GK 로 이관했다 · 구 TR 폴백 없음 · 주문·취소 바디 `EXCG_ID_DVSN_CD='KRX'`(체결 조회 쿼리에는 넣지 않는다).

`inquire-balance`는 한 번에 **실전 50건·모의 20건**까지만 돌려주고 나머지는 연속조회다. 규약(2026-08-04 실측 + KIS 공식 예제 `examples_llm/domestic_stock/inquire_balance`): 요청 헤더 `tr_cont`는 최초 공백·다음 페이지부터 `'N'`, 응답 헤더 `tr_cont`가 `'F'`/`'M'`이면 다음 페이지가 있고 `'D'`/`'E'`면 마지막이다(모의계좌 단일 페이지 실측값 `'E'`). 다음 요청의 `CTX_AREA_FK100`/`CTX_AREA_NK100`은 **응답 본문의 동명 필드**(100자 공백 패딩)를 그대로 되돌려준다. `getBalance`는 페이지마다 limiter를 지나고 **상한 5페이지를 넘으면 throw한다** — 잘린 목록으로 잔고 대조(§9-8)를 하면 다음 페이지의 종목이 유령 포지션으로 오분류된다.

`inquire-daily-ccld`(체결 조회)는 한 번에 **실전 100건·모의 15건**이고 연속조회 규약은 잔고와 같다(공식 예제 `examples_llm/domestic_stock/inquire_daily_ccld`). `getExecutions`만 페이지마다 limiter를 지나며 연속조회하고, **상한 5페이지에 닿으면 throw하지 않고 부분 반환한다** — 원주문 행이 수집되지 않은 취소 행(고아)만 빼고 `truncated` 표식을 붙인다(취소 행만 보이면 부분체결 주문이 체결 0으로 거짓 확정되므로 · 원주문 행이 없으면 BO 대체 확정으로 간다 · 후보 `BQ`). 요약(`getExecutionSummary`)은 첫 페이지 1회다.

`inquire-psbl-order`의 `output.ord_psbl_cash`는 **계좌 단위 값**이다(2026-07-29 실측: 종목·주문구분·주문단가를 바꿔도 동일). API가 `PDNO`를 요구하므로 계좌 단위 조회는 `PDNO=005930` · `ORD_DVSN=01` · `ORD_UNPR=0` 고정 규약을 쓴다. `max_buy_qty`는 종목·가격에 종속되므로 이 용도로 쓰지 않는다. 실패 응답에는 `output`이 통째로 없으므로 **필드 부재를 0으로 대체하면 안 된다**(모든 매수가 조용히 막힌다).

주문 body 필수 필드:

```json
{
  "CANO": "50123456",        // 계좌 앞 8자리
  "ACNT_PRDT_CD": "01",      // 계좌 뒤 2자리
  "PDNO": "005930",          // 종목코드
  "ORD_DVSN": "00",          // 00=지정가, 01=시장가
  "ORD_QTY": "19",
  "ORD_UNPR": "78500"        // 시장가면 "0"
}
```

> **구현 시 반드시 KIS 공식 문서로 tr_id를 재확인한다.** 모의/실전 접두사(`V`/`T`)를 잘못 쓰면 주문이 거부된다. 공식 예제: https://github.com/koreainvestment/open-trading-api

### 5.3 Rate limit — 설계상 가장 중요한 제약

- **모의투자 계좌는 실전보다 호출 한도가 낮다**(실전 약 초당 20건, 모의는 그보다 낮음). 한도를 넘기면 조회가 실패해 손절 감시에 구멍이 생긴다.
- 따라서 `engine/kis/limiter.mjs`에 **전역 토큰버킷 rate limiter를 두고 모든 KIS 호출을 통과시킨다.** 기본값은 **초당 0.8건(1,250ms 간격)**이며 `.env`(`KIS_RATE_LIMIT_PER_SEC`)로 조정한다.
- **초당 2건은 모의계좌에서 동작하지 않는다.** 2026-07-29 실측(`inquire-price` + `inquire-psbl-order` 연속 호출): 2건/초 → 6/12 실패, 1.5건/초 → 4/12 실패, 1건/초 → 연속 24건은 통과했으나 데몬 구동 중 간헐 실패, 0.8건/초 → 0/30 실패. 실패는 전부 `EGW00201`(HTTP 500, `output` 없음). 모의계좌의 실효 한도는 **초당 1건**이고 1,000ms 간격은 경계값이라 20% 여유가 필요하다. 초당 2건으로 두면 **시세 조회의 절반이 조용히 실패해 손절 감시에 구멍이 난다.**
- 폴링 예산 검산: 보유 5종목 × 10초 주기 = 30건/분, 관심 15종목 × 60초 = 15건/분, 잔고·주문 여유 15건/분 → 합계 60건/분. 여기에 **진입 시그널 1건당 주문가능현금 조회 1건**이 붙는다(매수 게이트, §4.2 `cashCheck`. 매도에는 없다).
- **이 예산은 실효 한도(48건/분)를 넘는다.** 초당 0.8건 × 60초 = 48건/분이므로 위 검산은 감당되지 않는다. 관심 15종목 한 바퀴만 약 19초가 걸린다.
- **보유 감시 우선은 코드로 강제한다.** 데몬의 관심종목 루프는 후보 1건을 처리할 때마다 보유 감시 만기를 확인하고, 만기가 지났으면 그 자리에서 보유 감시 한 바퀴를 먼저 돈다(`maybeHoldingPass`). 관심종목 한 바퀴가 길어져도 손절 판정 간격은 `POLL_HOLDING_SEC` + 종목 수 × 호출 간격으로 유지된다.
  - 그래도 **`POLL_HOLDING_SEC=10`은 보유 4종목까지만 지켜진다**(4 × 1.25초 + 10 ≈ 15초). 보유가 더 늘면 `POLL_WATCH_SEC`를 키우거나 limiter에 우선순위 큐를 도입해야 한다(우선순위 큐는 미구현).
- **버킷 용량은 1이다(버스트 금지).** 용량을 `perSec`으로 두면 같은 1초 창에 최대 `2×perSec`건이 몰려 `EGW00201`을 맞는다.
- **프로세스 간 공유 — KIS 한도 임대 (후보 BG-1).** limiter 는 프로세스 모듈 상태라 두 프로세스의 버킷은 서로를 모른다 — 합계가 0.8건/초여도 **두 프로세스 호출 간 간격**은 아무도 보장하지 않는다. 그래서 몫이 아니라 **시간 칸**으로 나눈다.
  - 역할 셋: `exclusive`(기본 · 위 버킷 그대로) · `owner`(데몬 · `acquireLock()` 직후 `setLimiterRole('owner')`) · `guest`(장전 브리핑 자식 · `premarket.mjs` 가 env `KIS_LIMITER_ROLE=guest` 를 심어 상속). 그 밖의 스크립트(`fetch-candles`·`kis-master`·`settle-day` 등)는 `exclusive` 이고 각자의 데몬 가드가 그대로다.
  - 칸 `SLOT_MS = CALL_GAP_MS`(1,250ms) · `k % 3 === 0` 칸은 guest, 나머지는 owner(데몬 2/3). **공유 모드**(owner: 유효 임대 있음 · guest: 데몬 생존)에서만 자기 칸 시작에 호출하고, 칸 시작 + `SLOT_MS/10`(125ms)을 넘겨 깨면 그 칸을 버린다 → 두 프로세스의 임의 두 호출 간격 ≥ 1,125ms. **비공유 모드는 위 버킷 경로 그대로다.** ⛔ 몫을 env·설정으로 받는 정적 분할 금지.
  - 임대 파일 `state/kis-lease.json` `{ pid, renewedAt, every }` — 쓰기 주체는 guest 하나(첫 `acquire()` 에서 데몬 유무와 무관하게 씀 · **갱신은 진행 기반** — `acquire()` 안에서 5초 경과 시에만, 타이머 없음(BG-2 규칙 41 · KIS 호출이 멈추면 30초 뒤 자연 만료) · exit 훅이 자기 pid 일 때만 삭제). 새 역할의 첫 호출은 정착 2칸 뒤다(상대가 나를 보기 전 칸을 쓰지 않는다).
  - **복귀(데몬이 전체 한도로 돌아오는 조건)**: 파일 없음(정상 종료) · pid 사망(강제 종료 — **다음 `acquire()` 즉시**) · `renewedAt` 30초 초과(hang·pid 재사용) · 파싱 실패는 mtime 30초 이내 **그리고 판독 실패 연속 30초 이내**만 양보(BG-2 규칙 43 — stat 까지 실패하면 mtime 이 매번 "지금" 이라 상한이 둘 필요하다). 데몬 쪽 판독은 어떤 실패도 던지지 않는다. guest 쪽은 첫 임대 쓰기 실패·안전 창(`LEASE_SAFE_MS` = TTL − 정착 2칸 = 27.5초) 밖 갱신 실패, 또는 다른 살아 있는 guest 의 신선한 임대가 있으면 **던진다**(브리핑만 실패 · 데몬 무영향). 안전 창 안의 갱신 실패는 직전 임대가 owner 에게 아직 유효하므로 진행한다(BG-2 규칙 42 · 다음 `acquire()` 가 다시 쓴다 · 창 판정은 공유 칸의 **시작 시각** 기준 — 밖이면 호출 0 · 재기록 전 판독 실패는 남의 임대로 단정하지 않고 쓰기 실패로 본다). `engine/kis/` 의 모든 호출은 토큰을 칸을 받기 **전에** 확보한다(`getToken` → `acquire()` → 동기 조립 → `fetch` · 규칙 40 — 만료 토큰 POST 가 칸 안에서 나가면 실제 요청이 상대 칸으로 밀린다).
  - 보유 감시 우선은 위의 `maybeHoldingPass` 배치가 그대로 소유한다 — 데몬 안 KIS 호출은 전부 직렬이라 우선순위 큐는 만들지 않는다. 데몬은 임대 시작·종료 전이마다 로그 1줄과 종료 시 `임대 구간 · 보유 패스 횟수 · 간격 평균·최대` 1줄을 남긴다(텔레그램 없음).
  - ⚠️ 두 프로세스는 같은 `KIS_RATE_LIMIT_PER_SEC` 를 봐야 칸이 맞는다(같은 `.env`).
- (선택) 시세는 실전 앱키, 주문은 모의 앱키로 분리하면 조회 한도가 넉넉해진다. 앱키를 두 세트 발급해야 하므로 기본 구성에는 넣지 않되 `.env`로 지원한다.

### 5.4 모의투자 계좌 준비

KIS는 앱키만으로 주문이 되지 않는다. **한국투자증권 홈페이지에서 모의투자 참가 신청 → 모의계좌 발급 → API 포털에서 해당 계좌에 앱키 연결**이 선행돼야 한다. 미완료 상태면 주문 API가 계좌 오류를 반환한다.

---

## §6. 리스크 관리 — 손절·익절

### 6.1 판정 우선순위 (엔진이 매 틱에 이 순서로 검사)

1. **전량 손절** — 현재가 ≤ `stopLoss.price` → 시장가 전량 매도
2. **트레일링 스톱** — 활성화 상태에서 `peakPrice × (1 - trailPct/100)` 이탈 → 잔량 전량 매도
3. **2차 익절** — 현재가 ≥ `takeProfit[1].price` → 잔량 매도 · `filled` 는 전송 수락(또는 미확정 등록) 뒤 기록 · 실패는 단계당 3회(60초 간격 · 후보 `DQ`)
4. **1차 익절** — 현재가 ≥ `takeProfit[0].price` → 지정 비율 매도 + 트레일링 활성화(신호 시점) · `filled` 는 전송 수락(또는 미확정 등록) 뒤 기록 · 실패는 단계당 3회(60초 간격 · 손절 억제 스트릭 밖 · 후보 `DQ`)
   - **익절 실패의 갈래 (`DQ` Q4-보완).** 재시도(위 3회)는 **미전송**과 **KIS 확정 거부**(throw 에 `msgCd` 가 실림)뿐이다. 그 밖의 throw(수락 뒤 `trades.jsonl` append 실패 · 응답 본문 수신 중단 · 5xx 비JSON)는 **접수 불명** — KIS 가 이미 받았을 수 있어 단계를 소비하고(재전송 0 · 카운터·스트릭 불변) 텔레그램 1건으로 체결 내역 확인을 요청한다. 판정은 `daemon.mjs::recordSellFailure` 1곳.
5. **일일 손실 한도** — 당일 실현+미실현 손실이 한도 초과 → 전량 청산 + 당일 신규 진입 중단. 한도의 원천은 둘이며 **더 엄격한(0에 가까운) 쪽을 쓴다**(아래). 판정 원천은 `risk.mjs::dailyLossVerdict` 1벌·래치 1개다(후보 `EU` ② R2-4 — 옛 `EF` 2단(단기 몫/계좌)을 접었다 · 트립 = 단기 한도 **또는** 계좌 한도 · 코어가 없으면 옛 2단과 비트 동일). 판정은 보유 패스마다 **2곳** — 종목 루프 **앞**(안전망 · 직전 저장값)과 **뒤**(1~4 가 방금 받은 시세 · 이 판정이 새로 트립시켰을 때만 같은 패스에서 청산 · 후보 `BZ`)
6. **신규 진입** — 계획의 `entry` 조건 충족 && `allowNewEntry` && 포지션 수 여유

손절이 항상 익절보다 먼저 검사된다. 갭으로 손절선과 익절선이 동시에 걸리는 상황에서 **손실 회피를 우선**한다.

#### 손절선이 무효인 포지션 — 감시 구멍을 조용히 두지 않는다

1번 판정은 `stopLoss.price`가 falsy면 건너뛴다. 없는 손절선으로 팔 수는 없으니 동작 자체는 옳지만, **그 포지션은 가격이 얼마가 되든 자동 손절되지 않는다.** `rollover-lines`가 불완전한 국면 파라미터로 `NaN`을 계산하면 `JSON.stringify`가 이를 `null`로 저장해 실제로 이 상태가 만들어진다(S-2에서 재현).

- 판정: `risk.isStopLossArmed(position)` — `stopLoss.price`가 유한한 양수일 때만 `true`.
- 데몬은 감시 불가 포지션을 발견하면 **로그 + 텔레그램으로 경보**한다. 종목당 1회(틱마다 쏘면 알림이 마비된다).
- **데몬은 장중에 자동 청산하지 않는다.** 손절선을 모르는 상태의 임의 청산은 새 리스크다 — 사용자가 판단한다(§2.3).
- **다만 무한정 방치되지도 않는다 (후보 F).** 무감시 지속 시간의 상한은 **장후 재배치**가 건다 — `rollover-lines`가 무감시 포지션에 `eodExit: { reason: 'UNARMED_STOPLOSS' }`를 심어 **익일 시초가 청산을 예약**한다(§6.4). 상한은 최대 1거래일이다. 새 매도 경로가 아니라 기존 `eodExit: NEXT_OPEN` 메커니즘을 그대로 쓴다.
  - **잔여 코어(`capitalBucket: 'core'`)도 대상이다** (후보 `EU` ② R2-3 · 옛 코어 제외는 월간 보유 삭제로 사라졌다). 재배치가 손절선을 지어내지 않고 통과시키므로 이 예약이 잔여 코어를 회수한다.
  - **사유가 소멸하면 팔지 않는다.** 사용자가 저녁에 손절선을 확정하면 `risk.evaluateEodExit`이 집행 직전에 `isStopLossArmed`로 재검사해 시그널을 내지 않는다. 필드는 지우지 않으므로 손절선을 다시 비우면 예약이 그대로 발동한다. 이 재검사는 **`UNARMED_STOPLOSS` 전용**이다 — 다른 사유(`STOP_BELOW_CLOSE`·`STALE_POSITION`·`MAX_HOLDING_DAYS`)로 번지면 보유 상한 청산이 죽는다.
- 쓰기 측도 막는다: `rollover-lines`는 필요한 `params` 키가 없으면 실행을 거부하고(`exit 1`), 계산 결과가 유한한 양수가 아니면 **기존 값을 유지**한다. 잘못된 손절선보다 변경 없음이 안전하다.

#### 일일 손실률의 정의

```
당일 손익률(%) = (당일 실현손익 + 현재 미실현손익 − 장 시작 보유 이월분) / 당일 기준 자산 × 100
이월분 K = Σ_장 시작 보유 (전일 기준가 − 평단) × 수량        ← 그날 고정 상수 (후보 DT)
```

실현·미실현은 **평단 기준(매수 이후 누적)** 이라 그대로 두면 "당일" 이 아니다 — 장기 보유의 누적 평가손이 장 시작 첫 판정에서 한도를 트립시켜 전량 시장가로 판다(옛 월간 보유가 실제 사례). 평균단가법에서 *실현(평단) + 미실현(평단) − K* 가 정확히 전일 기준가 대비 당일 손익이므로 이월분 1항만 뺀다(후보 `DT` · 2026-11-11 사용자 승인 · 대가 = 옛 산식이 우연히 만들던 코어 누적 낙폭 청산 소멸).

- **장부(`openingBook`)** — 기준 자산 확정(기동·지연 확정 공통) 시점의 보유를 같은 `daily-risk.json` 쓰기 1회에 싣는다. 그 시점에 오늘 주문 행이 있거나 판정 불가(판독 실패·의심 줄)면 `openingBook: null`(그날 현행 산식 · plan 현금 경로 포함 · 분모 확정은 그대로). 오늘 진입분 제외 · 매수 pending 수량 제외(미실현과 같은 식). 기준가는 파일 `lastPrice` 를 **잠정**(`basisSource: 'file'`)으로 쓰되 그 `lastPriceAt` 의 KST 날짜가 **직전 거래일**일 때만이다(그 밖·부재·판독 불가 = `basis: null`) — 보유 패스가 그날 처음 받은 정상 시세의 `previousClose`(= `stck_sdpr` 기준가)로 **티커당 1회** 승격한다(`'kis'` · KIS 호출 +0). 승격 쓰기는 `openingBook` 만 바꾼다(분모 불변).
- **지연 확정일**(기동 현금 조회 실패 → `lateBaseEquityPass`) — 확정 전 보유 패스가 `lastPriceAt` 을 오늘로 덮어 잠정 기준가가 전부 미지가 된다. 그래서 대기 중(`lateBase`) 보유 패스가 받은 기준가를 메모리(`lateSeenBasis`)에 기억했다가 확정 쓰기에 `'kis'` 로 함께 싣는다(`risk.mjs::applySeenBasis` · KIS +0 · DT §Q-보완-D). 확정 전에 시세를 못 받은 종목만 미지로 남는다.
- **기준가 미지**(잠정·승격 둘 다 없음)인 원소는 이월분 0 = 그 포지션만 현행 산식(⛔ 기여 0 으로 접지 않는다).
- **체결가 불명 매도**(`realizedPnl: null` · `filledQty > 0`)가 난 티커는 `max(K, 0)` — 손실 이월만 빼면 실현에서 빠진 손실만큼 지표가 느슨해진다. 기동 판독 실패·의심 줄(BN M4)이면 전 티커를 그렇게 본다.
- **장부가 없는 날**(이행일)은 이월분 0(현행 산식) + 기동 로그 1줄. 같은 날 재기동은 저장된 장부를 그대로 싣고 ⛔ 현재 보유로 재구성하지 않는다.
- 분모는 그대로 **현금 + Σ 취득원가**다(BM R3 불변 · 오차는 |K|/분모).

#### 한도 값의 원천 — 환경변수와 국면 중 엄격한 쪽

| 원천 | 역할 |
|------|------|
| `MAX_DAILY_LOSS_PCT` (환경변수) | 운영자가 건 **하드 상한**. 안전망 |
| `regime.params.maxDailyLossPct` (§4.1) | **국면별 조임**. 하락장일수록 좁힌다 |

`risk.resolveDailyLossLimit()`이 **더 엄격한(0에 가까운) 값**을 고른다. 둘 다 음수이므로 `Math.max`다.

- `env -5` + `국면 -2` → **-2** (하락장이라 조인다)
- `env -2` + `국면 -5` → **-2** (운영자가 조였으면 국면이 풀지 못한다)

어느 방향으로도 한도가 느슨해지지 않는다.

**두 값 모두 크기 범위(-20% ~ -0.5%)를 검사한다.** `regime.json`은 LLM이 쓰고 스키마 검증을 거치지 않는데 이 값은 전 포지션 청산 트리거다. 부호만 보면 위험한 이유는 **위의 "엄격한 쪽" 규칙이 스케일 오류를 골라서 증폭하기 때문**이다 — 퍼센트/비율 혼동으로 `-0.02`가 들어오면 1억 계좌가 평가손 2만 원에 청산된다(느슨한 쪽 오류 `-200`은 `Math.max`가 무해하게 걸러낸다). 탈락한 값은 조용히 넘기지 않고 경고 로그를 남긴다.

**국면 파일의 `asOfDate`가 오늘이 아니면 국면값을 쓰지 않는다.** 08:30 장전 브리핑이 돌지 않은 날 어제 국면이 그대로 남는데, 어제 `DOWNTREND`의 -2%가 오늘 한도가 되면 의도치 않은 청산이 난다. `daily-risk.json`에 거는 날짜 게이트와 같은 방침이되, 그쪽은 stale이 분모만 틀리게 하는 반면 **여기는 stale이 곧 주문**이라 더 엄격하다.

**한도는 기동 시 1회 확정하고 장중에 다시 읽지 않는다.** 분모와 같은 이유다(아래) — 장중에 `regime.json`이 바뀌어 한도가 풀리면 트립 직전에 안전장치가 사라진다. **예외 1건 (후보 BG-2 규칙 31):** 기동 시 국면이 stale 이었던 날, 데몬 가동 중 브리핑이 오늘 국면을 처음 쓰면 그 tick 에 같은 계산(`computeDailyLossLimit`)을 **1회** 다시 돌려 **더 엄격할 때만** 채택한다(완화 금지 · 두 번째 변경 금지 · 실패는 기존 값 유지). 예전에는 장중 브리핑 = STOP→START 재기동이 이 일을 했다.

> **운영 시 유의**
> - **한도를 느슨하게 하는 경로는 국면 재판정뿐이다.** `.env`로 `-10`을 걸어도 국면이 `-2`면 `-2`가 이긴다. 고변동일에 의도적으로 드로다운을 허용하려면 국면을 다시 판정해야 한다.
> - **재시작은 정책 변경이 될 수 있다.** 오전에 `-5`로 기동해 손익 -3%인 상태(미트립)에서 장중 재시작하면, 그 사이 갱신된 `-2`가 채택되어 가격이 움직이지 않았는데도 첫 홀딩 패스에서 청산된다. 기동 로그의 확정 한도를 확인한다.

**분모는 "당일 시작 자산"이며 당일 중 변하지 않는다.** 보유 종목이 청산되어 사라져도 분모가 줄지 않는다 — 분모가 잔여 취득원가로 수축하면 같은 손실액이 더 큰 손실률로 읽혀 과잉 트립한다. 따라서 `MAX_DAILY_LOSS_PCT = -5`는 "투자 원금의 -5%"가 아니라 **계좌 전체의 -5%**를 뜻한다. 75% 투자 상태라면 예전 기준보다 트립이 늦게 걸린다.

분자의 실현손익은 체결 확인 시점에 `(체결가 − 취득 평단) × 체결수량`으로 계산해 `trades.jsonl`의 `FILL_CONFIRMED.realizedPnl`에 기록한다. 체결가를 알 수 없으면 `null`로 두고 **집계에서 제외**한다(0으로 넣으면 손실이 없었던 것처럼 잡힌다). **수수료·거래세는 반영하지 않으므로 지표는 실제보다 약간 낙관적이다**(회전 2,000만 원당 약 0.036%p).

기준 자산은 `state/daily-risk.json`에 저장되어 데몬을 재시작해도 유지된다. 실현손익은 저장하지 않고 `trades.jsonl`에서 재생한다 — append-only 로그에서 파생 가능한 값을 이중으로 관리하면 진실이 둘이 된다. 재생은 파싱된 행만 합산하고 날짜 미상 행은 건너뛴다 — 오늘 기록일 수 있는 판독 불가 줄이 있으면 실현손익이 과소(한도가 느슨)일 수 있으므로 보정값을 지어내지 않고 **그날 신규 진입을 동결**한다(§4.4 · 후보 BN · 일일 손실 판정 자체는 끄지 않는다).

```jsonc
// state/daily-risk.json  (드라이런은 daily-risk.dryrun.json — 앵커를 공유하지 않는다)
{
  "date": "2026-07-29",
  "dryRun": false,
  "baseEquityKRW": 100000000,   // 현금 + Σ(보유 취득원가)
  "cashKRW": 79552080,
  "cashSource": "plan",          // plan = 검증 통과한 계획값 / kis = 주문가능현금 직접 조회
  "establishedAt": "2026-07-29T08:50:03+09:00",
  "openingBook": [               // 후보 DT — 장 시작 보유 장부(이월분 원천 · 부재 = 그날 현행 산식)
    { "ticker": "005930", "qty": 10, "avgPrice": 70000, "basis": 71000, "basisSource": "kis" }  // file = 잠정(파일 lastPrice) · null = 미지
  ]
}
```

`cashSource`가 `kis`인 경우: 계획이 없거나(이월 포지션만 있는 날), `DOWNTREND`·`--no-cash-check`로 `plan.cashKRW`가 실측으로 검증되지 않은 경우다. 이때 계획값을 그대로 쓰면 분모가 통째로 빠져 한도가 몇 배 예민해지므로 KIS에서 직접 조회한다. 조회까지 실패하면 **판정을 비활성화**하고(트립하지 않는다) 기동 로그·텔레그램으로 알린다 — 추측으로 메우지 않는다(0 이 아닌 대체값 금지 · 보유 취득원가만의 분모도 금지).

**지연 확정·신규 진입 동결 (후보 `BM`).** 기동 조회 실패는 대개 일시 장애(토큰 1분 1회 제한·타임아웃)다. 그래서 그날을 포기하지 않고 메인 루프가 **`tick()` 완료 뒤** 비블로킹으로 다시 묻는다(`daemon.mjs::lateBaseEquityStep`·`lateBaseEquityPass`) — 첫 10회는 61초 간격, 이후 300초 간격이고 기동 조회도 1회로 친다. 판정 순서가 규칙이다: ① 오늘(KST·같은 파티션) `trades.jsonl` 행이 하나라도 있으면 **포기**(미체결 매수가 `ord_psbl_cash` 를 깎아 분모가 과소 → 과잉 트립, 체결 매도는 실현손익을 분모에 섞는다) ② `POST_AUCTION`·`CLOSED`·`HOLIDAY` 면 포기 · `PRE_MARKET` 이면 대기 ③ pending 포지션이 있으면 대기 ④ 간격 미달이면 대기 ⑤ 시도. 성공하면 기동과 같은 식(현금 + Σ 취득원가)·같은 파일 형태로 확정하고(`cashSource: 'kis'` · 늦음은 `establishedAt` 이 말한다) 한도가 켜진다. **`baseEquityKRW` 는 한 번 양수로 확정되면 불변**이다(0 → 양수 전이는 기동과 이 경로뿐). **미확정(`!(baseEquityKRW > 0)`) 동안은 신규 진입만 동결**한다(`paper`·`live` 공통) — 손절·익절·트레일링·EOD·일일손실 청산은 그대로 돈다. 텔레그램은 기동 실패·지연 확정·포기 각 1건(프로세스당).

### 6.2 멱등성 — 중복 주문 방지

같은 조건이 연속 틱에서 계속 참이므로, 주문 전송 후 반드시:

- `positions.json`에 `pendingOrder: { orderId, side, qty, submittedAt }` 기록
- pending이 있는 종목은 **다음 판정을 건너뛴다**
- 체결 확인(`inquire-daily-ccld`) 후 pending 해제 + `trades.jsonl` append
- 30초 내 미체결이면 정정(지정가 → 시장가) 또는 취소 후 재시도, 3회 실패 시 에스컬레이션

**이 멱등성 처리가 빠지면 손절 한 번에 주문이 수십 건 나간다.** 구현 시 최우선 검증 항목.

#### 접수 여부 불명 (후보 GV · 2026-12-24)

KIS 가 **거부라고 말한 근거**(`rt_cd` 가 있고 `'0'` 이 아니며 `msg_cd` 또는 `msg1` 존재)가 없는 응답은 전부 접수 불명이다 — 타임아웃·연결 끊김·본문 중단·비 JSON·주문번호 없는 수락, 그리고 `EGW00301`·`EGW00302`. `placeOrder` 가 `OrderTimeout` 으로 던지고 executor 가 `pendingOrder.status = 'unconfirmed'` 로 남긴다. **재전송하지 않는다.** 이후는 30초마다 체결 조회 매칭 → 180초 만료 확정(아래 BO)이다. 그동안 그 종목의 손절 판정은 건너뛰므로 매도 불명은 등록 즉시 텔레그램으로 알리고, 익일 청산 예약(`eodExit`)은 지우지 않는다. 포지션 저장이 실패하면 데몬은 메모리의 문서를 원본으로 삼아 다음 tick 에 다시 쓴다. 보유 패스는 포지션을 저장한 **뒤에** 일일 손실 기록을 읽고 쓴다 — 그 판독이 던져도 방금 낸 매도의 pending 은 남는다. 로그 파일을 쓰지 못해도 데몬은 죽지 않는다(로그만 잃는다).

**확정은 이 주문의 체결일 때만 한다 (R6).** KIS 체결 조회·요약은 그날 그 종목·방향 **전체**라, 주문번호가 없는 주문은 같은 날 앞 체결과 섞인다(1차 익절 5주 체결 뒤 손절 5주가 접수되지 않았는데 합계는 "주문 5·체결 5"). 그래서 미확정 주문은 ① 이미 확정한 주문번호의 행에 매칭하지 않고 ② 합계에서 앞 체결을 뺀 뒤 — 뺀 것이 있으면 잔고 증분까지 맞아야 확정하고 ③ 뺄 것이 없어도 잔고가 합계와 어긋나면 확정하지 않는다(잔고를 못 보면 요약을 믿는다). "앞 체결" 은 `trades.jsonl` 의 `FILL_CONFIRMED` 줄 중 **이 주문을 내기 전에 적힌 것**이다 — 확정 줄을 적고 보유를 저장하기 전에 재기동하면 자기 줄이 이미 있으므로 시각으로 가른다. 확정 루프 앞에서 사이클당 1회 읽는다.

**주문번호가 있어도 같다 (후보 GY).** 상세 행이 없으면 주문번호는 합계에서 이 주문을 가려 주지 못한다 — 1차 익절 5주 뒤 같은 수량의 손절이 미체결인데 합계가 "주문 5·체결 5" 라 체결로 확정됐다(남은 실보유가 감시 밖). 그래서 아래 대체 확정도 앞 체결을 빼고, 뺀 것이 있으면 잔고 증분까지 맞아야 확정한다. 앞 체결의 "같은 날" 은 **주문을 낸 날**(`submittedAt`)이다 — 어제 낸 주문이 오늘 확정된 줄은 오늘 합계에 없다. 장부는 미확정 주문이 있거나 상세 행 없는 주문의 점검 차례가 온 바퀴에만 읽고, 읽지 못하면 그 바퀴의 체결 확인을 통째로 다음 바퀴로 미룬다.

#### 상세 행 없는 체결의 대체 확정 · 격리 (후보 BO · 2026-09-30)

체결 조회 `output1` 에 주문번호 행이 **아예 없는** 계좌가 실측됐다(체결 20분 뒤에도 0건 · `output2` 합계는 옴). 그 pending 은 가드가 풀리지 않아 그 종목 손절이 멈춘다. `resolvePendingOrders` 가 **KIS 값 두 원천**으로 확정한다 — 주문 후 60초부터 60초 간격(3회 뒤 300초 · pending 당 12회 상한):

1. **체결 요약**(`getExecutionSummary` · 같은 TR 의 `output2` · 종목·방향·주문일 필터) — `tot_ord_qty == Q && tot_ccld_qty == Q` 면 전량 체결(앞 체결을 뺀 날은 주문수량을 모르므로 2 까지 간다 · 미확정 주문은 위 R6 의 ③ 도 지난다). 잔량 없음(ⓐ · 취소 응답 *"정정/취소할 수량이 없습니다"*) + 체결 0 이면 취소 종료 — **정착된 뒤에만**이고(아래 BU · GY) 잔고가 움직였으면 닫지 않는다(잔고를 못 보거나 기준점이 없으면 요약대로). 합계에 주문만 먼저 보이고 체결이 늦으면 전량 체결을 0주로 닫기 때문이다.
2. **잔고 증분**(사이클당 잔고 1회) — 주문 제출 때 심은 `pendingOrder.baseQty`(주문 전 브로커 보유 · 원장에서 KIS 0회) 대비 `hldg_qty` 변화. 로컬-브로커 기존 불일치·수동 매매 간섭·요약과 불일치면 확정하지 않는다.

**확정하지 못하면 격리한다 — 가드 유지.** ⛔ 시간 경과로 `pendingOrder` 를 지우지 않는다(주문수량이 든 채 풀리면 확인되지 않은 수량이 포지션으로 남는 유령 → 없는 평가손이 일일 손실 한도를 트립). 180초에 텔레그램 1건 · 점검 상한에 1건 더 · 사람이 HTS 로 처리한다. 일일 손실 산식은 **매수 pending 의 주문 수량을 미실현에서 뺀다**(`unrealizedPnlKRW`). 미확정(타임아웃) **매수** 만료도 같은 두 단계를 거치고, 포지션 제거는 **미접수 증명**(요약 주문 0 · 체결 0)일 때만이다 — 그 밖은 격리(같은 날 앞 매수가 있었으면 증명할 수 없어 격리되고, 다음 거래일 첫 점검에서 체결 0 으로 정리된다 — 주문 전 보유(`baseQty`)를 알 때만이고, 모르면 격리가 이어진다). 확정 체결은 `baseQty` 를 싣고, 매도 수량 원장은 **`baseQty` ± 체결수량**이 된다(매도는 기동 잔고를 넘지 않고, 기동 잔고가 `baseQty` 보다 크면 기동 잔고 그대로다 — 기준점이 작게 틀렸거나 앞선 매도가 아직 잔고에 안 보이는 것인데 구분할 수 없다 · 후보 GW) — ⛔ 지금 값에 더하거나 빼지 않는다(재기동 전에 낸 주문의 체결은 기동 잔고에 이미 들어 있어 두 번 센다). 원장에 없던 종목(오늘 산 종목)의 키도 이 값으로 생긴다 — 기준값은 기동 잔고 원장이고 **키 부재는 0 으로 본다**(KIS 값 자체가 아니라 원장에서의 추론 · 데몬 가동 중 같은 종목 수동 매매 금지가 전제). 드라이런은 두 조회를 부르지 않는다.

**체결 0 확정 — 정착 3종 · 점검일 경계 (후보 BU · 2026-10-06 · ③ 은 GY).** 잔고 증분 0(`hldg_qty == baseQty`)은 원래 닫지 않는다(요약·잔고 동시 지연 방어). **정착**이면 요약 `tot_ccld_qty == 0` 과 함께 체결 0 으로 닫는다(`confirmedBy: "balance-delta"` · 매수·매도 대칭): ① **같은 날** — 우리 취소가 **수락**됐고(`pendingOrder.cancelAcceptedAt` · `cancel()` 이 `rt_cd 0` 일 때만 기록 · 이후 새 체결 불가) ⓐ 가 왔고 수락 후 600초(`ZERO_SETTLE_MS`)가 지났다. ② **전일 주문** — 당일 유효 주문이라 잔량이 소멸했고 반영 지연도 없다(이 경우 ⓐ 로 간주해 체결도 기존 규칙으로 닫힌다). ③ **ⓐ 를 처음 본 뒤 600초** — 살아 있는 잔량이 없다는 KIS 의 답이라 그 뒤 새 체결이 없다. 다만 전량 체결된 지정가의 정상 응답이기도 해 ① 보다 약하다: **합계에 이 주문이 보일 때(`tot_ord_qty == Q`)** 와 **매도**에만 쓴다. 매도는 닫지 않으면 손절 감시가 종일 멈추기 때문이고, 매수는 합계·잔고가 함께 늦으면 산 주식이 기록에서 사라지므로 격리로 남겨 다음 거래일(②)에 정리한다(`fallbackCheck` 안에만 있다 · `isSettled` 는 ①·② 그대로). 점검 간격 때문에 실제로는 ⓐ 뒤 10~15분에 닫힌다. 잔고가 움직였으면(`hldg_qty ≠ baseQty`) 어떤 정착에서도 0 으로 닫지 않는다. 정착 ① 대기 중의 체결 0 관측은 180초 격리 알림을 보류한다. 점검 상한 12회는 **점검일(KST) 기준**이라 포기된 격리는 다음 거래일 데몬 기동 직후 다시 점검된다(상한 도달 알림은 하루 1건). 잔여 위험(취소 경합으로 실제 체결 + 두 원천 10분 넘게 동시 지연)은 다음 기동 잔고 대조가 `untracked`·`phantom` 으로 탐지한다. pending 이 남아 있는 동안 그 PC 의 포지션 동기화(AU R3-8)는 멈춘다.

**격리 해제(수동 정리)** — 다음 거래일에도 결론나지 않은 잔여(`LOCAL_DRIFT`·`INCONSISTENT`·`NO_BASE`·`NO_PRICE`·조회 지속 실패)만 해당한다: ① HTS 로 그 주문의 체결·현재 보유를 확인한다. ② **데몬을 종료한 뒤** `positions.json` 에서 그 종목 문서를 실보유대로 고친다(미보유면 문서 삭제). ③ 원격 `positions` 의 그 행을 지우고 `sync-state --sync` 를 돌린다 — 원격 문서에 `pendingOrder` 가 남아 있으면 R3-8 이 다시 건다. ⛔ 해제 CLI 는 만들지 않는다(사람이 수량을 입력하는 도구는 그 자체가 지어낸 체결 경로다).

### 6.3 장 마감 정책

- 15:15 이후에는 신규 진입을 하지 않는다(동시호가 슬리피지 회피). **예외는 후보 `HB` `overnight-close` 의 15:20~15:28 종가 매수 하나다**(2026-12-30 사용자 승인 · 꺼진 채 출하 · 판정은 `engine/nightClose.mjs` 이고 `canOpenNewPosition` 은 그대로다).
- 데이트레이딩 강제 청산은 **하지 않는다** — 당일 미청산 포지션은 익일로 넘기고 §6.4로 라인을 재배치한다.
- 일일 손실 한도를 넘기면 즉시 전량 청산한다(§6.1-5). **DOWNTREND 국면이라는 이유만으로 15:20 전량 청산하는 코드는 없다**(옛 문장은 드리프트였다 · `REASON.REGIME_EXIT` 는 선언만 있고 발신처 0 · `CN` §0) — ⛔ 새로 만들지 마라. 시간 청산은 `rollover-lines` 의 `eodExit`(익일 시가) 예약뿐이다.

### 6.4 익일 손절·익절선 재배치 (사용자 요구사항)

당일 매도되지 않은 포지션은 **장후에 라인을 새로 배치**한다. 기본은 **룰 기반이라 LLM 토큰이 들지 않는다**(`scripts/rollover-lines.mjs`).

재배치 규칙:

| 상황 | 손절선 | 익절선 |
|------|--------|--------|
| 수익 +6% 이상 | **본전(평단가)까지 상향** — 이익 보전 | 2차 목표 유지, 트레일링 활성 |
| 수익 0~+6% | 종가 기준 국면 손절% 재계산, **하향은 금지** | 유지 |
| 손실 0~-2% | 기존 손절선 유지 | 국면 익절%로 재계산 |
| 손실 -2% 이하 | 기존 손절선 유지 | **1차 익절을 낮춰 탈출 우선** |
| 보유 5일 초과 & 수익 <+2% | 익일 시초가 청산 예약 | — |
| 손절선 무효(잔여 코어 포함 · `EU` ②) | 익일 시초가 청산 예약 (`UNARMED_STOPLOSS` · 후보 F) | — |
| 주도주 L1(`isLeaderL1Position`) | **종가 ≤ 손절 다음 · 보유일 룰 앞** — 상위 5 밖이면 익일 시초가 교체 예약(`L1_ROTATION_OUT`) · 아니면 무변경(손절 고정 · 상향·보유일 룰·STALE 없음 · DN-8 Q5·Q8) | 없음(Q9 ⓐ) |
| 잔여 코어(`positionBucket === 'core'` · `EU` ② R2-3) | `STOP_BELOW_CLOSE`·STALE·보유 상한 **뒤**, 라인 부여 갈래 **앞**에서 무변경 통과 — 손절선을 지어내지 않는다 → 손절선이 없으면 F 예약(`UNARMED_STOPLOSS`)이 회수한다 · 옛 국면 축소·탈락 예약 잔여는 라벨 유지로 발동 | — |

핵심 불변식 두 가지:

- **손절선은 절대 아래로 내리지 않는다**(손실 확대 방지). 상향만 허용.
- 종가가 이미 손절선 아래면 **익일 시초가 즉시 청산**을 예약한다.

종가 = `engine/summary.mjs::closeOf`(BR-2) — 오늘 15:35~16:00 에 수집된 오늘 D봉 `close`, 아니면 데몬 관측값 `lastPrice` + 경고.

**LLM(`trade-strategist`)을 장후에 호출하는 경우는 둘뿐이다**: 국면이 바뀌었거나, 룰로 처리 불가한 포지션이 있을 때.

#### 하루 1회다 — 이 스크립트는 멱등이 아니다 ★ (2026-08-13 추가)

**실행할 때마다 `holdingDays`가 +1이고, 그 값이 위 표의 "보유 5일 초과" 조건으로 익일 시초가 청산을 예약한다.** 두 번 돌면 팔리지 않아야 할 종목이 하루 일찍 팔린다.

- `positions.json`의 `rolledOverAt`이 오늘(KST)이면 **거부한다.** 계산만 보려면 `--preview`, 의도적 재실행이면 `--force`.
- ⛔ **장후 자동 패스(후보 Y-5)는 `--force` 를 절대 쓰지 않는다.** 강제 재실행의 소유자는 **사람**(GUI 재배치 버튼)이고, 자동 경로가 `exit 1`(오늘 이미 완료)을 "재시도"로 접는 순간 `holdingDays`가 +1 된다. 자동 패스는 그 종료 코드를 **`already`(실패 아님)** 로 분류하고 넘어간다.
- 이 가드는 단계 2.5 S5가 재배치를 **GUI 원클릭**으로 만들면서 필요해졌다. CLI만 있던 시절에는 명령을 두 번 타이핑해야 해서 자연히 드물었다.
- **종료 코드는 셋이다:** `0` 정상 · `1` 실패(저장 안 됨) · **`2` 저장됨 + 사람이 볼 것(㈎ 무감시 포지션(잔여 코어 포함 · `EU` ②)에 익일 청산을 예약했다 ㈏ 손절선 없는 포지션이 남았다).** 2를 1과 뭉치면 호출부가 "실패"로 접고, 사용자가 다시 눌러 `holdingDays`를 또 올린다.
- **데몬 가동 중에는 돌리지 않는다.** 데몬이 틱마다 `positions.json`을 read-modify-write 하므로 재배치가 통째로 유실된다. GUI 버튼은 양방향으로 막지만 **CLI는 무방비다**(백로그 후보 E-1).

---

## §7. 텔레그램 알림

### 7.1 방식

텔레그램 **봇 `sendMessage`**(`engine/notify/telegram.mjs`). 무료, 앱 심사 불필요, 수신자는 봇과 1:1 대화 중인 본인 한 명.

- 엔드포인트: `POST https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/sendMessage`
- 헤더: `content-type: application/json` / 본문: `{ "chat_id": …, "text": … }`
- 성공 판정은 **`res.ok && body.ok === true`** — 텔레그램은 HTTP 200 에 `ok:false` 를 싣는 경우가 있다.
- ⛔ **`parse_mode` 를 켜지 마라.** 우리 템플릿이 `*`·`_`·`-`·`(`·`%` 를 그대로 쓰므로 Markdown/HTML 파싱을 켜면 **400 으로 발송 자체가 실패**하거나 본문이 깨진다. **평문만 보낸다**(`G-TG4`).
- 준비 순서: BotFather `/newbot` → 토큰 · **봇에게 아무 메시지나 1건 보낸 뒤**(봇은 먼저 말을 걸 수 없다) `getUpdates` 로 `chat_id` 확인.

### 7.2 자격증명 — 만료가 없다

**이 절은 원래 *"토큰 갱신 — 실패 지점 1순위"* 였다.** 카카오 시절에는 `access_token` 이 **6시간**짜리고 **갱신 주체가 데몬**이라, 만료 확인·재발급·토큰 캐시 파일·Vault 재-push 로 이루어진 갱신 기계가 필요했다. 그 구조가 **경보 장치에 만든 결함이 이 전환의 근거다**:

| 시점 | 클라우드 감시자 |
|---|---|
| 데몬 정상 | 울릴 일이 없다 |
| 데몬 사망 직후 ~6시간 | 울린다 |
| 데몬 사망 **6시간 초과** | Vault 토큰 만료 → **벙어리** |

**경보 장치의 유효 시간이 사고 지속 시간에 반비례**했다 — 밤사이 PC 가 꺼졌다면 아침에는 이미 침묵이다. 정작 필요한 순간에. **텔레그램 봇 토큰은 만료가 없어(BotFather 에서 사용자가 폐기할 때만 무효) 이 축이 통째로 사라졌다.** 갱신 기계도, "유효 창구" 개념도, 토큰 캐시 파일도 **이제 존재하지 않는다.**

- **자격증명의 소유자는 `process.env` 하나다** — `TELEGRAM_BOT_TOKEN`·`TELEGRAM_CHAT_ID`(§8). ⛔ **상태 파일을 읽지도 쓰지도 마라.** 갱신이 없으므로 캐시할 것이 없다.
- ⛔ **토큰 갱신·만료 처리를 다시 만들지 마라.** `G-TG8` 이 `telegram.mjs`·`watchdog.mjs` 에 `refresh`·`accessToken`·`expiresAt`·`statePath` 가 0건임을 잠근다.
- 🚨 **토큰이 URL 경로에 있다**(`/bot<TOKEN>/sendMessage`). 카카오는 헤더였다 — **축이 다르다.** ⛔ 요청 URL 을 로그·예외 메시지·반환값·원격 로그 어디에도 싣지 마라. `telegram.mjs::mask()` 가 그 방어이고 `G-TG5` 가 잰다.
- **유계다** — 모든 요청에 8초 타임아웃(`TELEGRAM_TIMEOUT_MS`). 기동 시 잔고 대조가 `await` 하므로, 없으면 **데몬이 감시를 시작하기도 전에 멈춘다**(E-5 가 치른 값).
- **미설정이면 네트워크에 닿지 않는다.** `isConfigured()` 가 false 면 `fetch` 없이 즉시 반환하고 경고는 프로세스당 1줄이다. ⛔ **미설정을 기동 게이트로 승격시키지 마라** — 알림 설정 하나가 그날 손절 감시를 0으로 만든다. 조용함에 대한 답은 **GUI 배지·설정 경고**로 시끄럽게 만드는 것이다(SystemDesign §7.1.5).
- **전송 실패가 매매를 막아서는 안 된다.** best-effort — 실패는 `logs/telegram.log` 에 기록하고 매매는 계속한다. 반대로 **매매 실패는 반드시 알린다.**

#### 클라우드 감시자와의 관계 (단계 5)

데몬이 **죽었을 때** 알리는 경로는 Supabase 쪽에 따로 있고, 데몬은 거기에 **자격증명을 채워 두는 역할만** 한다(`engine/mirror/watchdog.mjs`).

```
pg_cron(1분) → check_daemon_alive()                     [0008 소유]
                 ├ watchdog_secret('WATCHDOG_FUNCTION_URL')
                 ├ watchdog_secret('WATCHDOG_INVOKE_KEY')
                 └ net.http_post(우리 함수 주소, {text}, Bearer <INVOKE_KEY>)
                        ↓
            Edge Function notify-daemon-stale
                 ├ watchdog_telegram_config()  →  {bot_token, chat_id}   [0019]
                 └ POST api.telegram.org/bot<T>/sendMessage  {chat_id, text}
```

- 데몬은 기동 시 Vault 에 **4종**을 push 한다 — `TELEGRAM_BOT_TOKEN` · `TELEGRAM_CHAT_ID` · `WATCHDOG_FUNCTION_URL` · `WATCHDOG_INVOKE_KEY`. **이 순서가 규칙의 일부다**(`G-TG7 ⓐ`): DB 가 발사 스위치로 보는 URL·KEY 를 **마지막에** 올려야, 중간에 실패해도 `check_daemon_alive()` 가 `stale_alerted_at` claim 을 되돌려 설정이 끝난 뒤 첫 주기에 울린다.
- **전부 아니면 전무** — 텔레그램 자격이 하나라도 무효면 **아무것도 push 하지 않는다.** URL·KEY 만 올라가면 감시자가 stale 을 claim 한 채 발송에 실패해 **그 사이클 경보가 영영 유실된다.** ⛔ 그 거부 사유 문자열에 **"미설정"** 을 넣지 마라(`engine/mirror/index.mjs:153` 이 원격 로그 경고를 삼킨다 — 켰다고 믿는 사람이 침묵을 만난다).
- **`WATCHDOG_INVOKE_KEY` 가 비면 전 경로 no-op** 이고, Vault push 실패가 로컬 알림 발송을 막지 않는다.
- ★ **데몬이 며칠 죽어 있어도 감시자는 계속 울린다.** 한 번 채워 둔 봇 토큰이 만료되지 않기 때문이다 — 위 표의 3행이 사라진 자리가 여기다.

### 7.3 메시지 템플릿 (사용자 요구: 어떤 전략으로 거래했는지)

**매수 시 — 두 통이다 (후보 CX · 2026-10-26).** 주문 전송 시점의 알림은 "주문" 이고, 체결은 `resolvePendingOrders` 가 확정할 때 따로 알린다. 지정가가 90초 미체결로 취소되면(체결 0주) "매수 미체결" 이 간다 — 이 통이 없으면 같은 계획의 재주문이 중복 매수로 읽힌다(2026-10-26 실측). 템플릿 원천은 `engine/notify/templates.mjs::buyMessage`·`buyFillMessage`.

```
🔵 매수 주문 — 삼성전자(005930)
1,491,500원 (78,500원 × 19주) · 손절 75,400원
체결되면 따로 알립니다.

전략  HBM 수급 개선 + 20일선 돌파
국면  상승장 (신뢰도 72%)
근거  재무 A등급·부채비율 28% / 뉴스 긍정 68%
비중  포트폴리오 15.0%
🛑 손절  75,400원 (-4.0%)
🎯 익절1 83,200원 (+6.0%) — 50% 매도
🎯 익절2 87,900원 (+12.0%) — 잔량 매도
손익비  1.5

09:03:11 · 모의투자
```

```
🔵 매수 체결 — 삼성전자(005930)
체결  78,500원 × 19주 = 1,491,500원

09:04:12 · 모의투자
```

```
ℹ️ 매수 미체결 — 삼성전자(005930)
주문  78,500원 × 19주 — 체결 0주
보유에 넣지 않았습니다. 진입 조건이 다시 맞으면 같은 계획으로 다시 주문합니다.

09:15:40 · 모의투자
```

**매도 시 — 역시 두 통이다 (후보 DA · 2026-10-27).** 주문 알림의 첫 줄이 매도 사유(손절/익절1/익절2/트레일링/국면·장마감 청산 — `REASON_KO`·`eodExitLabel`)이고 손절 경보는 이 통이 즉시 나간다. 체결가·실현손익은 **주문 시점에 모르므로**(시장가는 체결가가 주문 뒤에 정해진다) 싣지 않고, `resolvePendingOrders` 가 확정할 때 실체결가로 따로 알린다(2026-10-27 실측: 주문 시점 시세 81,700 ↔ 실체결 81,400). 템플릿 원천은 `sellMessage`·`sellFillMessage`.

```
🔴 손절선 청산 — 삼성전자(005930)
시장가 19주 매도 주문했습니다 · 체결되면 따로 알립니다.

평단  78,500원
전략  HBM 수급 개선 + 20일선 돌파

10:41:02 · 모의투자
```

```
🔵 매도 체결 — 삼성전자(005930)
실현손익 -59,850원 (-4.0%)
체결  75,350원 × 19주 = 1,431,650원

10:41:33 · 모의투자
```

0주로 끝나면 `ℹ️ 매도 미체결` (보유 유지 · 감시 계속) · 부분이면 `부분 체결 f/Q주 — 잔량은 보유로 남아 감시를 계속합니다` · 체결가를 모르면 *"체결가 미확인"* 이고 손익 줄을 싣지 않는다.

**장후 요약** — 당일 실현손익, 보유 포지션 현황, **익일 재배치된 손절·익절선**, 내일 관심종목.

**길이는 두 층에서 제한된다.** ① 템플릿 층이 먼저 **1,000자**에서 자른다(`templates.mjs::MAX` · 말미 `...`). ② 채널 층이 **4,096자**에서 자른다 — 텔레그램 `sendMessage` 의 `text` 상한이고 **넘기면 400 으로 발송 자체가 실패**한다. 채널 층은 **앞을 남기고 꼬리를 버리며 `…(N자 잘림)` 을 본문에 적는다**(첫 줄이 "무엇/왜" 를 말하기 때문이다 · `G-TG3`). ⛔ 조용히 자르지 마라 · ⛔ 여러 건으로 쪼개 보내지 마라(채팅당 초당 1건 제한에 걸려 **뒷부분이 유실**된다).

---

## §8. 환경변수

`.env`(git 무시) — 템플릿은 `.env.example` 참조. 시크릿은 절대 프론트엔드 번들이나 커밋에 들어가지 않는다.

| 변수 | 용도 |
|------|------|
| `KIS_BASE_URL` | 모의 `https://openapivts.koreainvestment.com:29443` / 실전 `https://openapi.koreainvestment.com:9443`. **GUI 설정 UI는 이 값을 직접 받지 않고 `TRADING_MODE`에서 파생한다** — 모드와 주소가 어긋나면 모의 계좌로 실전 주소를 때린다(SystemDesign §7.1.3) |
| `KIS_APP_KEY` / `KIS_APP_SECRET` | KIS 앱키 |
| `KIS_CANO` / `KIS_ACNT_PRDT_CD` | 모의계좌 번호 앞 8자리 / 뒤 2자리 |
| `KIS_RATE_LIMIT_PER_SEC` | 전역 limiter 한도 (기본 `0.8` — 모의계좌 실측 한도 기준, §5.3) |
| `TELEGRAM_BOT_TOKEN` | (선택) 텔레그램 봇 토큰 — BotFather 발급. **만료가 없다**(§7.2). 비우면 알림만 꺼지고 매매는 그대로 돈다 |
| `TELEGRAM_CHAT_ID` | (선택) 받을 채팅 ID. 개인은 양수, 그룹은 음수 |
| `TELEGRAM_TIMEOUT_MS` | (선택) 텔레그램 1회 요청 타임아웃 (기본 `8000`) |
| `TRADING_MODE` | `paper`(KIS 모의) / `live`(실전 — 기본 비활성). **모드 원천은 `.env` 이 값 1곳이다**(L0 · [스펙](WORK-2026-12-22-live-transition-spec.md) C1·C3): 데몬은 `paper`·`live` 밖 값이나 모드↔`KIS_BASE_URL` 불일치면 KIS·미러 전에 exit 1(`daemon.mjs::bootModeError`) · GUI 는 `envFile.ts::childTradingEnv` 로 엄격 판독(선언 0개 = `paper` · 오타·빈 값·혼재 = 거부 · 셸 export 와 다르면 거부)해 **모든 KIS 자식에 정합 쌍을 심는다**(live 도 같은 자동화 · 전환 자체는 `.env` 직접 편집) |
| `KIS_PAPER_APP_KEY` / `KIS_PAPER_APP_SECRET` | (선택) **장후 분봉 수집(`collect-backtest-data.mjs`) 전용 모의 키**(L0 C5) — 둘 다 있으면 수집은 이 키 + 모의 주소 상수만 쓴다. 없으면 `paper` `.env` 에서만 `KIS_APP_KEY` 로 수집하고, `live` 인데 없으면 KIS 분봉 단계를 건너뛴다(`COLLECT_SKIPPED NO_PAPER_KEY` · ⛔ 실전 매매 키 폴백 금지 — 같은 키 한도를 나누면 손절 tick 이 유실된다). 판독은 `kis-minute.mjs::minuteKisSource` 1곳 · GUI 편집 화면 밖(수동 편집 · 저장은 화이트리스트 밖 키를 보존한다) |
| `POLL_HOLDING_SEC` / `POLL_WATCH_SEC` | 폴링 주기 (기본 `10` / `60`) |
| `MAX_DAILY_LOSS_PCT` | 일일 손실 한도의 **하드 상한** (기본 `-5`). 국면값이 더 엄격하면 그쪽이 채택된다(§6.1-5) |
| `STOCK_ROOT` | 런타임 데이터 루트. 미설정이면 `engine/paths.mjs`의 기본값(설치 폴더 **밖**)을 쓴다 |
| `SUPABASE_URL` | (선택) 미러 대상 프로젝트. **비어 있는 것이 기본 상태이고, 그러면 미러가 조용히 꺼진다** |
| `SUPABASE_SERVICE_ROLE_KEY` | (선택) **RLS를 우회하는 DB 전권 키.** 이 PC의 `.env`를 벗어나면 안 된다 — 프론트 번들·Vercel 환경변수 금지 |
| `WEB_APP_URL` | (선택) 모바일 웹 뷰어 주소. **비면 GUI가 공용 배포 주소를 쓴다**(`gui/main/qrOnboarding.ts`의 `DEFAULT_WEB_APP_URL`) — 자기 Vercel에 따로 배포했을 때만 채운다 |
| `SUPABASE_ANON_KEY` | (선택) 웹이 쓰는 공개 키. RLS가 지킨다. **여기에 service_role 키를 넣으면 DB 전권이 브라우저로 나간다** — GUI는 거부하지만 손편집엔 방어가 없다 |
| `MIRROR_FLUSH_SEC` / `MIRROR_HEARTBEAT_SEC` / `MIRROR_TIMEOUT_MS` | (선택) 미러 드레인·하트비트 주기, 요청 타임아웃 (기본 `2`/`30`/`8000`) |
| `TICK_BUDGET_MS` | (선택) 관심 루프 1 tick 예산 (기본 120초 · 30~600초 clamp). 보유 감시·체결 조회·일일손실 청산은 예산 대상이 아니다 |
| `PREMARKET_LLM_PROVIDER` | (선택) 후보 `M` 장전 LLM 섀도 점검. 비움·`off` = 꺼짐(기본) · 구현 값은 `claude-cli` 하나(그 밖 = `CONFIG_INVALID` · 호출 0). **두 PC 중 한 대만 켠다.** 호출은 `claude auth status` 가 Pro/Max 구독을 양성으로 보일 때만이고 API 종량 과금 경로는 봉인한다(§4.9 · 스펙 R8) |
| `DART_API_KEY` / `DART_TIMEOUT_MS` | (선택) 후보 `K` — 2단계 `build-plan` 이 최근 7일 공시 보고서명(P1~P14)이 걸린 종목을 신규 진입 후보에서 뺀다. 비움 = 꺼짐(실패 아님 · exit code 불변). **키가 쿼리스트링에 실려 요청 URL 이 비밀이다** — URL·키를 로그·예외·알림에 싣지 않는다. 조회 실패는 배제 없이 진행(fail-open) + 알림 1줄. 1단계·`apply-plan`·`engine/` 무접촉 |
| `KRX_API_KEY` / `KRX_TIMEOUT_MS` | **(주도주 L1 · 섹터 지도)** 장후 `leader-l1` 판정(DN-8 · 미설정 = 그날 L1 판정 없음 · 기동 게이트 아님)과 후보 `DK` 섹터 지도(전 거래일 · 표시 전용)의 KRX Open API 인증키(각자 발급 · 양도·공유 금지 · 1년 유효 · 키당 10,000회/일 · 서비스별 이용 승인 필요). **헤더 `AUTH_KEY` 로만** 보낸다 — URL·키·응답 본문을 로그·파일에 싣지 않는다. 비움 = 섹터 지도 없음(`NO_KEY`) + L1 판정 없음 · 401·403 = `KEY_REJECTED`. 공용 판독은 `engine/krx.mjs` 1벌 |
| `KIS_APP_KEY_EXPIRES` | (선택) 후보 `DL` — KIS 앱키 만료일 `YYYY-MM-DD`(사용자가 개발자센터 화면 날짜를 적는다 · 접근 토큰 24시간 만료와 무관). GUI 배너 + 텔레그램(D-30·D-7·D-1·당일 각 1회 · 래치 `state/key-expiry-alerts.json`). **표시·알림 전용** — START·장전·데몬·`engine/`·`scripts/` 판독 0. 비움 = 경고 없음 · 설정에서 키를 바꿔 저장하며 만료일을 안 적으면 비워진다 |
| `KRX_API_KEY_EXPIRES` | (선택) 후보 `DL` — KRX 인증키 만료일(발급일+1년 · 연장 시 갱신). 위와 같은 규칙 |
| `STOCK_MARKET_OPEN_OVERRIDE` | (`.env` 설정 대상 아님) GUI 가 `AW-1` 확인에서 `OPEN` 을 받으면 프로세스 env 에 오늘 날짜(`YYYY-MM-DD`)로 심는 값 — 그날 하루만 `isTradingDay` 가 개장으로 답한다(`engine/calendar.mjs::MARKET_OPEN_OVERRIDE_ENV` · §4.7) |

---

## §9. 안전장치 (구현 필수)

1. **`TRADING_MODE=live`는 기본 비활성.** 실전 전환은 명시적 환경변수 + 기동 시 경고 출력.
2. **일일 손실 한도** 도달 시 전량 청산 + 당일 신규 진입 영구 중단.
3. **주문 수량 상한** — 종목당 계획 예산의 100%를 넘는 주문은 엔진이 거부한다.
4. **가격 sanity check** — 시세가 전일종가 대비 ±30% 밖이면 오류로 간주하고 주문하지 않는다.
5. **중복 실행 방지** — 데몬은 PID lock 파일을 쓴다. 두 개가 동시에 돌면 주문이 두 배로 나간다.
6. **주문 실패 3회** 연속 시 해당 종목 거래 중단 + 에스컬레이션.
7. **드라이런 모드** — `--dry-run`으로 주문 전송 없이 전 로직 검증. 신규 전략은 반드시 먼저 드라이런.
8. **기동 시 잔고 대조** — 데몬은 기동 시 KIS 잔고를 1회 조회해 `state/positions.json`과 대조하고, 어긋나면 로그 + 텔레그램 1건으로 경보한다. **자동 보정도, 기동 거부도 하지 않는다.** 감시 루프는 파일에 있는 종목만 순회하므로 파일에 없는 실보유는 손절·익절·청산 어느 경로에도 걸리지 않는데, 잔고 API는 손절선을 모르므로 자동 편입은 무감시를 숨기기만 하고 일일손실 트립 시 사용자의 수동 보유분까지 청산 대상으로 만든다. 기동 거부는 불일치 1건 때문에 정상 감시 중인 포지션까지 무감시로 만든다 — 이 시스템에서 멈춤은 안전이 아니라 손절 상실이다. 유형은 UNTRACKED(잔고에만) / PHANTOM(파일에만) / QTY_OVER / QTY_UNDER 넷이고, `pendingOrder`가 붙은 포지션은 대조에서 제외한다(미체결 구간은 어긋나는 것이 정상이며 `resolvePendingOrders`가 수렴시킨다). **조회 실패는 "불일치 0건"이 아니라 "확인 불가"로 별도 문구를 쓴다.** 판정은 `risk.reconcilePositions`(순수 함수), 드라이런은 대조 자체를 생략한다(가상 포지션이라 항상 불일치 → 오경보가 진짜 경보를 죽인다).

---

## §10. 데이터 출처 (재무 분석용)

- **FnGuide**(`comp.fnguide.com`, `A`+종목코드) — 표준화 연결 재무지표. 가장 신뢰할 만한 1차 정량 출처. 회사 발표와 영업이익 정의가 다를 수 있음(조정 항목 제외 기준).
- **KIS 재무비율 API** — 스크립트로 자동 수집 가능해 토큰이 들지 않는다. **1순위로 사용**.
- **한국경제**(`markets.hankyung.com/stock/<code>/financial-summary`) — 컨센서스 포함. 미래 연도 수치는 추정치.
- 회사 IR 자료 — 헤드라인은 회사 기준이라 긍정 편향 주의.
- **KRX Open API**(`data-dbg.krx.co.kr/svc/apis` · `sto/stk_bydd_trd`·`sto/ksq_bydd_trd`·`idx/kospi_dd_trd`) — 섹터 지도(후보 `DK` · 표시 전용) · **매매 입력**: 주도주 L1 판정(DN-8 · `leader-l1` · §4.11). T-1 까지만 제공(관측 게시 익일 07:40~08:21) · 비상업적 이용 · 원천 재배포 금지 · 화면에 "한국거래소 통계정보" 표기. 업종분류·지수 구성종목 서비스는 없다(소속·분류는 KIS 종목마스터).
- **OpenDART 공시검색**(`/api/list.json`) — 매매 경로에서는 **신규 진입 후보 배제 전용**(후보 `K` · 보고서명 일치 · 공시 본문·경중은 판단하지 않는다). 시장 전체 날짜 조회 + 응답 `stock_code` 필터 · 직렬 호출(분당 1,000회 초과 시 IP 1시간 차단).

시차: 연간 확정 실적 1월 말, 사업보고서(상세 재무상태표) 3월. 회사 발표와 FnGuide가 충돌하면 둘 다 제시하고 기준 차이를 명시한다.

---

## §11. 배포 (Vercel)

> ⚠ **이 절은 재설계(2026-08-10) 이전 구조의 폐기 기록을 담는다.** 현행 설계는 [`SystemDesign.md`](SystemDesign.md) §3.3·§12가 SSOT다. 아래 스냅샷 커밋 경로는 **단계 2에서 Supabase 조회로 대체됐고, 단계 2.5에서 경로 자체가 폐기됐다.** ⛔ 새 코드를 이 절에 맞춰 쓰지 마라 · 폐기된 경로를 되살리지 마라.

- `origin` = `https://github.com/faqwer/Stock.git`, `main` push → Vercel 자동 배포
- Vercel Root Directory: **`frontend`** (모노레포이므로 필수 설정). Framework: Vite
- **소스만 커밋.** `dist/`·`node_modules/`·`.env`·`state/`·`cache/`는 `.gitignore`로 제외. 로컬 빌드는 하지 않는다(Vercel이 빌드)

**폐기 완료 (단계 2 → 2.5):**

- `frontend/public/state/` 스냅샷 커밋 — Electron `webPush.ts`가 `git add/commit/push`로 밀어올리던 경로. **단계 2 S9 에서 `webPush.ts` 를 먼저 없앴고**(`5da2780` · 소비자가 사라진 뒤에도 stale 스냅샷을 자동 커밋하는 것이 위험했으므로), 단계 2.5 에서 `frontend/public/state/` 경로 자체를 없앴다
- `frontend/api/quote.ts`(KIS 서버리스 프록시) — 재설계 원칙 "KIS 앱키는 로컬 `.env`를 벗어나지 않는다"에 정면으로 어긋나 폐기했다(리포에 없다)
- 스냅샷이 **실거래 정산 결과만** 담던 규칙(`--dry-run`은 `snapshot.dryrun.json`으로 갈림, S-3)은 Supabase에서 `dry_run` 컬럼 파티션으로 이어졌다

**새 구조:** 데몬이 자기 Supabase로 push → 웹은 anon 키 + RLS로 **자기 데이터만** 읽는다. 웹 껍데기 한 벌을 모든 사용자가 공유하고, 각자의 프로젝트 URL은 QR 온보딩으로 브라우저에 저장된다.

---

## §12. 면책

본 시스템의 모든 산출물은 정보 제공 목적이며 투자 권유가 아니다. 모의투자 성과는 실거래 성과를 보장하지 않는다(슬리피지·유동성·체결 우선순위 차이). 모든 사용자 노출 산출물에 면책 문구를 포함한다.
