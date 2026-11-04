# 스펙: 국면 × 전략 매트릭스 백테스트 (후보 `L` 6회차)

> 상태: **사전 고정 2026-11-04 — 실행 전 커밋** · 분석 도구 · 매매 경로 변경 0
> 계기: 사용자 *"하락장 상승장 조정장 횡보장 등록된 모든 전략 다 확인하고 싶은데"*(2026-11-04) — 1~5회차는 출하 기본 매핑(5전략)만 재서 `bollinger-squeeze-breakout`·`macd-cross`·`chaikin-ad-line`·`downtrend-rs-breakout` 이 미측정이었다.
> 선행: [L 1~5회차(아카이브)](archive/WORK-2026-11-03-l-selection-backtest.md) — 재현 규칙(§8.1)·한계·면책은 그쪽이 소유한다.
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

## §10.3 결과

(실행 후 기록)

※ 정보 제공 목적이며 투자 자문이 아닙니다. 과거 재현은 미래 성과를 보장하지 않습니다.
