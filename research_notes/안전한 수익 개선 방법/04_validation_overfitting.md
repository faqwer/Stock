# 백테스트 과적합 회피와 전략 개선의 검증 방법론 (1인 개발자 · 국내 주식 롱온리 · 모의→소액 실거래)

> 맥락: 1인 개발 · KOSPI/KOSDAQ 롱온리 · 평균 노출 약 10% · 일봉 시뮬레이터와 일부 1분봉 · 2017~2026 구간에서 변형 수십 개를 시험함 · 최근 거래정지 종목을 가격 0 으로 매도하는 시뮬레이터 결함이 있었음.
> 표기: "출처" 가 붙은 항목은 원문(PDF 본문을 직접 텍스트로 추출해 확인한 것 포함)이나 2차 요약에서 확인한 사실이다. "추론" 은 이 노트 작성자가 계산하거나 해석한 것이다. 수치 계산(E[max]·MinBTL·MinTRL 표)은 논문 공식에 값을 넣어 직접 계산했다.

## 1. 다중검정과 과적합 — DSR · PBO(CSCV) · t>3 장벽 · 발표 후 감쇠, 그리고 시행 횟수가 적당할 때 적용하는 법

### Takeaway
변형을 N개 시험하고 가장 좋은 것을 고르면, 실력이 전혀 없어도 그 "최고값" 은 기대 Sharpe 가 부풀려진다. 그러니 **시행 횟수 N 을 기록하지 않은 백테스트는 평가할 수 없다.** 수십 개 변형을 시험했다면 연환산 Sharpe 1 수준의 IS(표본 내) 결과는 운만으로도 나온다. 실용적인 기준은 세 가지다. ① 모든 시행을 기록해 N 과 Sharpe 분산을 남긴다 → DSR ≥ 0.95. ② 변형 집합이 10개를 넘으면 CSCV 로 PBO 를 구한다. ③ 단일 지표의 t 값은 3 이상을 요구한다.

### Cited Findings
**Deflated Sharpe Ratio (Bailey & López de Prado, 2014, Journal of Portfolio Management)**
- DSR 은 성과를 부풀리는 두 주요 원인을 보정한다. 하나는 다중검정 아래의 선택편향이고, 다른 하나는 비정규 수익 분포다. — [Bailey & López de Prado, DSR 원문 PDF](https://www.davidhbailey.com/dhbpapers/deflated-sharpe.pdf)
- 저자들은 백테스트에서 가장 중요한데도 거의 보고되지 않는 정보가 "시도한 시행 횟수" 라고 지적한다. 탐색 범위를 통제하지 않은 백테스트는 성과가 아무리 좋아도 무가치하다고 단언한다. — [DSR 원문](https://www.davidhbailey.com/dhbpapers/deflated-sharpe.pdf)
- 기대 최대 Sharpe(기각 임계값) 공식은 SR₀ = √V[{SRₙ}] · [(1−γ)Φ⁻¹(1−1/N) + γΦ⁻¹(1−1/(N·e))] 이다. γ≈0.5772 는 오일러–마스케로니 상수, V 는 시행들의 Sharpe 분산이다. DSR 은 이 SR₀ 을 임계값으로 하는 PSR 이다. PSR = Φ[(SR̂−SR₀)√(T−1) / √(1 − γ₃·SR̂ + (γ₄−1)/4·SR̂²)] 이며, 왜도 γ₃·첨도 γ₄·표본길이 T 를 반영한다. — [DSR 원문](https://www.davidhbailey.com/dhbpapers/deflated-sharpe.pdf), [Wikipedia: Deflated Sharpe ratio](https://en.wikipedia.org/wiki/Deflated_Sharpe_ratio), [endgame 구현](https://endgame-ml.readthedocs.io/en/latest/_modules/endgame/utils/sharpe.html)
- 원문의 수치 예는 국채 경매 계절성이다. 5년 일봉에서 SR 2.5 를 찾았지만 투자자가 기각한다. 참 SR>0 일 확률이 약 90% 에 그쳐 95% 기준에 미달했기 때문이다. 같은 발견을 N=46 개의 독립 시행 뒤에 했다면 DSR 0.9505 로 통과했을 것이다. 수익이 정규분포였다면 N=88 까지 허용됐다. 즉 **비정규성(음의 왜도·두꺼운 꼬리)과 시행 횟수를 함께 봐야 한다.** — [DSR 원문](https://www.davidhbailey.com/dhbpapers/deflated-sharpe.pdf)
- 시행끼리 독립이 아닐 때 "유효 독립 시행 수" N 을 추정하는 방법은 부록 3 에 있다(시행 간 평균 상관 ρ̄ 를 쓴다). — [DSR 원문](https://www.davidhbailey.com/dhbpapers/deflated-sharpe.pdf)
- "언제 시험을 멈출까" 에 대해 저자들은 1/e 법칙(비서 문제)을 제시한다. 이론적으로 정당한 설정 집합에서 약 37% 를 무작위로 시험하고, 그 뒤로는 그때까지의 최고를 처음 넘는 설정에서 멈춘다. 또 "실험은 사전에 계획해야 하고, 어떤 실험을 할지는 계산력이 아니라 투자 이론이 정해야 한다" 고 한다. — [DSR 원문](https://www.davidhbailey.com/dhbpapers/deflated-sharpe.pdf)
- hold-out(단일 OOS 분할)은 과적합을 막지 못한다. hold-out 을 20번쯤 반복하면 95% 신뢰수준에서도 거짓양성은 "예상되는 일" 이 된다. — [DSR 원문](https://www.davidhbailey.com/dhbpapers/deflated-sharpe.pdf)

**Probability of Backtest Overfitting / CSCV (Bailey, Borwein, López de Prado, Zhu, 2015~2017, Journal of Computational Finance)**
- PBO 의 정의는 이렇다. IS 에서 최적으로 선택된 설정이 OOS 에서 N개 설정의 중앙값 아래로 떨어질 확률. — [PBO 원문 PDF](https://www.davidhbailey.com/dhbpapers/backtest-prob.pdf), [R pbo 패키지 문서](https://search.r-project.org/CRAN/refmans/pbo/html/pbo.html)
- CSCV 절차는 다음과 같다. T×N 수익 행렬(행=기간, 열=변형)을 짝수 S 개의 행 블록으로 자른다. S/2 블록 조합마다 IS 로 최적 변형을 고르고, 나머지 S/2 블록(OOS)에서의 상대순위 ω 를 logit λ=ln(ω/(1−ω)) 로 바꾼다. PBO 는 λ≤0 인 비율이다. S=16 이면 12,780 개 조합이 나온다. 저자들은 4년 일봉이면 S=16 이 분기 단위 분할이어서 계열상관을 보존한다며 S=16 을 권장한다. — [PBO 원문](https://www.davidhbailey.com/dhbpapers/backtest-prob.pdf)
- 판정 기준: 원문은 Neyman–Pearson 관행에 따라 "PBO 가 0.05 를 넘으면 기각하는 것이 관례적 접근" 이라고 적는다. 예시로 PBO 74%(과적합)와 실제 전략의 PBO 0.04%(과적합 아님)를 든다. — [PBO 원문](https://www.davidhbailey.com/dhbpapers/backtest-prob.pdf). (주의: "PBO>0.5 면 과적합" 이라는 실무 통설은 원문에서 확인되지 않았다.)
- **N 이 작으면 PBO 를 쓰기 어렵다.** 순위 ω 가 취할 수 있는 값이 몇 개뿐이라 logit 분포가 불연속해진다. 0.1 단위 민감도를 원하면 N≫10 이 필요하다. 또 CSCV 는 T/2 로 비교하므로 "투자자가 모델 선택에 쓰는 관측 수의 두 배" 를 T 로 잡아야 한다. — [PBO 원문](https://www.davidhbailey.com/dhbpapers/backtest-prob.pdf)
- 한계(원문 §5.2) 세 가지. ① 실제로 한 시행을 전부 넣어야 한다. 숨기면 과적합이 과소추정된다(file drawer). 가이드 탐색(최적화기)은 중간 단계가 아니라 수렴한 최종 결과를 열로 넣는다. ② **백테스트 자체의 정확성(거래비용 오류, 그 시점에 없던 데이터 사용)은 전혀 평가하지 못한다.** ③ 표본 밖에서 일어난 구조변화는 잡지 못한다. — [PBO 원문](https://www.davidhbailey.com/dhbpapers/backtest-prob.pdf)

**최소 백테스트 길이 MinBTL (Bailey, Borwein, López de Prado, Zhu, 2014, Notices of the AMS, "Pseudo-Mathematics and Financial Charlatanism")**
- 데이터가 5년뿐이면 독립 설정을 45개 넘게 시험해서는 안 된다. 그 정도만 시험해도 IS Sharpe 1·OOS Sharpe 0 인 전략이 거의 확실히 나온다. 2년 백테스트에서는 독립 설정 7개만으로 IS 최대 Sharpe 의 기대값이 1 이 된다. — [Bailey et al. 2014 원문 PDF](https://carmamaths.org/jon/backtest.pdf)
- 근사 상한은 MinBTL < 2·ln(N) / E[max_N]² (연 단위)이다. MinBTL 은 "필요조건이지 충분조건이 아니다". 7개의 이진 파라미터(2⁷=128 조합)만으로 기대 최대 Sharpe 가 2.6 을 넘는다. — [Bailey et al. 2014](https://carmamaths.org/jon/backtest.pdf)
- 랜덤워크 1,000일(약 4년)에 계절성 전략(진입일·보유기간·손절·방향)을 최적화하면 SR 1.27 이 나온다. PSR 통계량은 2.83(참 SR<0 일 확률 1% 미만)인데 실제 효과는 0 이다. — [Bailey et al. 2014](https://carmamaths.org/jon/backtest.pdf)
- **기억(평균회귀·구조적 상쇄)이 있는 시계열에서는 IS 최적화가 OOS 성과를 오히려 음수로 만든다.** IS 를 최적화할수록 OOS 가 나빠지는 유의한 음의 선형관계가 생긴다. 이런 "보상 효과" 의 원인으로 과밀 거래, 대조정, 경기순환, 버블 붕괴, 구조변화를 든다. — [Bailey et al. 2014](https://carmamaths.org/jon/backtest.pdf)

**Harvey, Liu & Zhu (2016, RFS) · Harvey & Liu (2015, JPM "Backtesting")**
- 광범위한 데이터 마이닝을 감안하면 새로 발견한 팩터는 t-ratio 3.0 을 넘어야 한다. 관례적 t>2.0 은 "통계적으로 거의 의미가 없다". — [NBER w20592](https://nber.org/papers/w20592), [SSRN 2513152](https://papers.ssrn.com/abstract=2513152)
- 반론: Andrew Chen(Fed, 2021)은 t 장벽 3.0 이 FDR 5% 이하에 해당한다는 수치는 인정한다. 다만 "대부분의 발견이 거짓" 이라는 결론은 그 수치로 뒷받침되지 않는다고 본다. — [Chen 발표자료](https://business.unl.edu/academic-programs/departments/finance/about/seminar-series/documents/AndrewChen2.pdf)
- Harvey & Liu "Backtesting" 은 Sharpe→t→다중검정 보정 p→t→Sharpe 로 되돌려 "헤어컷" 을 구한다. 독립 시험 N=10 이면 단일검정 p=0.05 가 보정 후 p≈0.401 이 된다. Bonferroni 는 p×M, Holm 은 순차, BHY 는 FDR 통제 방식이다. — [Harvey & Liu 2015 PDF](https://people.duke.edu/~charvey/Research/Published_Papers/P120_Backtesting.PDF)
- **헤어컷은 비선형이다.** 연 Sharpe 가 0.4 미만이면 헤어컷이 거의 항상 50% 를 넘고 때로 훨씬 크다. Sharpe 가 1.0 을 넘으면 헤어컷은 최대 25% 다. 그래서 일괄 50% 할인은 약한 전략에는 너무 관대하고 강한 전략에는 너무 가혹하다. — [Harvey & Liu 2015](https://people.duke.edu/~charvey/Research/Published_Papers/P120_Backtesting.PDF)
- 원문 예시: 연 SR 1.0, 120개월, 월 자기상관 0.1, 시험 100개, 전략 간 평균상관 0.4 이면 자기상관 보정 SR 은 0.912 다. BHY 보정 후에는 0.438(헤어컷 52.0%)이 된다. 300개 시험·240개월·변동성 10% 기준으로 최소 월수익 장벽은 단일검정 0.365%(연 4.4%), BHY 0.616%(연 7.4%)다. — [Harvey & Liu 2015](https://people.duke.edu/~charvey/Research/Published_Papers/P120_Backtesting.PDF)

**McLean & Pontiff (2016, Journal of Finance)**
- 횡단면 예측변수 97개를 분석했더니 포트폴리오 수익이 **표본 밖(발표 전)에서 26% 낮았고 발표 후에는 58% 낮았다.** 표본 밖 감소분은 데이터 마이닝 효과의 상한 추정이다. 발표 정보를 이용한 거래로 인한 감소는 32%(58%−26%)로 추정된다. IS 수익이 높았던 예측변수일수록 발표 후 더 많이 감소했고, 고유위험이 크고 유동성이 낮은 종목에 집중된 포트폴리오에서 수익이 높았다. — [McLean & Pontiff 2016 PDF(Gwern 사본, 초록 직접 확인)](https://www.gwern.net/doc/economics/2016-mclean.pdf), [RePEc 서지](https://econpapers.repec.org/RePEc:bla:jfinan:v:71:y:2016:i:1:p:5-32)

**대규모 실증: Quantopian (Wiecki et al., 2016, "All that Glitters Is Not Gold")**
- OOS 가 6개월 이상인 알고리즘 888개를 보니 백테스트 Sharpe 의 OOS Sharpe 설명력이 R² < 0.025 였다. 백테스트를 많이 돌린 알고리즘일수록 IS–OOS 괴리가 컸다. 변동성·최대낙폭 같은 고차 지표가 Sharpe 보다 예측력이 있었다. 비선형 ML 분류기는 R²=0.17 이었다. — [Quantpedia 요약](https://quantpedia.com/quantopians-academic-paper-about-in-vs-out-of-sample-performance-of-trading-alg/), [논문 PDF 사본](https://c.mql5.com/forextsd/forum/208/All%20that%20Glitters%20Is%20Not%20Gold%20-%20Comparing%20Backtest%20and%20Out-of-Sample%20Performance%20on%20a%20Large%20Cohort%20o.pdf)

### Inferences
- **시행 수에 따른 운의 크기 (계산).** 시행들의 Sharpe 표준편차 σ 에 곱하는 E[max] 배수와 MinBTL(IS 연 SR 1 이 순수한 운일 수 있는 백테스트 연수) 은 다음과 같다. N=5 → 1.19 / 1.4년. N=10 → 1.58 / 2.5년. N=20 → 1.90 / 3.6년. N=30 → 2.07 / 4.3년. N=50 → 2.28 / 5.2년. N=100 → 2.53 / 6.4년. N=200 → 2.77 / 7.7년. (공식에 값을 넣어 직접 계산했고, N=45→약 5년이라는 원문 예시와 맞는다.) 2017~2026(약 9.5년)에 "독립 변형" 이 수십 개라면 IS 연 SR 1 은 운으로 설명 가능한 경계에 있다. **IS 연 SR 1.5 이상이면서 DSR 을 통과해야** 의미가 있다.
- **변형이 수십 개일 때 실무 절차 (추론).** ① 지금까지 돌린 모든 변형의 일별 수익 시계열을 한 행렬로 보관한다(실패작 포함). 이것이 DSR 의 N·V[SR] 와 PBO 의 입력이다. ② 변형 간 평균 상관 ρ̄ 로 유효 N 을 줄인다(같은 신호의 파라미터 미세조정은 거의 1개로 친다). ③ 채택 후보의 DSR ≥ 0.95 를 요구한다. ④ N≥10~16 이면 S=16 CSCV 로 PBO 를 계산하고 0.05~0.1 이하를 요구한다. N 이 그보다 작으면 PBO 대신 DSR 과 다중검정 보정 t 로 판단한다.
- **이 시스템 특유의 함정 (추론).** 노출이 평균 10% 뿐이라 일별 수익의 대부분이 0 근처다. 이러면 Sharpe 가 거래 수 몇십 건에 좌우되고 왜도·첨도가 커진다. DSR 은 첨도가 클수록 임계를 높이므로 반드시 왜도·첨도를 넣어 계산해야 한다. 거래 단위 수익으로 t 를 구할 때는 동시 보유 거래 간 상관(같은 날 같은 국면)을 무시하면 t 가 과대평가된다.
- McLean–Pontiff 의 "표본 밖 −26%" 는 학술 논문, 즉 사전 검증을 거친 경우의 수치다. 개인이 수십 개 변형에서 고른 규칙이라면 IS 대비 실거래 감소폭이 그보다 클 것으로 보수적으로 가정하는 편이 맞다. 예컨대 IS 초과수익의 절반 이상이 사라진다고 가정하고 그래도 비용 뒤에 플러스인지 확인한다.

### Gaps
- PBO 의 "실무 통용 임계값(0.5 등)" 을 1차 문헌에서는 확인하지 못했다. 원문에서 확인된 것은 0.05 기각 관행뿐이다.
- DSR 원문 수치 예의 정확한 입력값(N, V[SR], 왜도·첨도)은 PDF 수식이 텍스트 추출에서 깨져 확인하지 못했다. T=1250(5년 일봉)·N=46 에서 0.9505·정규 가정이면 N=88 만 확인했다.
- 소표본(거래 수 < 100) 롱온리 단기 전략에 DSR·PBO 를 적용한 실증 연구는 찾지 못했다.

## 2. Walk-forward / OOS 설계, CPCV, 최소 백테스트 길이 — Sharpe 1.0~1.5 를 믿으려면 OOS 가 얼마나 필요한가

### Takeaway
단일 hold-out 과 walk-forward 는 "시행 1회" 를 가정하므로 다중검정을 통제하지 못한다. Purging·embargo 를 넣은 조합형 CV(CPCV)는 합성 실험에서 거짓 발견을 더 잘 막았다. 통계적으로 연 Sharpe 1.0 이 0 보다 크다고(95%, 단측, 정규 가정) 말하려면 단일 전략 기준 약 2.7년의 실적이 필요하다. 다중검정을 반영해 t≥3 을 요구하면 SR 1.0 은 약 9년, SR 1.5 는 약 4년이 필요하다. 그러니 **모의투자 몇 달로는 Sharpe 1~1.5 를 "증명" 할 수 없다.** 모의 기간의 역할은 수익 증명이 아니라 **구현 동등성(백테스트와 같은 행동을 하는가) 검증**이다.

### Cited Findings
- hold-out 은 모델 선택 전에 시도한 시행 수를 고려하지 않는다. 그래서 백테스트의 대표성을 평가할 수 없다. — [Bailey et al. 2014](https://carmamaths.org/jon/backtest.pdf)
- 이미 전체 표본을 본 연구자가 "보류(hold-out)" 하는 것은 신뢰성 문제가 있다. Leinweber & Sisk 는 학회에서 전략을 공개하고 6개월 뒤 순수 OOS 로 결과를 내겠다고 예고했는데, 이를 "model sequestration" 이라 불렀다. — [Bailey et al. 2014](https://carmamaths.org/jon/backtest.pdf)
- Arian, Norouzi Mobarekeh, Seco (2024, Knowledge-Based Systems): 합성 통제 환경에서 CPCV 가 전통적 방법보다 과적합 위험을 더 줄였다(PBO 가 낮고 DSR 통계량이 높았다). Walk-forward 는 거짓 발견 방지에서 더 나빴고 시간적 변동이 컸다. Purged K-Fold 와 K-Fold 는 성능이 비슷했다. 다만 확인한 것은 초록과 2차 요약뿐이다. — [초록 미러](https://bohrium.dp.tech/paper/arxiv/324dfd175c19894198c6e870b5d6427eec1a3ff441baa75b0dbd5e856e73e5f8), [arXiv 2512.12924 의 인용](https://arxiv.org/pdf/2512.12924)
- Purging 은 학습셋에서 테스트셋과 라벨 기간이 겹치는 관측을 제거하는 것이다. Embargo 는 테스트셋 **뒤에** 완충 구간을 두는 것이다. CPCV 는 여러 학습/테스트 분할을 만들고 두 처리를 함께 적용한다. — [Wikipedia: Purged cross-validation](https://en.wikipedia.org/wiki/Purged_cross-validation)
- Walk-forward 는 여전히 업계 표준으로 인식되며, 현실적 거래 흐름을 모사한다는 장점이 있다. — [arXiv 2512.12924](https://arxiv.org/pdf/2512.12924)
- PSR/최소 실적 길이(MinTRL)는 Bailey & López de Prado, "The Sharpe ratio efficient frontier"(Journal of Risk, 2012)에서 나왔다. 왜도가 음일수록, 꼬리가 두꺼울수록, 신뢰수준이 높을수록, 기준 SR 이 관측 SR 에 가까울수록 필요한 길이가 길어진다. 기준 SR 은 수익과 같은 주기(비연환산)로 넣어야 한다. — [Journal of Risk](https://www.risk.net/journal-risk/2223785/sharpe-ratio-efficient-frontier), [R PerformanceAnalytics MinTrackRecord](https://rdrr.io/pkg/PerformanceAnalytics/man/MinTrackRecord.html), [arXiv 2101.07217](https://arxiv.org/pdf/2101.07217)
- Arnott·Harvey·Markowitz 의 프로토콜에 따르면 이미 데이터를 다 본 뒤라 "진짜 OOS" 는 없다. 그러니 실거래 데이터와 새로 생기는 과거 데이터를 아껴 둬야 하고, 실거래 결과를 보고 모델을 고치지 말아야 한다. — [Alpha Architect 요약](https://alphaarchitect.com/2018/12/17/protocol-to-prevent-quants-gone-wild/), [원문 PDF](https://people.duke.edu/~charvey/Research/Published_Papers/P138_A_backtesting_protocol.pdf)
- CSCV 는 T/2 블록끼리 비교하므로, T 를 모델 선택에 쓰는 관측 수의 두 배로 잡아야 한다. — [PBO 원문](https://www.davidhbailey.com/dhbpapers/backtest-prob.pdf)

### Inferences
- **필요 기간 표 (계산 · 정규 일별 수익 · 252일/년 · 기준 SR 0 · 95% 단측 MinTRL 공식).** 연 SR 0.5 → 약 10.8년. 연 SR 1.0 → 약 2.7년(684거래일). 연 SR 1.5 → 약 1.2년. 연 SR 2.0 → 약 0.7년. t≥3(다중검정 장벽, t≈SR·√년)을 요구하면 SR 1.0 은 9년, SR 1.5 는 4년, SR 2.0 은 2.25년이다. 음의 왜도·높은 첨도(손절형 단기 전략의 전형)가 있으면 이보다 길어진다.
- **이 시스템에 맞춘 설계 제안 (추론).**
  1. 2017~2026 을 시간 순서 3구간으로 나눈다. 예: 개발 2017~2022 / 검증 2023~2024 / 봉인 2025~2026. **봉인 구간은 변형마다 열지 않는다.** 최종 후보 1~2개에만 단 한 번 연다. 이미 연 구간은 봉인이 아니다(본 데이터는 되돌릴 수 없다).
  2. 개발 구간 안에서는 연 단위 블록 CPCV(S=8~16, 블록=반기~분기)를 쓴다. 보유기간 라벨이 블록 경계를 넘으면 purging, 다음 블록 앞에는 최대 보유일만큼 embargo 를 둔다(일봉 단기 전략이면 수 거래일).
  3. 국면별 분해 검증: 상승·하락·횡보 국면과 연도별 성과를 따로 보고, **한두 해가 전체 성과를 만드는지** 확인한다(예: 2020 이나 특정 테마 장세).
  4. 파라미터 안정성: 채택 파라미터 주변 ±1~2 단계에서도 성과가 연속적인지(평탄한 고원인지 뾰족한 봉우리인지) 본다. 뾰족하면 과적합 신호다.
- 노출 10% 시스템은 일별 수익 표본이 많아도 **유효 정보는 거래 수가 정한다.** 그래서 "기간(년)" 과 함께 "독립 거래 수" 기준도 둬야 한다. 거래 수 수백 건 미만이면 Sharpe 추정의 표준오차가 크다(SE(SR_연) ≈ √((1+SR²/2)/년수)).

### Gaps
- CPCV vs walk-forward 비교의 정량 수치(PBO·DSR 차이)는 원문 본문을 확인하지 못했다(초록·2차 요약만).
- 거래 빈도가 낮은 롱온리 단기 전략에서 거래 단위 표본으로 MinTRL 을 환산하는 표준 방법은 문헌에서 찾지 못했다.

## 3. 가설 사전등록과 통과/실패 기준 — 시험한 변형 수가 기준을 어떻게 바꿔야 하나

### Takeaway
모든 근거가 같은 방향을 가리킨다. 가설·지표·판정 임계·시험 범위를 **결과를 보기 전에 문서로 고정**하고, 시도한 시행을 **전부** 기록하고, 시행이 늘수록 통과 장벽을 올린다(DSR 의 SR₀ 상승, Bonferroni·Holm·BHY 보정). 저장소에는 이미 "백로그 사전 고정(판정 ①~④)" 관행이 있으니 이를 다중검정 보정과 묶으면 된다.

### Cited Findings
- Arnott·Harvey·Markowitz(2019, Journal of Financial Data Science)의 백테스트 프로토콜 7개 영역은 다음과 같다. ① 경제적 논리에 근거한 사전 가설(거래의 반대편에 누가 있나) ② 다중검정 보정(몇 개의 변수·조합을 시도했나) ③ 데이터·표본 선택을 체리피킹하지 않기 ④ 교차검증(진짜 OOS 는 없으므로 실거래·신규 데이터를 아낀다) ⑤ 모델 동학(구조변화, 실거래 결과를 보고 튜닝하지 않기) ⑥ 복잡도(가능한 한 단순하게) ⑦ 연구 문화(결과가 아니라 과정에 보상). — [Alpha Architect 요약](https://alphaarchitect.com/2018/12/17/protocol-to-prevent-quants-gone-wild/), [SSRN 3275654](https://papers.ssrn.com/abstract=3275654), [원문 PDF](https://people.duke.edu/~charvey/Research/Published_Papers/P138_A_backtesting_protocol.pdf)
- 선택편향은 여러 형태로 나타난다. 실험 전체를 보고하지 않는 file drawer 효과, 출판 편향, 생존 편향, 자기선택·백필. 공통점은 의사결정자에게 정보가 숨겨져 1종 오류가 예상보다 훨씬 커진다는 것이다. — [DSR 원문](https://www.davidhbailey.com/dhbpapers/deflated-sharpe.pdf)
- "시행 수 N 을 보고하지 않는 백테스트는 과적합 위험을 평가할 수 없게 만든다." — [Bailey et al. 2014](https://carmamaths.org/jon/backtest.pdf)
- PBO 원문의 지침: 숨긴 시행은 과적합을 과소추정하게 만든다. 반대로 "실패할 게 뻔한 시행" 을 추가해 특정 설정을 돋보이게 하는 것도 편향이다. 명백히 결함 있는 설정은 애초에 시도하지 말아야 한다. — [PBO 원문](https://www.davidhbailey.com/dhbpapers/backtest-prob.pdf)
- 보정 방법의 강도 순서는 Bonferroni(가장 엄격, p×M) > Holm(순차) > BHY(FDR 통제, 가장 관대)이다. 원문 예시는 M=6 개 p값 (0.005, 0.009, 0.0128, 0.0135, 0.045, 0.06) 이다. 단일검정으로는 5개가 유의하지만 Bonferroni 로는 1개, Holm 으로는 2개만 유의하다. — [Harvey & Liu 2015](https://people.duke.edu/~charvey/Research/Published_Papers/P120_Backtesting.PDF)
- "시행을 많이 할수록 잠재 투자자가 요구하는 IS Sharpe 가 높아져야 한다." — [Bailey et al. 2014](https://carmamaths.org/jon/backtest.pdf)
- Quantopian 실증에서도 백테스트를 많이 돌린 알고리즘일수록 IS–OOS 괴리가 컸다. — [Quantpedia 요약](https://quantpedia.com/quantopians-academic-paper-about-in-vs-out-of-sample-performance-of-trading-alg/)

### Inferences
- **1인 개발자용 사전등록 템플릿 (추론 · 저장소의 "판정 ①~④ 사전 고정" 관행과 같은 결).**
  1. 가설 한 문장과 경제적 근거: 누가 왜 이 수익을 남겨 두는가.
  2. 변형 목록과 그 개수 M: 파라미터 격자까지 포함해 **실행 전에** 열거한다. 나중에 추가한 변형은 M 에 더한다.
  3. 주 지표 1개: 예를 들어 비용 차감 후 거래당 평균수익 또는 연 Sharpe. 보조 지표는 최대낙폭, 거래 수, 연도별 플러스 비율.
  4. 통과 조건(전부 AND):
     (a) 비용 뒤 주 지표 > 0 이고, Holm(M)으로 보정한 p < 0.05. 또는 t ≥ 3(M 이 크거나 불명확할 때).
     (b) DSR ≥ 0.95. N 은 지금까지 같은 데이터에서 시도한 누적 독립 변형 수다.
     (c) N ≥ 10 이면 PBO ≤ 0.1.
     (d) 개발/검증/봉인 3구간 모두 부호가 같다.
     (e) 연도의 과반에서 플러스이고, 최고 연도를 빼도 플러스다.
     (f) 이웃 파라미터에서도 플러스다.
     (g) 거래 수 하한(예: ≥ 100).
  5. 실패하면 기각이 확정이다. **같은 가설을 기준을 바꿔 재시험하지 않는다.** 재시험하면 새 시행으로 N 에 더한다.
- **"누적 N" 장부를 유지하라 (추론).** 같은 2017~2026 데이터에서 시행한 모든 변형(이미 기각된 GB·FW 등 포함)이 그 데이터의 다중검정 예산을 소모한다. 변형 수가 수십 개를 넘었으면 개별 신규 변형은 t≥3·DSR 기준을 기본으로 한다.
- 변경이 "개선" 인지 판정할 때는 기존 대비 **차이 수익 시계열**(신규 − 기존)의 t 를 본다. 두 Sharpe 를 따로 비교하는 것보다 검정력이 높다(두 시계열이 강하게 상관하므로). 이것은 표준 통계 원리를 적용한 추론이며 특정 문헌 확인은 없다.

### Gaps
- 트레이딩 분야에서 형식화된 사전등록 레지스트리(임상시험의 AllTrials 같은 것)의 실제 운영 사례는 찾지 못했다. DSR 원문이 AllTrials 운동을 언급한 것만 확인했다.
- 1/e 정지 규칙을 실제 전략 탐색에 적용한 실증 연구는 찾지 못했다.

## 4. 데이터 품질 함정 — 생존편향, 기업 이벤트(상장폐지·주식교환·거래정지), look-ahead, 비현실적 체결과 탐지법

### Takeaway
DSR·PBO 는 백테스트가 **정확하다는 전제** 위에서만 의미가 있다. PBO 원문도 거래비용 오류와 그 시점에 없던 데이터 사용은 평가하지 못한다고 명시한다. 상장폐지 수익 누락은 소형·저가·역발상 전략의 수익을 체계적으로 부풀린다(미국 연구에서 연 수 %p 규모). 국내 정리매매는 첫날 −80~90% 급락이 보도된 사례가 있다. 그러니 거래정지·상장폐지 종목은 "가격 0 매도" 도 "마지막 가격 매도" 도 아니다. **체결 가능성 자체를 모델링해야 한다.**

### Cited Findings
- PBO 절차는 백테스트의 정확성을 평가하지 않는다. 잘못된 거래비용이나 결정 시점에 이용할 수 없던 데이터처럼 가정이 틀리면 결과도 틀린다. — [PBO 원문](https://www.davidhbailey.com/dhbpapers/backtest-prob.pdf)
- Shumway (1997, Journal of Finance): CRSP 에는 1962년 이후 부정적 사유(파산 등)로 상장폐지된 종목 대부분의 상장폐지 수익이 빠져 있고, 그 누락분이 크다. 부정적 상장폐지는 대체로 "예상 못한 사건" 이다. — [RePEc: Shumway 1997](https://econpapers.repec.org/RePEc:bla:jfinan:v:52:y:1997:i:1:p:327-40)
- Shumway & Warther (1999): Nasdaq 의 성과 관련 상장폐지 누락분에 −55% 수익을 부여하면 편향이 보정되고, 그러면 Nasdaq 의 규모효과 증거가 사라진다. — [RePEc: Shumway & Warther 1999](https://ideas.repec.org/a/bla/jfinan/v54y1999i6p2361-2379.html)
- Banz & Breen (1986): 상장폐지 편향을 보정하면 소형주 프리미엄이 연 약 1.5% 줄어든다. 2차 인용이다. — [arXiv 2603.19380](https://arxiv.org/pdf/2603.19380)
- Alpha Architect(Price·Beaver·McNichols 사례): 딥밸류 종목의 연평균 수익이 상장폐지 정보를 빼면 30.1%, 넣으면 24.6% 다. 52주 신저가 상장폐지 종목을 빠뜨리면 역발상 전략 백테스트가 부풀려진다. — [Alpha Architect](https://alphaarchitect.com/2016/08/dealing-with-delistings-a-critical-aspect-for-stock-selection-research/)
- 선택편향의 한 형태로 "망하지 않은 펀드만 추적하는 지수(생존편향)" 가 있다. — [DSR 원문](https://www.davidhbailey.com/dhbpapers/deflated-sharpe.pdf)
- 국내 정리매매 제도: 상장폐지가 확정되면 보통 7거래일 정리매매를 하고, 단일가 매매(30분 단위)이며 상·하한가가 없다. 보도된 사례로 정리매매 첫날 −82.48% 마감(한프), 코스닥 상장폐지 10곳 첫날 종가 약 −90% 가 있다. 2026년 7월부터 시가총액 기준이 강화됐다(30거래일 연속 미달 → 관리종목 → 90거래일 안에 회복 못하면 상장폐지 → 7거래일 정리매매). 2026년 10월에는 법원 가처분으로 정리매매가 중단된 사례도 있다. — [이코노미스트 2022](https://economist.co.kr/2022/04/07/finance/Financial/20220407060019198.html), [이토마토](https://www.ibtomato.com/mobile/mExternalView.aspx?no=19284&type=1), [EBC 2026 기준 해설](https://www.ebc.com/kr/forex/306717.html), [이코노미스트 2026-10](https://economist.co.kr/article/view/ecn202610070062)
- 국내 증권거래세(2026-01-01 양도분부터): KOSPI 는 거래세 0.05% + 농특세 0.15% = 0.20%, KOSDAQ 은 0.20% 다(2023년 수준 환원). 2025년까지는 세율이 더 낮았다. 그러니 **백테스트 비용은 연도별 세율로 넣어야 한다.** 2017~2025 세율을 2026년 이후 성과 예상에 그대로 쓰면 비용을 과소추정한다. — [세무신문](https://www.taxtimes.co.kr/news/article.html?no=272624), [세계일보](https://www.segye.com/newsView/20260105516769)
- 페이퍼 체결의 함정: 지정가 주문이 실제로는 미체결될 수 있는데 시뮬레이터는 체결로 처리하는 경우가 있다. 시장가 대량 주문이 여러 호가에 걸쳐 체결되는 부분체결 문제도 있다. — [Alpaca](https://alpaca.markets/learn/paper-trading-vs-live-trading-a-data-backed-guide-on-when-to-start-trading-real-money), [TradersPost](https://blog.traderspost.io/article/paper-trading-vs-live-results)

### Inferences
- **탐지 점검표 (추론 · 이번 "거래정지 종목 가격 0 매도" 결함 유형을 일반화).**
  1. **체결 불변식 단언(assert):** 모든 시뮬 체결가가 그날 봉의 [저가, 고가] 안에 있는지, 가격 > 0 인지, 거래량 > 0 인지 확인한다. 거래량 0·시가 0 봉(거래정지)에서는 어떤 체결도 거부하고 보유를 이월한다. 위반 건수를 백테스트 결과의 필수 출력으로 만든다.
  2. **거래정지·상장폐지 처리 규칙을 명시한다:** 정지 중이면 이월(평가는 직전가 + 경고)한다. 재개 첫 봉 시가로 매도하되 상·하한 제약을 둔다. 상장폐지로 끝나면 정리매매 첫날 단일가(또는 보수적으로 −80~−90% 가정, 국내 보도 사례 기반)로 청산한다. 결과는 "정지 이월 손실 포함/제외" 두 벌로 보고한다.
  3. **유니버스 시점 일관성(point-in-time):** 매 시점 종목 리스트를 **그날 상장돼 있던 종목**으로 구성한다(현재 KOSPI100·현재 마스터로 과거를 거르면 생존편향이다). 재무·지수 편입 정보도 공시·편입 시점 기준으로 맞춘다.
  4. **기업 이벤트:** 액면분할·병합·무상증자·주식교환·합병은 수정주가인지 원주가인지 일관성을 확인한다. 수정주가로 신호를 만들고 원주가로 체결하면 단위가 섞인다. 이벤트 전후 ±1일 수익이 ±30%(가격제한폭)를 넘는 봉을 자동 플래그한다.
  5. **look-ahead 탐지:** (a) 신호를 하루 늦춘(지연) 버전의 성과가 급락하면 동시점 정보 누수를 의심한다. (b) 시가 진입 전략이 그날 종가·고가·거래량을 쓰는지 코드에서 확인한다. 이 저장소는 `quoteIsLive`, 즉 08:35·08:50 `stck_prpr`=전일 종가 함정을 이미 겪었다. (c) 1분봉 전략에서 첫 1분봉의 고가·저가를 그 분이 끝나기 전에 쓰지 않는지 본다.
  6. **비용·체결 스트레스:** 체결가를 불리한 쪽으로 1~2틱 이동하고, 상한가 근처 매수 체결을 거부하고, 지정가 진입은 "가격을 통과(관통)했을 때만 체결" 하는 규칙을 적용해 결과가 유지되는지 본다.
  7. **무작위 대조:** 진입일을 무작위로 섞거나 신호를 셔플한 귀무 분포를 만든다. 실제 전략이 그 분포의 상위 몇 %인지 확인한다(구현 결함으로 생긴 가짜 엣지를 잡는 데 유용).
- 상장폐지 편향은 **저가·소형·급락주 매수(역발상·패닉 반등)** 전략에서 특히 크다(미국 문헌과 같은 방향). 이 시스템의 `downtrend-panic-rebound` 같은 전략은 이 점검이 1순위다.

### Gaps
- 국내(KRX) 상장폐지 수익 누락이 백테스트 성과에 주는 체계적 편향의 크기를 계량한 학술 연구는 찾지 못했다. 정리매매 하락률도 개별 보도 사례 수준이다.
- 거래정지 후 재개 첫날 수익 분포의 국내 통계는 찾지 못했다.

## 5. 모의→실거래 격차 — 슬리피지·체결률·행동 차이, 소액 실거래로 안전하게 확대하는 법(단계별 자본 · 킬 스위치)

### Takeaway
모의(페이퍼) 체결은 대체로 신호 시점 호가에 전량 체결로 처리돼 낙관적이다. 실거래에서는 슬리피지·부분체결·미체결이 체계적으로 나쁜 쪽으로 작용한다(드물게 반대도 있다). 1차 문헌은 단계적 자본 투입 일정이나 킬 스위치 임계를 표준으로 제시하지 않았다. 따라서 아래 절차는 문헌 원칙(작게 시작, 실거래 결과로 튜닝 금지, 지속 감시)에서 도출한 추론이다.

### Cited Findings
- 실거래 슬리피지는 페이퍼보다 일관되게 나쁘다. 거래당 슬리피지가 크면 페이퍼에서 미세하게 이익인 전략이 실거래에서 손실로 바뀔 수 있다. 부분체결은 실거래에만 있는 문제이고, 미도달 지정가는 실거래에서 미체결로 남는다. — [Alpaca Learn](https://alpaca.markets/learn/paper-trading-vs-live-trading-a-data-backed-guide-on-when-to-start-trading-real-money), [TradersPost](https://blog.traderspost.io/article/paper-trading-vs-live-results)
- 반대 사례도 있다. 한 실무자의 실측에서는 실거래가 시뮬레이션보다 나았다. 시뮬레이터가 "가격이 주문가를 관통할 때만" 체결해 보수적이었기 때문이다. 즉 격차의 방향은 시뮬레이터의 체결 규칙에 달려 있다. — [Mark Best, Paper vs Live Slippage](https://markrbest.github.io/paper-vs-live)
- 실무 권고(벤더 블로그, 일화성): 페이퍼에 현실적 스프레드·슬리피지를 넣고, 주문 크기·시장 상황별 과거 슬리피지를 추정하고, 실거래는 작은 포지션으로 시작하고, 이후에도 지속 감시한다. — [TradersPost](https://blog.traderspost.io/article/paper-trading-vs-live-trading-key-differences-and-what-to-expect), [DEV Community](https://dev.to/qcautomation/the-hidden-costs-of-paper-trading-what-6-weeks-of-data-showed-afk)
- 실거래 결과를 보고 모델을 고치지 말라. 실거래 데이터는 진짜 OOS 이므로 아껴 둬야 한다. — [Alpha Architect 요약(Arnott·Harvey·Markowitz)](https://alphaarchitect.com/2018/12/17/protocol-to-prevent-quants-gone-wild/)
- Quantopian 888개 알고리즘에서 백테스트 Sharpe 는 6개월 이상 OOS 를 거의 예측하지 못했다(R² < 0.025). 변동성·최대낙폭이 상대적으로 예측력이 있었다. — [Quantpedia 요약](https://quantpedia.com/quantopians-academic-paper-about-in-vs-out-of-sample-performance-of-trading-alg/)
- 학술 예측변수조차 발표 후 수익이 58% 감소했고, 감소는 IS 수익이 높았던 것일수록 컸다. — [McLean & Pontiff 2016](https://www.gwern.net/doc/economics/2016-mclean.pdf)

### Inferences
- **모의 단계의 합격 기준은 "수익" 이 아니라 "동등성" 이다 (추론).** §2 계산상 Sharpe 1~1.5 를 모의 몇 달로 검증하는 것은 통계적으로 불가능하다. 대신 다음을 측정한다.
  (a) 같은 날 같은 입력으로 시뮬레이터를 돌렸을 때와 데몬 실제 주문의 신호 일치율.
  (b) 체결가 괴리 = 실체결가 − 시뮬 가정가. 거래당 bp 의 평균과 분포.
  (c) 미체결·부분체결률.
  (d) 손절 실행 지연(틱 주기 10초 기준).
  (e) 비용 차감 후 거래당 수익이 백테스트 분포의 예측구간 안에 있는가.
  KIS 모의계좌 체결은 실거래 호가창과 다를 수 있으므로, 모의 체결 괴리는 실거래 괴리의 **하한** 으로만 해석한다.
- **단계적 자본 투입안 (추론 · 문헌 표준 없음).**
  - 0단계(현재): 모의 + 동등성 지표 수집.
  - 1단계: 최소 금액(주문당 1주~소액)으로 실거래. 목적은 실체결 괴리·미체결률 실측이고, 백로그 "`live` 전환 스펙의 소액 실측 목록" 과 묶는다.
  - 2단계: 사전에 정한 거래 수(예: 50~100건)를 채우고 체결 괴리가 백테스트 비용 가정 안에 있으면 자본을 2배로 늘린다. 이후에도 같은 조건으로 단계마다 2배씩 늘린다.
  - 각 단계의 증액 조건은 사전등록한다(§3). 실거래 결과로 전략 파라미터를 바꾸면 그 시점부터 단계를 0으로 되돌린다.
- **킬 스위치 설계 원칙 (추론).**
  ① 일일 손실 한도(저장소에 이미 −2% 규칙 있음)
  ② 누적 낙폭 한도: 백테스트 최대낙폭의 1.5~2배 같은 사전 고정값에 닿으면 신규 진입을 중지한다.
  ③ 통계적 이탈: 실거래 거래당 수익의 누적합이 백테스트 분포의 하위 5% 경로를 하회하면 중지하고 재검토한다.
  ④ 운영 이상: 체결 괴리 급증, 주문 거부·미체결 급증, 시세 지연.
  ⑤ 중지는 **신규 진입만** 막고 손절 감시는 유지한다. 이 저장소의 "process.exit 형 워치독 금지" 조항과 같은 결이다.
- 실거래 첫 수개월의 성과로 "좋다/나쁘다" 를 판단하지 않는다. 판단은 사전 고정한 이탈 기준(③)으로만 한다. 그 사이의 결과로 튜닝하면 실거래 데이터가 IS 로 오염된다.

### Gaps
- 단계적 자본 투입 일정·킬 스위치 임계값을 정량으로 제시한 1차 문헌(퀀트 운용사 리스크 매뉴얼, 학술 연구)은 이번 조사에서 찾지 못했다. 검색 결과는 브로커·벤더 블로그뿐이었다.
- KIS 모의투자 체결 엔진과 실거래 체결의 차이(체결 규칙·호가 반영 방식)를 다룬 공개 자료는 확인하지 못했다.
- 국내 소형주 단기 매매의 실측 슬리피지(bp) 통계는 찾지 못했다.
