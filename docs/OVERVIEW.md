# 프로젝트 한 장 지도 — 지금 어디까지 왔고 무엇이 돌아가는가

> **왜 이 문서가 있나** — 스펙 ④ 가 13회차 개정까지 오면서 문서가 길어졌다.
> 이건 **개요 전용**이고 판단 근거는 담지 않는다. 상세는 각 문서가 소유한다:
> 운영 상태 [`STATUS.md`](STATUS.md) · 배포·데이터 [`SystemDesign.md`](SystemDesign.md) ·
> 엔진 내부 [`ARCHITECTURE.md`](ARCHITECTURE.md) · 다음 후보 [`WORK-NEXT-backlog.md`](WORK-NEXT-backlog.md).

---

## 1. 한 줄 요약

국내 주식 **자동매매(모의) 시스템**. 내 PC 의 데몬이 KIS 모의계좌로 실주문을 내고,
손절·익절을 감시하고, 상태를 내 Supabase 로 단방향 push 하면, Vercel 웹에서 **읽기만** 한다.
지금 모드는 `paper` 이고 **`live` 는 미승인**이다.

---

## 2. 하루가 어떻게 흐르는가 (런타임)

```
08:30  장전 브리핑  [현재 보류 — 아래 §5]
       market-regime-analyst → stock-screener → fundamental-analyst → trade-strategist
       → apply-plan.mjs 가 검증 → state/plan-YYYY-MM-DD.json
       ※ 지금은 LLM 대신 룰(premarket.mjs)이 이 자리를 대신한다

08:50  데몬 START   GUI 가 떠 있으면 자동 (checkStartBlocked 게이트 통과 시) · 웹 START 는 불가

09:00~15:30  장중 집행  ★ LLM 0토큰 ★
       데몬 tick: 보유 10초 / 관심 60초 폴링
         ├ 손절 판정  ← 항상 익절보다 먼저
         ├ 익절·트레일링 판정
         ├ 진입 판정 (계획의 후보 + 게이트 통과분만)
         ├ KIS 주문 → 카카오톡 알림
         └ Supabase 미러 push → 웹 뷰어 / 클라우드 감시자
       ※ 관심 루프에만 TICK_BUDGET_MS(기본 120초) 예산 · 보유 감시는 예산 대상 아님

15:40  장후 정산
       ① settle-day.mjs   정산 + 스냅샷 + 캔들 수집(보유·포착 ~2분 + 유니버스 ~2분)
       ② rollover-lines.mjs  익일 손절·익절선 재배치 (하루 1회 · 멱등 아님)
       ③ core-monthly.mjs   월간 코어 편성 — 발동 조건은 스스로 판정(아니면 즉시 no-op)
       ④ 국면 변경·룰 처리 불가 포지션이 있을 때만 trade-strategist 호출
```

**세 가지만 기억하면 된다**
1. **판단은 장전에 한 번, 장중은 결정론적 엔진**이 돈다 (제1원칙 — 토큰 예산).
2. **START 는 로컬 GUI 만, STOP 은 웹도 가능** (RLS 로 DB 가 강제한다).
3. **손절이 항상 먼저**고, 손절선은 **상향만** 허용된다.

---

## 3. 조각들이 어떻게 붙어 있나

```
  [내 PC]                                  [클라우드]                  [내 폰/브라우저]

  GUI (Electron)  ──기동/정지──▶ 데몬 ──push──▶ Supabase ──읽기──▶ 웹 뷰어 (Vercel)
   · 전략 편집(GUI 전용)          │             │  · RLS 로 격리        · 읽기 전용
   · 장전 브리핑 실행             │             │  · 감시자 Edge Fn      · STOP 만 가능
   · .env 편집 · QR 온보딩        │             └──카톡 경보◀──┘
                                  ▼
                              KIS 모의계좌 (앱키는 로컬 .env 를 벗어나지 않음)
```

- **GUI 는 웹의 상위집합**이다. 웹에 화면을 만들면 GUI 에도 같은 화면이 있어야 한다.
- **웹은 `positions`·`watchlist` 를 60초 폴링으로만 읽는다** — Realtime 구독은 금지(DELETE 가 RLS 를 우회한다).
- **여러 명이 각자 복제해 쓴다** — 각자 PC·각자 Supabase·각자 계좌. 회원·권한·키 위탁이 없다.

---

## 4. 개발이 어떻게 흐르는가 (지금 여기)

### 4.1 전략 엔진 5단계 트랙

`TradingStrategy.md` 원문 검수(2026-08-26)에서 나온 분해다. **자금이 위에서 아래로 흐르므로 순서가 의미를 갖는다.**

| 단계 | 내용 | 상태 |
|---|---|---|
| ① 지표 계층 | RSI·볼린저·MACD·ATR 등 파생 | 미착수 (부작용 없어 단독 착수 가능) |
| ② 자금 구조 | 코어/새틀라이트 분리 + 국면 노출 상한 | ✅ **종결** (`2b95af9` · 아카이브) |
| ③ 월간 트랙 | 팩터 스코어링 · 고정 유니버스 · 월 경계 트리거 | ✅ **종결** (`9d8986f`+`ecf45e1` · 아카이브) |
| ④ **다전략 구조** | `settings` 복수화 · 후보당 전략 배정 · GUI 복수 선택 | 🔵 **여기 — 13회차 개정 완료 · 리뷰 없이 구현 착수 허가 · §14 선행 3건 완료(미커밋)** |
| ⑤ 일간 전략 | 터틀 · ORB · 볼린저 · RSI2 · MACD 등 | 미착수 (④ 위에서만 의미가 있다) |

### 4.2 스펙 하나가 도는 사이클 (워크플로우 D)

```
 trading-planner (스펙 작성/개정)
        │
        ▼
 code-reviewer (리뷰)  ──차단 있음──▶ 다시 planner 로  ← ④ 가 지금 10바퀴 돌았다
        │ 차단 0
        ▼
 trading-engineer (구현) + dashboard-designer (UI)
        │
        ▼
 code-reviewer (구현 리뷰) ──차단 있음──▶ 구현으로 복귀
        │ 차단 0
        ▼
 git-release-manager (커밋·배포 · 사용자 요청 시)
        │
        ▼
 docs/archive/ 로 이관  ← "작업이 끝나면" = 승인이 아니라 커밋까지
```

**④ 의 차단 추이:** 6 · 6 · 7 · **14** · 3 · 6 · 4 · 2 · 3 · 4 · 2 · **2(문서 잔재)** · 13회차 정정 완료 (12회 리뷰)

4회차의 14 는 ②·③ 이 **구현 0줄인 채로** ④ 가 그 위에 얹혀 있었기 때문이다.
②·③ 을 실제로 구현한 뒤 실측이 가능해지며 정리됐다 — **이것이 "승인된 스펙을 구현 전에
아카이브로 옮기지 마라" 규칙이 생긴 사건**이다. 12회차 리뷰가 *"정정 후 리뷰 없이 구현
착수 허가"* 로 판정했고, 13회차가 그 정정 조건(파일명·라인번호 mechanical 대체)을 채웠다.

### 4.3 ④ 가 실제로 바꾸는 것 (한 문단)

지금은 **국면 하나에 전략 하나**다. ④ 는 이걸 **국면 하나에 전략 여럿**으로 연다.
DB `settings` 의 `<regime>_strategy_key` 단수 컬럼이 **배열 + 국면 정원 + 국면 노출 상한**이 되고,
장전에 후보마다 전략이 하나씩 배정되며(`plan.candidates[].strategyKey`),
진입 시 그 전략이 포지션에 박혀(`positions[].strategy_key`) **이후 바뀌지 않는다**.
손대는 곳: 스키마 · `resolveActiveStrategies` · build-plan 배정 · apply-plan 검증 4곳 ·
데몬 일일손실 복수화 + 전략별 정지 게이트 · rollover 전략 보존 · GUI 편집 화면.
**`frontend/` 는 0줄**(미러가 배열을 push 하지 않아 웹은 배열을 못 본다 — 백로그 Z-1).

### 4.4 지금 당장의 다음 액션

- **구현 착수 허가 완료** (12회차 리뷰 · 13회차 정정). 착수 전 스펙 **§16 "13회차 필수 확인"** 부터 읽는다.
- **§14 선행 3건 완료 · 미커밋** (2026-09-02): `strategyToParams` 이관 (`engine/state.mjs:122`) ·
  `supabase/migrations/0017_multi_strategy_settings.sql` · `seed-strategies.mjs` 코어 상수 시딩.
- **남은 구현:** `trading-engineer` 가 §14 배정표 순서대로 — `loadSettings` → `resolveActiveStrategies` →
  `currentRegimeParams` + `daemon.mjs:1445` 일일손실 복수화 + §7.4b tick 정지 게이트 → `strategyEligible` +
  `assignByPriority` → `computeCapitalPlan` → apply-plan 4곳 → `rollover-lines.mjs` → `notifyKakaoBlock`.
  UI 는 `dashboard-designer` 가 GUI `StrategiesView` 확장(§10.3).

---

## 5. 지금 **멈춰 있는** 것들 — 되짚지 마라

| 항목 | 상태 |
|---|---|
| **장전 브리핑 트랙 전체** | 보류 (2026-08-13 사용자 결정). `state/regime.json` 이 2026-08-07 에 멈춘 건 **의도된 상태**다 — 화면이 경고해도 브리핑을 돌려 고치지 않는다 |
| **`live` 전환** | 미승인. 전환하려면 별도 스펙(F·H-2·UNTRACKED 소액 실측) |
| **Y-2** (③ 미완) | 월중 배율 축소 매도 미배선. 멱등 규약이 없어 개발자가 멈췄고 리뷰어가 옳다고 판정했다 — 기획자 확정 대상 |
| **Y-6** (⚠️ 브리핑 재개 선결) | `capitalPlan.forcedRebalance` 가 팩터 스냅샷과 미대조 — LLM 경로가 열리면 임의 종목이 코어로 들어갈 수 있다 |
| **Z-1** | 미러가 settings 배열을 push 하지 않는다 (표시 축 · 매매 무관) |

---

## 6. 이 문서를 어떻게 갱신하나

**트랙 단계가 바뀌거나(④ → ⑤), 런타임 플로우가 바뀌거나, 보류 항목이 열릴 때만** 고친다.
회차별 리뷰 내용·차단 항목·근거는 **여기에 적지 않는다** — 스펙 §18~§24 와 `STATUS.md` 가 소유한다.

## 면책

본 문서는 시스템 개요 기록이며 투자 자문이 아니다. 모의투자 성과는 실거래를 보장하지 않는다.
