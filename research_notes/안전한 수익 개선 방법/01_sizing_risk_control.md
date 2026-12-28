# 포지션 사이징·리스크 통제 기법 — 위험조정수익(Sharpe·MDD) 개선 근거 (롱온리·현금 현물)

> 범위: 국내 현금 현물 롱온리(공매도·레버리지·파생 없음) · 왕복 비용 약 0.3% · 동시 보유 1~5종목 규모의 시스템에 적용 가능한지를 기준으로 정리했다.
> 조사 방식: 웹 검색 + 2차 요약(Alpha Architect·Quantpedia·CXO Advisory·CFA Institute) 중심이다. **원문 표를 직접 열어 본 것은 Man Group 글 1건뿐**이고, 나머지 수치는 초록·2차 요약에서 가져왔다(각 항목에 표시). 투자 자문 아님.

## 1. 변동성 타기팅 / 변동성 스케일링 — 효과 크기, 표본 외·비용 차감 후 생존 여부, 롱온리 개별주 적용성

### Takeaway
변동성 스케일링은 **모멘텀 팩터와 주식 지수의 꼬리위험·MDD를 줄이는 데는 가장 일관된 근거**가 있으나, "모든 팩터의 Sharpe 를 올린다"는 Moreira & Muir 의 주장은 실시간·비용 차감 검증에서 대부분 무너졌다(103개 전략 중 일관 개선 8개). 롱온리·무레버리지 시스템에서는 **"고변동 시 노출 축소"의 절반만 쓸 수 있어** 수익 측 이득은 작아지고, 효과는 주로 MDD·꼬리 축소로 나타난다고 보는 것이 안전하다.

### Cited Findings
- **Barroso & Santa-Clara (2015, JFE 116(1))**: 모멘텀의 위험은 시변이며 예측 가능하고, 이를 관리하면 모멘텀 붕괴(crash)가 사실상 제거되고 Sharpe 가 약 2배가 된다 — [EconPapers 초록](https://econpapers.repec.org/RePEc:eee:jfinec:v:116:y:2015:i:1:p:111-120)
  - 2차 요약 수치: Sharpe 0.53 → 0.97, 표본 1927~2011 — [ETF.com 요약](https://www.etf.com/node/94292.md) (원문 표 미확인)
  - 실시간 구현 가능하며 회전율 증가가 이득을 상쇄하지 않는다고 저자들이 주장 — [Bohrium 요약](https://www.bohrium.com/paper-details/momentum-has-its-moments/814675100199550977-7401)
- **Harvey, Hoyle, Korgaonkar, Rattray, Sargaison, Van Hemert (2018, JPM 45(1) "The Impact of Volatility Targeting")**: 60개 이상 자산. 미국 주식 Sharpe 0.40(무스케일) → 0.48~0.51(스케일), 변동성 추정법에 둔감 — [Alpha Architect 요약](https://alphaarchitect.com/2019/05/22/volatility-targeting-improves-risk-adjusted-returns/)
  - Sharpe 이득은 **위험자산(주식·크레딧)에서만** 나타나고 채권·통화·원자재는 미미 — [Quantpedia 요약](https://quantpedia.com/Blog/Details/the-impact-of-volatility-targeting-on-equities-bonds-commodities-and-currencies?a=6080)
  - 미국 주식 "변동성의 변동성" 4.6% → 1.8%, 극단 수익 확률 감소, 균형·리스크패리티 포트폴리오의 MDD 감소 — [Quantpedia 요약](https://quantpedia.com/Blog/Details/the-impact-of-volatility-targeting-on-equities-bonds-commodities-and-currencies?a=6080); 원문 PDF: [Duke](https://people.duke.edu/~charvey/Research/Published_Papers/P135_The_impact_of.pdf)
  - 메커니즘: 주식은 변동성과 수익이 음의 상관(레버리지 효과)이라 고변동기 노출 축소가 유리 — 같은 요약들의 설명.
- **Moreira & Muir (2017, JF)**: 비용을 감안해도 생존한다고 주장 — [NBER w22208](https://www.nber.org/papers/w22208.pdf)
- **Cederburg, O'Doherty, Wang, Yan (2020, JFE 138, 95–117)**: 103개 주식 전략 직접 비교에서 변동성 관리 포트폴리오는 비관리 포트폴리오를 **체계적으로 이기지 못한다**. 실시간 성과 부진의 원인은 스패닝 회귀의 구조적 불안정 — [EconPapers](https://econpapers.repec.org/RePEc:eee:jfinec:v:138:y:2020:i:1:p:95-117) · [원문 PDF](https://www.lehigh.edu/~xuy219/research/COWY.pdf)
  - 103개 중 53개에서만 우위, 일관되게 Sharpe 가 높은 것은 8개. 예외적으로 실시간에서도 유지된 것은 **모멘텀·ROE·BAB** — [Alpha Architect 요약](https://alphaarchitect.com/2021/06/17/the-performance-of-volatility-managed-portfolios/)
- **Liu, Tang, Zhou (2019, JPM 46(1) "Volatility-managed portfolio: Does it really work?")**: Moreira–Muir 전략에 look-ahead bias 가 있어 실시간 구현 불가라고 주장(후속 논문의 인용으로 확인) — [WashU 목록](https://profiles.wustl.edu/en/publications/volatility-managed-portfolio-does-it-really-work/) · [Wang & Yan 하방변동성 논문](https://www.lehigh.edu/~xuy219/research/Downside.pdf)
- **Barroso & Detzel (2021)**: 정교한 거래비용 모형을 쓰면 비용이 변동성 관리 이득을 잠식 — [DeMiguel et al. 2024 의 문헌 정리](https://lbsresearch.london.edu/id/eprint/3716/1/The%20Journal%20of%20Finance%20-%202024%20-%20DeMIGUEL%20-%20A%20Multifactor%20Perspective%20on%20Volatility%E2%80%90Managed%20Portfolios.pdf)
- **반론 — DeMiguel, Martín-Utrera, Uppal (2024, JF 79(6))**: 조건부 다요인 결합은 표본 외·비용 차감 후에도 우위. 이득 일부는 **여러 팩터 간 매매 상계(netting)로 비용이 줄어드는 데서** 온다 — [LBS 원문](https://lbsresearch.london.edu/id/eprint/3716/1/The%20Journal%20of%20Finance%20-%202024%20-%20DeMIGUEL%20-%20A%20Multifactor%20Perspective%20on%20Volatility%E2%80%90Managed%20Portfolios.pdf) · [RePEc](https://econpapers.repec.org/RePEc:bla:jfinan:v:79:y:2024:i:6:p:3859-3891)
- **Wang & Yan (2021, JBF)**: 하방변동성으로 스케일한 포트폴리오가 총변동성 스케일보다 우수 — [Alpha Architect 요약에 인용](https://alphaarchitect.com/2021/06/17/the-performance-of-volatility-managed-portfolios/) · [원문](https://www.lehigh.edu/~xuy219/research/Downside.pdf)
- **Bongaerts, Kang, van Dijk (2020, FAJ 76(4) "Conditional Volatility Targeting")**: 기존 변동성 타기팅은 주식 성과를 **신뢰성 있게 개선하지 못하고 오히려 MDD 를 키울 수 있다**. 극단적 고·저변동 상태에서만 노출을 바꾸는 조건부 버전은 주요 주식시장·지역별 모멘텀에서 Sharpe 개선·MDD·꼬리 축소, 낮은 회전율·레버리지 — [CFA Institute](https://rpc.cfainstitute.org/research/financial-analysts-journal/2020/0015198x-2020-1790853) · [원문 PDF](https://core.ac.uk/download/328853217.pdf)
  - 조건부 버전은 시험한 전 시장에서 Sharpe 개선, 기존 버전은 10개 중 8개 — [Alpha Architect 요약](https://alphaarchitect.com/2021/03/18/conditional-volatility-targeting/)
- **한국 시장**: 서울대 학위논문 초록 — 변동성 관리 포트폴리오의 추가 연평균 수익 KOSPI 3.23%, KOSDAQ 15.70% — [SNU S-Space](https://s-space.snu.ac.kr/handle/10371/150581) (학위논문 · 비용 처리 미확인)
  - 아시아·태평양 모멘텀 팩터 변동성 관리 시 효율 비율 약 2배 — [KoreaScience](https://www.koreascience.or.kr/article/JAKO201912461862987.pdf)
  - KOSPI 에서는 저변동성 투자가 견고한 이익을 내지 못한다는 KOSDAQ 연구 언급 — [KoreaScience](https://www.koreascience.or.kr/article/JAKO202225042906108.pdf)

### Inferences
- **레버리지 의존성**: Moreira–Muir·Barroso–Santa-Clara·Harvey 등은 저변동기에 노출을 100% 초과(레버리지)로 올린다. 무레버리지 롱온리에서는 상한 100% 로 잘리므로 **수익 측 이득(저변동기 증폭)은 사라지고 하방 축소만 남는다**. Bongaerts et al. 의 "극단 상태에서만 조정" 버전이 레버리지가 낮아 이 제약에 가장 잘 맞는다.
- **Barroso–Santa-Clara·Han 등 모멘텀 결과는 롱숏(WML) 팩터 기준**이다. 모멘텀 붕괴의 대부분은 숏 레그(패자 반등)에서 오므로 롱온리 개별주 단기매매에 같은 크기의 효과를 기대하면 안 된다.
- 1~5종목 단기 보유 시스템에서 현실적인 적용형은 (a) **종목별 변동성 역가중(ATR·실현변동성 기반 수량)** 과 (b) **시장 변동성 극단 시 총노출 축소**다. (b)는 국면 판정과 겹치므로 중복 효과 여부를 백테스트로 확인해야 한다.
- 비용 0.3% 왕복은 미국 대형주 가정보다 크다. 노출을 연속적으로 미세조정하면 비용이 이득을 잠식할 가능성이 크다 → **임계값 기반(밴드) 조정**이 유리하다고 추론된다.

### Gaps
- 롱온리·무레버리지(노출 상한 100%) 제약하의 변동성 타기팅 Sharpe/MDD 수치를 직접 보고한 1차 문헌을 찾지 못했다.
- 개별 종목 단위(포트폴리오가 아닌 포지션 단위) 변동성 역가중의 표본 외 효과 크기를 찾지 못했다.
- Harvey et al.·Barroso–Santa-Clara 원문 표의 MDD 수치를 직접 확인하지 못했다(2차 요약만).
- 한국 연구의 비용 차감 여부·표본 기간 미확인.

## 2. Fractional Kelly vs 고정비율 사이징 — 하프 켈리·추정오차 위험

### Takeaway
풀 켈리는 장기 성장률 최대지만 변동·낙폭이 극단적이고, **입력(기대수익·승률)의 추정오차가 과대 베팅·파산으로 직결**된다. 하프 켈리 등 분수 켈리는 성장의 일부를 포기해 변동을 크게 줄이며, 그 이득의 본질은 "위험 축소"보다 **"추정오차 축소(수축 추정량과 동치)"** 라는 해석이 있다.

### Cited Findings
- MacLean, Thorp, Ziemba: 분수 켈리로 추정오차 영향을 완화할 수 있고, 분수 켈리는 성장과 안전을 맞바꾼다(하프 켈리 = 1/2) — [Good and Bad Properties of the Kelly Criterion](https://www.stat.berkeley.edu/~aldous/157/Papers/Good_Bad_Kelly.pdf)
- Wyner(초안): α-켈리 포트폴리오의 변동은 풀 켈리의 α² 배로 줄어들며(검색 요약 표현), 분수 켈리의 성공은 위험 축소가 아니라 **추정오차 감소** 때문이고 수축 추정량과 연결된다. 평균·공분산 추정오차가 과대 베팅과 파산을 부를 수 있다 — [Wharton 초안](https://faculty.wharton.upenn.edu/wp-content/uploads/2013/05/Wyner_2012_Partial_3.pdf)
  - ⚠️ "변동성 α² 배"는 검색 요약의 표현이며, 표준 결과는 노출 α 배 → 수익 표준편차 α 배(분산 α² 배)다. 원문 미확인 — 인용 시 주의.
- 하프 켈리는 관행적 휴리스틱이며 낙폭 허용도·모수 불확실성으로 정당화된다는 2025 논문 — [arXiv 2503.17927](https://arxiv.org/html/2503.17927v1)
- 켈리 일반 개념 — [Wikipedia: Kelly criterion](https://www.wikipedia.org/wiki/Kelly_criterion)

### Inferences
- 표준 연속시간 근사로 α-켈리의 기대 성장률은 풀 켈리 대비 α(2−α) 배다(하프 켈리 ≈ 75% 성장, 변동 50%) — 교과서 결과이며 위 출처에서 수치로 직접 확인하지는 못했다.
- 현금 전용·노출 상한이 있는 소형 포트폴리오에서 켈리 비율이 100% 를 넘는 경우(레버리지 요구)는 적용 불가다. 실무적으로는 켈리를 "상한 점검용"으로만 쓰고 **포지션당 고정 위험(계좌의 x% 를 손절까지의 거리로 나눈 수량)** 이 추정오차에 덜 민감하다.
- 전략별 승률·손익비 표본이 작으면(n<100 수준) 켈리 추정의 신뢰구간이 매우 넓다 → 분수를 더 작게(1/4 켈리 이하) 잡아야 한다는 추론.

### Gaps
- 주식 단기매매 실증에서 하프 켈리 vs 고정비율의 Sharpe/MDD 를 비교한 수치를 찾지 못했다.

## 3. 리스크 패리티 / 동일위험기여 — 소형 포트폴리오(1~5 포지션)·전략 간

### Takeaway
리스크 패리티의 대표적 성과 근거(AQR 등)는 **채권 레버리지를 전제한 자산배분**이라 현금 롱온리 주식 시스템에 그대로 옮길 수 없다. 1~5종목 수준에서 실질적 의미는 "변동성 역가중으로 종목별 위험 기여를 맞추는 것" 정도이며, 이에 대한 소형 포트폴리오 실증 수치는 찾지 못했다.

### Cited Findings
- Harvey et al.(2018)은 변동성 타기팅이 리스크 패리티 포트폴리오의 MDD 를 줄인다고 보고 — [Quantpedia 요약](https://quantpedia.com/Blog/Details/the-impact-of-volatility-targeting-on-equities-bonds-commodities-and-currencies?a=6080)
- DeMiguel et al.(2024): 여러 팩터를 결합할 때 매매가 상계되어 비용이 줄어드는 것이 이득의 일부 — [LBS 원문](https://lbsresearch.london.edu/id/eprint/3716/1/The%20Journal%20of%20Finance%20-%202024%20-%20DeMIGUEL%20-%20A%20Multifactor%20Perspective%20on%20Volatility%E2%80%90Managed%20Portfolios.pdf)

### Inferences
- 단기 개별주는 종목 간 상관이 시장 급락 때 1 에 가까워져 분산 효과가 가장 필요한 순간에 사라진다 → 종목 수준 위험 균등화보다 **총노출 상한·국면 필터**가 MDD 에 더 직접적이라는 추론.
- 전략 간 배분에서는 여러 전략의 주문이 같은 종목에서 상계될 수 있으면 비용 측 이득(DeMiguel)이 생긴다.

### Gaps
- 1~5 포지션 규모에서 동일위험기여 vs 동일금액 가중의 Sharpe/MDD 비교 실증을 찾지 못했다(검색 예산 내).
- 리스크 패리티의 레버리지 의존 성과 수치(AQR 등)를 이번 조사에서 직접 인용 확보하지 못했다.

## 4. 낙폭 기반 통제 (낙폭 후 노출 축소 · CPPI 류 · 일일 손실 한도)

### Takeaway
낙폭 통제는 **이론적으로**(Grossman–Zhou) 최대낙폭 제약하 최적 전략이 존재하지만 이산 시간에서는 최적성이 깨진다. 실증적으로는 Man Group 시뮬레이션이 보여주듯 **전략의 우위가 갑자기 붕괴/쇠퇴할 수 있을 때 도움이 되고, 우위가 안정적일 때는 총수익 기준 규칙보다 비효율**적이다. 낙폭 규칙은 기대수익과 위험을 함께 줄인다.

### Cited Findings
- Grossman & Zhou (1993, Mathematical Finance): 최대낙폭 제약하 최적 위험 노출은 "현재 자산 − 최고점 연동 하한"의 쿠션에 비례(CPPI 형 구조) — [IDEAS](https://ideas.repec.org/a/bla/mathfi/v3y1993i3p241-276.html) · [arXiv 2609.23272 정리](https://arxiv.org/pdf/2609.23272)
- Klass & Nowicki (2005): Grossman–Zhou 전략은 이산 시간에서 장기 성장 최적성을 잃는다 — [Lund Univ.](https://lup.lub.lu.se/record/223851)
- Man Group (Harvey, Van Hemert 외 2020, "You're Fired") — **시뮬레이션** — [Man Institute](https://www.man.com/insights/youre-fired):
  - Sharpe 0.5·연변동 10%·10년 창에서 최대낙폭이 −10% 이상일 확률 97.1%, −20% 43.0%, −30% 9.9%, −40% 1.5%(정규·독립, 10만 회). 즉 **좋은 전략도 −2σ 낙폭을 절반 가까이 겪는다**.
  - 실력이 일정한 경우 총수익 기준 규칙이 낙폭 규칙보다 1종/2종 오류 트레이드오프가 낫다(낙폭은 경로 의존이라 정보 효율이 낮다).
  - 좋은 → 나쁜 상태로 이행하는 경우(월 0.5%, 10년 후 약 45% 이행) 월간 평가에서는 낙폭 규칙이 같은 교체 횟수 대비 더 높은 Sharpe.
  - 낙폭 규칙은 기대수익과 위험을 함께 줄인다; 낙폭 한도 존재 자체가 "가난한 자의 변동성 스케일링" 역할을 한다.
  - 같은 임계(−10%)에서 낙폭 기준은 총수익 기준보다 훨씬 자주 발동 → 시간 경과에 따라 임계를 넓히는 시변 규칙 제안.

### Inferences
- 계좌 수준 "낙폭 X% 후 노출 축소"는 우위가 안정적인 전략에서는 **회복 구간 수익을 깎는 비용**이 된다. 반면 전략의 엣지가 사라졌을 가능성(시장 구조 변화·과최적화)에 대한 보험으로는 정당화된다 → **전략 단위 "킬 스위치"(누적 성과가 사전 고정 기준 이하이면 중단)** 형태가 근거와 가장 잘 맞는다.
- 일일 손실 한도(−2% 등)는 낙폭 규칙의 단기판이다. 일중 모멘텀이 약하거나 평균회귀가 있으면 한도 도달 후 청산이 반등을 놓친다. 직접적 실증은 찾지 못했으므로 자체 백테스트(한도 도달일의 이후 수익 분포)가 필요하다.
- 낙폭 임계는 전략 변동성의 배수(σ 단위)로 정해야 하며, Man 결과대로 10년에 −2σ 낙폭은 흔한 사건이다.

### Gaps
- 개인/소형 주식 단기 시스템에서 계좌 낙폭 기반 노출 축소의 실증 Sharpe/CAGR 비교를 찾지 못했다.
- 일일 손실 한도(daily loss limit)의 효과를 다룬 동료심사 실증을 찾지 못했다.

## 5. 손절매(stop-loss) 규칙 — 언제 가치가 있고 언제 비용인가

### Takeaway
**랜덤워크에서는 손절이 기대수익을 항상 깎는다.** 손절은 수익률에 **모멘텀(양의 자기상관)·국면 전환**이 있을 때만 기대수익을 더한다. 개별 미국 주식에서는 **타이트한 손절이 거래비용 때문에 매수보유를 밑돌고**, 넓은 손절은 위험조정 기준 대략 동률이었다. 모멘텀 롱숏 팩터에서는 손절이 최대 월손실을 극적으로 줄였다(비용 미반영).

### Cited Findings
- **Kaminski & Lo (2014, JFM 18, 234–254)**: 랜덤워크 가정에서 단순 0/1 손절 규칙은 항상 기대수익을 낮춘다; 모멘텀이 있으면 가치를 더할 수 있다. 미국 월간 데이터(1950~2004)에서 특정 손절 규칙은 **손절 발동 기간에** 매수보유 대비 월 50~100bp 를 더했다(채권으로의 도피·국면 전환과 연관). 위험이 아니라 기대수익만 평가한 틀 — [MIT DSpace](https://dspace.mit.edu/handle/1721.1/114876) · [PDF](https://dspace.mit.edu/bitstream/handle/1721.1/114876/Lo_When%20Do%20Stop-Loss.pdf) · [RePEc](https://econpapers.repec.org/RePEc:eee:finmar:v:18:y:2014:i:c:p:234-254)
  - 주의: 이 결과는 **주식 지수 ↔ 채권 전환**의 자산배분 손절이지 개별주 손절이 아니다.
- **Lo & Remorov (2017, JFM 34, 1–15)**: 미국 개별주 대표본에서 **타이트한 손절은 주로 거래비용 때문에 매수보유를 밑돈다**; 충분한 양의 자기상관(및 높은 변동성)이 있는 종목에서는 손절이 우위; 하방위험 축소는 있으나 크지 않다 — [EconBiz](https://econbiz.de/Record/stop-loss-strategies-with-serial-correlation-regime-switching-and-transactions-costs-andrew/10013011284) · [MIT DSpace](https://dspace.mit.edu/handle/1721.1/107017)
  - 2차 요약: 1964~2014, 넓은(10일) 손절은 위험조정 기준 매수보유와 대략 동률, 타이트한 일간 손절은 열위; 1일 실행 지연이 타이트한 손절에 더 도움 — [CXO Advisory](https://www.cxoadvisory.com/equity-premium/stop-losses-on-stock-positions-in-depth) (원문 대조 필요)
- **Han, Zhou, Zhu (2016, "Taming Momentum Crashes: A Simple Stop-Loss Strategy")**: 10% 손절 시 동일가중 모멘텀 최대 월손실 −49.79% → −11.36%, 가치가중 −64.97% → −23.28%; 평균수익·Sharpe 가 2배 이상 — [Alpha Architect 요약](https://alphaarchitect.com/2016/08/taming-the-momentum-roller-coaster-fact-or-fiction/) · [초안 PDF](https://forum.valuepickr.com/uploads/short-url/pZjwmAYhGmHwiZhz9LPbZW5yR6r.pdf)
  - 15% 손절: 동일가중 월평균 0.99% → 1.93%, Sharpe 0.17 → 0.40, 최악 월 −49.8% → −17.4% — [CXO Advisory](https://www.cxoadvisory.com/technical-trading/stop-losses-to-avoid-stock-momentum-crashes/)
  - 판본별로 수치가 다르다(2014 초안 가치가중 −65.34% → −23.69%) — [crossingwallstreet](https://www.crossingwallstreet.com/?p=28384)
  - 한계: **비용 미반영**, 손절 상황의 비유동 종목은 마찰이 매우 클 수 있음, 임계값·측정창 데이터 스누핑 가능성, 일간 전 종목 감시 필요 — [CXO Advisory](https://www.cxoadvisory.com/technical-trading/stop-losses-to-avoid-stock-momentum-crashes/) · [Alpha Architect](https://alphaarchitect.com/2016/08/taming-the-momentum-roller-coaster-fact-or-fiction/)

### Inferences
- Han et al. 의 극적 효과는 **롱숏 WML 포트폴리오**(붕괴가 주로 숏 레그 반등) 기준이라 롱온리 개별주 단기매매에 그대로 옮길 수 없다.
- 왕복 0.3% 비용과 한국 매도세를 고려하면, 손절 폭이 좁을수록(예: 1~2%) 손절 발동 빈도 × 0.3% 가 기대우위를 잠식한다 — Lo & Remorov 의 "타이트한 손절은 비용으로 진다"와 같은 방향.
- 손절의 가치는 전략이 **추세/돌파형(양의 자기상관을 먹는 전략)** 일 때 크고, **평균회귀형(눌림목·패닉 반등)** 에서는 손절이 반등 직전 청산이 되어 가치를 깎을 수 있다 → 전략 유형별로 손절 폭(예: ATR 배수)을 달리 검증해야 한다.
- 손절의 하방위험 축소는 "크지 않다"(Lo & Remorov) — 손절을 MDD 통제의 주력으로 보기보다 **꼬리 이벤트 차단 + 자본 회전** 도구로 보는 것이 근거에 부합.

### Gaps
- 한국 개별주(KOSPI/KOSDAQ)에서 손절 폭별 비용 차감 후 효과를 다룬 실증을 찾지 못했다.
- 일중 가격 기반 손절(장중 체결) vs 종가 기반 손절의 비교 실증을 찾지 못했다(Lo & Remorov 의 실행 지연 결과가 가장 근접).

## 6. 시간 분산 — 분할 진입·보유기간 중첩(tranche)

### Takeaway
Jegadeesh–Titman 의 **중첩(overlapping) 포트폴리오** 설계는 리밸런싱 시점의 우연(timing luck)을 줄이는 표준 방법이며, 근거는 주로 설계 관행 수준이다. 이번 조사에서 그 Sharpe/MDD 효과 크기를 정량화한 1차 문헌은 확보하지 못했다.

### Cited Findings
- Jegadeesh & Titman (1993): 매 기간 승자 매수·패자 매도 포트폴리오를 형성해 3~12개월 보유하는 중첩 설계 — [JT 1993 PDF](https://floridapsc.com/library/filings/2013/07457-2013/Support/Gulf's%20response%20to%20OPC's%201st%20POD,%20No.%2057/Jegadeesh%20and%20Titman%201993%20(140-167).pdf) · [중첩 포트폴리오 구현 노트](https://terence-lim.github.io/docs/financial-data-science-notebooks/1.2_jegadeesh_titman.html)
- Jegadeesh & Titman (2001): 보유기간 12개월을 넘기면 과거 승자가 패자로 전환 — [NBER w7159](https://www.nber.org/system/files/working_papers/w7159/w7159.pdf)
- 6·12개월 모멘텀 교집합 종목이 중기 모멘텀 강화(Blanco, De Jesus, Remesal) — [Alpha Architect 2023](https://alphaarchitect.com/2023/11/a-new-twist-on-momentum-strategies-utilize-overlapping-momentum-portfolios/)

### Inferences
- 일 단위 단기매매에서 "하루 신규 진입 종목 수 상한 + 매일 일부만 진입"은 자연스러운 시간 분산이며, 하루 한 번에 전 자본을 진입하는 것보다 **특정일 갭하락의 집중 노출**을 줄인다.
- 분할 진입은 진입 횟수를 늘려 비용(체결·호가 스프레드)을 키울 수 있다. 매도세가 매도 시점에만 붙는 한국 구조에서는 **분할 매수**는 수수료만 늘고, **분할 매도**는 세금 총액은 같다(금액 기준 과세)고 추론된다.

### Gaps
- Hoffstein(Newfound Research)의 "rebalance timing luck" 정량 연구를 검색에서 찾지 못했다.
- 단기(일 단위) 전략에서 분할 진입의 효과 크기 실증 없음.

