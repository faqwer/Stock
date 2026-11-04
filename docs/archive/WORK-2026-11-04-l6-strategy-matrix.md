# 스펙: 국면 × 전략 매트릭스 백테스트 (후보 `L` 6회차)

> 상태: **✅ 종결 2026-11-04** · 사전 고정 `d553772` → 결과 `ae3916d` · 분석 도구 · 매매 경로 변경 0 · **후속 = 후보 `DN`**(사용자 승인 2026-11-04 · [작업계획](../WORK-2026-11-04-dn-strategy-redesign-plan.md) — §10.4 ⓑ 를 재설계 트랙으로 대체)
> 계기: 사용자 *"하락장 상승장 조정장 횡보장 등록된 모든 전략 다 확인하고 싶은데"*(2026-11-04) — 1~5회차는 출하 기본 매핑(5전략)만 재서 `bollinger-squeeze-breakout`·`macd-cross`·`chaikin-ad-line`·`downtrend-rs-breakout` 이 미측정이었다.
> 선행: [L 1~5회차(아카이브)](WORK-2026-11-03-l-selection-backtest.md) — 재현 규칙(§8.1)·한계·면책은 그쪽이 소유한다.
> 도구: `scripts/analysis/l-matrix.mjs`(호출 0 · KRX 캐시만) — ⛔ `test-gate` 미등록 · ⛔ 캐시 커밋 금지(KRX 약관 §11②)
> ⚠️ **이 문서의 수치는 성과가 아니다.** ⛔ 전략 절대 성과·`live` 근거로 인용하지 마라.

## §10.1 범위 (이 목록 밖은 재지 않는다)

**조합 = 전략 × 그 전략의 `allowed_regimes`** — GUI 가 고를 수 있는 조합 전부(13개). 조합마다 **그 전략 하나만** 켠 설정으로 돈다(다른 국면 매핑 `[]` → 그날은 평가 제외).

| 국면 | 전략 |
|---|---|
| UPTREND (6) | `turtle-20d-breakout` · `volatility-breakout-lw` · `bollinger-squeeze-breakout` · `macd-cross` · `golden-cross-align` · `chaikin-ad-line` |
| SIDEWAYS (4) | `bollinger-squeeze-breakout` · `bollinger-lower-reversion` · `rsi2-pullback` · `chaikin-ad-line` |
| CORRECTION (2) | `bollinger-lower-reversion` · `rsi2-pullback` |
| DOWNTREND (1) | `downtrend-rs-breakout`(허용 목록 1개 · 출하 기본 `active:false` → 사본에서 켠다) |

- **제외:** `core-monthly-factor`(월간 보유 — 1단계 선발·2단계 배정 경로가 아니다 · 별도 도구 필요). 허용 목록 밖 조합(예: 하락장에 `turtle`)은 운영이 금지하므로 재지 않는다.
- **기간:** 1~5회차와 같은 세 기간 — 2016~2019 · 2020-01~2023-10 · 2023-11~2026-11.
- **재현 규칙:** 4회차 §8.1 그대로(운영 `fillSatellites`→`resolveEntryRef`→`planCandidate`→`applyDerivedLines`→`quoteLineViolations`→`resolveIntradayTrigger` · 일봉 진입·청산 근사 · 09:03 = t 시가 · 순 = 총 − 0.25%p).
- **도구 변경 2건(재현 정합 · 결과 불변 확인):** ① 1단계 재현에 **지수 수익률(rs20·rs60)** 을 운영 `market-indicators::indexReturns` 로 공급한다 — 전에는 `null` 이라 DOWNTREND 필터가 전 종목을 걸렀다. rs 는 DOWNTREND 필터·점수·`downtrend-rs-breakout` 만 쓰므로 다른 국면은 불변이다. ② DOWNTREND 정원은 상수(`DOWNTREND_MAX_POSITIONS` · `resolveActiveStrategies` 산출). **4회차 2023~26 재실행이 기록과 일치**(n 371 · 순 −0.35% · turtle +0.11% · LW −1.75%).
- **DOWNTREND 추가 한계:** 진입 마감 11:00 · 손실 청산 재진입 차단(`DE`) · 일일 손실 한도 −2% 는 일봉 재현이 표현하지 못한다(낙관 쪽 편향).

## §10.2 판정 규칙 (실행 전 고정)

조합이 **"일관된 플러스"(`CONSISTENT_PLUS`)** = 세 기간 × 두 가정(진입 봉 저가 = 보수 · 진입 봉 종가 = 낙관) **6칸 모두 순 평균 > 0** 이고 **기간마다 체결 n ≥ 100**.
- n 이 한 기간이라도 100 미만 → `N_SHORT`(판단 불가 · 수치는 관측으로만).
- 그 밖 → `NOT_REPRODUCED`.
- 13개 조합을 동시에 보므로(다중 비교) **한 기간·한 가정만 좋은 조합은 우연으로 본다.** `CONSISTENT_PLUS` 도 "유의한 우위" 가 아니다 — t 와 기간별 크기를 함께 적는다.
- ⛔ 결과를 보고 파라미터·조합을 고르지 마라. 운영 반영(매핑·전략 변경)은 별도 스펙·사용자 판정이다.

## §10.3 결과 (2026-11-04 · 사전 고정 커밋 `d553772` 뒤 실행 · 호출 0 · 2분 20초 · 원자료 `cache/l-backtest/matrix.json`)

**판정(§10.2): `CONSISTENT_PLUS` 1 · `NOT_REPRODUCED` 3 · `N_SHORT` 9.**

순 평균(보수 / 낙관) · 체결 n — 2016~2019 | 2020~2023-10 | 2023-11~2026-11

| 국면 : 전략 | 2016~2019 | 2020~2023-10 | 2023-11~2026-11 | 판정 |
|---|---|---|---|---|
| UP : `turtle-20d-breakout` | **+0.81% / +1.12%** · 149 (t 2.31) | **+0.23% / +0.60%** · 209 (t 1.23) | **+0.06% / +0.32%** · 165 (t 0.70) | ✅ CONSISTENT_PLUS |
| UP : `volatility-breakout-lw` | −1.93% / −0.74% · 120 | −2.63% / −1.58% · 188 | −1.75% / −0.43% · 119 | ❌ NOT_REPRODUCED |
| UP : `chaikin-ad-line` | −1.88% / −1.17% · 111 | −1.60% / −0.12% · 171 | −0.61% / +1.21% · 100 | ❌ NOT_REPRODUCED |
| DOWN : `downtrend-rs-breakout` | −2.51% / −0.73% · 511 (t −14.2) | −2.67% / −1.36% · 396 (t −13.2) | −2.68% / −0.87% · 272 (t −12.3) | ❌ NOT_REPRODUCED |
| UP : `macd-cross` | −0.88% / −0.90% · 46 | −0.32% / −0.02% · 89 | −0.47% / +0.68% · 54 | N_SHORT |
| UP : `golden-cross-align` | −0.59% / +0.12% · 16 | −1.16% / +0.21% · 38 | −0.37% / −0.94% · 29 | N_SHORT |
| UP : `bollinger-squeeze-breakout` | 체결 0 | 1 | 2 | N_SHORT |
| SIDE : `bollinger-squeeze-breakout` | 체결 0 | 2 | 1 | N_SHORT |
| SIDE : `bollinger-lower-reversion` | −1.07% / −1.87% · 17 | −2.35% / −3.29% · 8 | +4.53% / +4.53% · 13 | N_SHORT |
| SIDE : `rsi2-pullback` | −1.94% / −1.96% · 39 | −0.56% / −0.75% · 21 | −0.52% / −1.60% · 23 | N_SHORT |
| SIDE : `chaikin-ad-line` | −1.34% / −1.39% · 24 | −1.79% / −1.79% · 12 | +1.61% / +1.61% · 11 | N_SHORT |
| CORR : `bollinger-lower-reversion` | −0.66% / −1.28% · 62 | +0.40% / +0.32% · 57 | +0.57% / +0.11% · 29 | N_SHORT |
| CORR : `rsi2-pullback` | +0.18% / −0.14% · 100 | −0.55% / −0.58% · 85 | +0.02% / −0.16% · 49 | N_SHORT |

**읽는 법 (사실만):**
1. **6칸 모두 순 플러스는 `UPTREND : turtle-20d-breakout` 하나** — 1~5회차와 같다(단독 설정이라 n 이 조금 다르다). 크기는 기간마다 줄고(+0.81 → +0.23 → +0.06) t 는 2016~19 를 빼면 1.3 미만 — 일관된 약한 플러스이지 유의한 우위가 아니다.
2. **`downtrend-rs-breakout` 은 세 기간 모두 보수 −2.5~−2.7%(t −12~−14) · 낙관에서도 −0.7~−1.4%** — 두 가정 모두 음수인 유일한 대표본(n 272~511) 조합이다. 승률 16~19%. ⚠️ 11:00 진입 마감·손실 재진입 차단·일일 −2% 한도는 재현하지 않았다(§10.1) — 셋 다 거래를 **줄이는** 장치라 손실 거래 일부를 거를 수는 있으나, 낙관 가정에서도 음수다. 운영 출하 기본은 `active:false`(꺼짐)다.
3. **`volatility-breakout-lw`·`chaikin-ad-line`(상승장)은 보수에서 세 기간 모두 음수** — 낙관 가정에서 일부 플러스로 바뀌는 것은 일봉 순서 모호성(§8.4) 때문이다. LW 와 같은 진입식인 `downtrend-rs-breakout` 도 같은 결이다.
4. **`bollinger-squeeze-breakout` 은 세 기간 합쳐 체결 6건** — 계획 단계 제외 사유가 전부 `STRATEGY_CONDITION` 이다. 조건(전일 밴드폭이 126일 **최저** · 거래량 ≥ 20일 평균)이 **풀(전 거래일 거래량 상위 30/시장)과 구조적으로 어긋난다** — 거래량이 몰린 종목은 밴드가 좁지 않다. 운영에서 켜도 거의 매매하지 않을 것이다(성과 판정 불가).
5. **횡보장·조정장 전략은 전부 n < 100** — 그 국면 평가일이 적고(SIDEWAYS 55~84일) 조건 부합도 드물다. 수치는 관측으로만.
6. 재현 범위의 한계(§10.1 · 아카이브 §8.1)는 그대로다. ⛔ 이 수치를 성과·`live` 근거로 인용하지 마라.

## §10.4 다음 (사용자 판정)

- ⓐ 기록만 남기고 닫는다(아카이브).
- ⓑ 운영 반영 검토 스펙 — 예: 상승장 매핑에서 LW·chaikin 제외 · 하락장 전략을 켜지 않는다(이미 출하 기본 꺼짐) — ⚠️ 매매 규칙 변경이라 기획자 스펙·사용자 승인 대상.
- ⓒ 분봉 원천 실측(LW·`downtrend-rs-breakout` 의 진입 봉 순서 모호성 제거 · KIS 호출 증가 = 제0원칙 승인 대상).

※ 정보 제공 목적이며 투자 자문이 아닙니다. 과거 재현은 미래 성과를 보장하지 않습니다.
