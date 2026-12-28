# 국면 필터 · 분산 · 회전율/비용 관리 · 유휴 현금 운용 (롱온리 국내 현물 기준)

> 조사일 2026-12-15. 대상 시스템 가정: 평균 자본의 약 10% 만 주식에 있고 나머지 85~90% 는 유휴 현금. 공매도·레버리지·파생·인버스/레버리지 ETF 금지.
> 출처 등급 표시: [학술]=동료심사·워킹페이퍼, [실무]=운용사/연구기관, [언론]=기사, [블로그]=검증 안 된 개인/업체 글.
> 투자 자문 아님. 모의투자 성과는 실거래를 보장하지 않는다.

---

## Q1. 시장 국면 필터(지수 200일/10개월 이동평균 등)의 효과 — 낙폭·수익·휩소, 한국 근거

### Takeaway
미국 장기 자료에서 "지수가 10개월(≈200일) 이동평균 아래면 현금" 규칙은 **수익은 비슷하거나 약간 높고, 변동성·최대낙폭을 크게 줄인다**는 것이 Faber 계열의 일관된 결과다. 그러나 한국(KOSPI/KODEX 200) 실측은 블로그 수준뿐이고, **수익률은 단순 보유에 못 미치고 낙폭 개선도 기간·파라미터 의존적**이라는 결과가 많다 — "낙폭 보험"으로는 쓸 만하나 "수익 개선 도구"로 기대해서는 안 된다.

### Cited Findings
- [학술] Faber(2007, Journal of Wealth Management) 규칙: 월말 가격 < 10개월 SMA 이면 매도 후 현금. 5개 자산(미국주식·국채·원자재·리츠·해외주식)에 적용해 "주식 같은 수익, 채권 같은 변동성·낙폭"을 주장. 세금·수수료·슬리피지는 미반영 — [Juniata Voices 요약(Faber 표 인용)](https://admissions.juniata.edu/offices/juniata-voices/media/andrew-and-castro.pdf); [Alpha Architect](https://alphaarchitect.com/2014/09/are-uber-simple-asset-allocation-systems-robust/)
- [학술 2차인용] S&P 500, 1973~2011: 보유 연수익 9.92% / 변동성 10.14% / MDD −46.00% vs 타이밍 11.12% / 7.00% / −9.56% (Faber 표의 2차 인용. 변동성 수치가 지수 원래 변동성보다 낮게 적혀 있어 원 표 확인 필요) — [Juniata Voices](https://admissions.juniata.edu/offices/juniata-voices/media/andrew-and-castro.pdf)
- [학술 2차인용] S&P 1840~2011: 표준편차 16.54% → 11.47%, MDD −83.46% → −50.29%. 17개 10년 구간 중 11개에서 위험조정 성과 우위 (즉 6개 10년 구간은 열위) — [Juniata Voices](https://admissions.juniata.edu/offices/juniata-voices/media/andrew-and-castro.pdf)
- [학술 2차인용] 1900~2008 연수익 10.45% vs S&P 9.21% — 같은 출처 계열 요약 ([ThinkAdvisor](https://thinkadvisor.com/2015/09/02/most-downloaded-ssrn-paper-ever-says-you-should-be/?amp=1)); 1901~2012 표는 이미지라 수치 미확보 ([Stockopedia](https://www.stockopedia.com/content/market-musings-141126-improving-returns-at-lower-risk-with-simple-timing-models-1060744/))
- [실무] 10개월이라는 길이에 마법은 없고 다른 길이도 결과 차이가 크지 않았다는 견해 — [Alpha Architect](https://alphaarchitect.com/2014/09/are-uber-simple-asset-allocation-systems-robust/)
- [실무] GTAA 이동평균 접근의 최대 낙폭은 1970년대·1980년 3월(주식·금 동반 하락) — 추세 필터도 급락형 동반 하락에는 늦게 반응 — [Butler|Philbrick via Investing.com](https://m.investing.com/analysis/permanent-portfolio-shakedown,-part-ii-134270?ampMode=1)
- [블로그·독립 재현] 최근 16년 GTAA 재현: CAGR 4.54%, MDD −13.24% (Faber 원 수치보다 훨씬 낮은 수익) — [QuantifiedStrategies](https://www.quantifiedstrategies.com/?p=143755)
- [블로그·한국] KOSPI 50/200일 골든크로스 2003~2026: CAGR 7.9% vs KODEX 200 보유 11.3% (누적 +483% vs +1,097%). 낙폭 축소는 "반쯤만" 맞았다 — [AlgoLab](https://algolab.co.kr/blog/golden-cross-kodex200-backtest-23years-2026)
- [블로그·한국] N일 이동평균 위 보유/아래 현금, 2015년 이후: 사후 최적 N=115 → CAGR 11.46%, 매년 직전 3년 최적 N 을 고르는 워크포워드 → CAGR 4.02% (파라미터 최적화의 표본외 붕괴) — [AlgoLab 워크포워드](https://algolab.co.kr/blog/walk-forward-moving-average-optimization-kospi-2026)
- [블로그·한국] 120일선 2014~2025: 백테스트 MDD −16.47%, CAGR 10.00%; 블록 부트스트랩 몬테카를로 MDD 중앙값 −20.75%, 하위 5% −33.55% — [AlgoLab 몬테카를로](https://algolab.co.kr/blog/monte-carlo-backtest-mdd-distribution-2026)
- [블로그·한국] 시작·종료일을 조금 바꾸면 전략 vs 보유 승자가 뒤바뀜(승률 0/12 → 12/12) — [AlgoLab 시작일 민감도](https://algolab.co.kr/blog/backtest-start-date-sensitivity-2026)
- [블로그·한국] KODEX 200 에 20일선 필터는 유용하다고 보기 어렵다 — [wikidocs](https://wikidocs.net/227232)

### Inferences
- 우리 시스템은 이미 평균 90% 현금이라 **지수 필터의 "현금으로 피신" 효과가 자본 전체 기준으로는 작다**. 필터의 가치는 "남은 10% 노출을 하락장에서 0 으로" 만드는 정도이고, 이미 `DOWNTREND` 신규 진입 금지가 같은 역할을 한다. 추가 필터는 휩소(잦은 on/off)로 거래비용만 늘릴 위험이 크다.
- 한국 근거는 파라미터 최적화 시 표본외 성과가 크게 깎인다(11.5%→4.0%)는 것 — 필터 길이를 백테스트로 튜닝하지 말고 관례값(200일/10개월) 고정 + 월말 판정(판정 빈도 축소로 휩소 감소)이 더 안전한 기본값으로 보인다.
- 필터 효과는 "수익 증가"보다 "꼬리 손실 축소"로 기대해야 하며, 한국은 박스권 기간이 길어 휩소 비용이 미국보다 클 가능성(추론, 미검증).

### Gaps
- KOSPI 에 대한 동료심사 학술 연구(KCI/DBpia) 수치는 이번 조사에서 확보 못 함. 한국 수치는 전부 블로그.
- Faber 2013 업데이트(1901~2012) 원 표 수치 미확보. 1973~2011 변동성 수치는 2차 인용이라 원문 대조 필요.
- 휩소 비용의 정량치(연간 신호 전환 횟수 × 왕복비용)는 한국 자료로 확보 못 함.

---

## Q2. 다중 비상관 전략 분산 vs 최고 백테스트 전략 집중 · 종목 수

### Takeaway
학술 근거는 (1) **상관이 낮은 전략을 섞으면 위험조정수익이 개선**되고 (2) **여러 변형 중 백테스트 최고를 고르는 것은 과적합으로 표본외 성과가 체계적으로 낮아진다**는 쪽이다. 다만 롱온리에서는 전략들이 시장 베타를 공유해 상관이 높아지므로 분산 이득이 롱숏 결과보다 훨씬 작다. 무작위 종목 분산은 대략 30~40 종목이 고전적 기준이다.

### Cited Findings
- [학술] Asness·Moskowitz·Pedersen(2013, JF) "Value and Momentum Everywhere": 가치와 모멘텀은 자산군 내·간에서 음의 상관; 단순 동일가중 결합의 샤프 1.45 (전 자산 롱숏 기준) — [CFA Digest](https://rpc.cfainstitute.org/research/cfa-digest/2013/11/value-and-momentum-everywhere-digest-summary); [AQR](https://www.aqr.com/insights/research/journal-article/value-and-momentum-everywhere)
- [실무] 자산군 내 평균 상관 −0.49, 주식만 −0.60 (롱숏 팩터 기준) — [Alpha Architect](https://alphaarchitect.com/2016/03/why-investors-should-combine-value-and-momentum/)
- [실무] **롱온리 가치·모멘텀 포트폴리오는 음의 상관이 아니다**(둘 다 시장 노출) — 음의 상관은 롱숏에서만 — [Alpha Architect](https://alphaarchitect.com/2016/03/why-investors-should-combine-value-and-momentum/)
- [학술] Bailey·López de Prado 등 "Probability of Backtest Overfitting"(CSCV): 시행 횟수가 늘수록 과적합 전략을 고를 확률이 빠르게 증가; 시연에서 표본내 최적 전략이 표본외에서 손실 — [SSRN PBO](https://papers.ssrn.com/abstract=2326253); [eScholarship](https://escholarship.org/content/qt4w1110bb/qt4w1110bb.pdf)
- [학술] Deflated Sharpe Ratio: 다중검정 선택편향과 비정규성(왜도·첨도)을 보정해 샤프의 유의성 임계를 시행 횟수만큼 올림 — [SSRN DSR](https://papers.ssrn.com/abstract=2460551)
- [학술] Statman(1987, JFQA): 무작위 선택 종목으로 잘 분산하려면 차입 투자자 최소 30종목, 대여(현금 보유) 투자자 40종목 — [Cambridge/JFQA](https://www.cambridge.org/core/journals/journal-of-financial-and-quantitative-analysis/article/abs/how-many-stocks-make-a-diversified-portfolio/CE5CDF2C7225FC1E0EDE3E700A3C66A7); [RePEc](https://ideas.repec.org/a/cup/jfinqa/v22y1987i03p353-363_01.html)
- [학술] 이전 연구(Evans & Archer)는 8~10 종목으로 충분하다고 봤으나 후속 연구(인도 시장 등)는 Statman 수준 이상을 제시 — [IIMA 논문](https://www.iima.ac.in/sites/default/files/rnpfiles/8646889802021-02-02.pdf)
- [실무] 변동성이 종목 수보다 중요하다는 논지(필요 종목 수는 시장의 개별종목 변동성에 비례) — [WealthManagement](https://www.wealthmanagement.com/equities/diversifying-volatility-matters-more-size); 분산 최적 종목 수 논의 — [CFA Enterprising Investor](https://blogs.cfainstitute.org/investor/2021/05/06/peak-diversification-how-many-stocks-best-diversify-an-equity-portfolio/)

### Inferences
- 우리 시스템은 동시 보유가 적고(하락장 ≤ 2), 단기 전략들이 모두 같은 롱 베타·같은 유동성 종목군을 공유한다 → 전략 "개수"를 늘려도 실질 분산은 적다. 분산 효과는 **보유기간·신호 원천이 다른(예: 단기 반전 vs 중기 추세) 전략**을 섞을 때만 기대할 수 있다.
- 10% 노출에 2~5 종목이면 자본 전체 기준 개별종목 위험은 이미 작다(종목당 자본 2~5%). 즉 **종목 수 부족은 "전략 수익의 분산(운)" 문제이지 파산 위험 문제는 아니다** — 성과 평가 시 표본이 작아 운과 실력을 구분하기 어렵다는 점이 더 큰 문제.
- "백테스트 최고 1개에 집중"은 PBO/DSR 관점에서 위험 — 여러 변형을 시험했다면 그 횟수를 기록하고 샤프를 디플레이트해야 한다. 프로젝트의 사전 고정 판정 기준(①~④) 운영 방식은 이 문제에 대한 올바른 방어로 보인다.

### Gaps
- Domian·Louton·Racine(2007) "100종목 필요" 류 장기 투자자 연구 수치는 원문 미확보.
- 롱온리 단기 전략 앙상블의 한국 실증(전략 간 상관 수치)은 찾지 못함 — 자체 백테스트로 측정해야 함.
- 한국 시장 기준 분산에 필요한 종목 수 연구는 미확보.

---

## Q3. 거래비용 하의 회전율 관리 — 보유기간 연장, 리밸런싱 밴드, 비용 인지 임계치

### Takeaway
가장 근거가 강한 단일 기법은 **진입은 엄격하게, 유지는 느슨하게(buy/hold spread · 히스테리시스)**다(Novy-Marx & Velikov 2016). 월 회전율 50% 를 넘는 전략은 비용 차감 후 유의한 수익이 거의 남지 않는다. 리밸런싱은 달력 기준보다 임계 밴드(예: ±2%p) 방식이 효율적이라는 것이 Vanguard 결론이나 "최적값은 없다"는 결과도 같이 있다.

### Cited Findings
- [학술] Novy-Marx & Velikov, "A Taxonomy of Anomalies and Their Trading Costs" (RFS 2016): 비용 완화 기법(저비용 종목 위주, 리밸런싱 빈도 축소, buy/hold spread) 중 **buy/hold spread 가 대부분 이상현상에서 가장 효과적** — 적극적으로는 사지 않을 종목도 계속 보유하게 허용 — [NBER w20721](https://www.nber.org/papers/w20721); [RePEc](https://ideas.repec.org/a/oup/rfinst/v29y2016i1p104-147..html)
- [학술] 같은 논문: 월 회전율 50% 미만 이상현상은 비용 완화 설계 시 대부분 유의한 순수익을 남기나, 그 이상은 거의 남지 않음. 롱 쪽이 월 20% 회전하면 실현 스프레드가 총스프레드보다 최소 월 20bp 낮음. 회전율이 낮을수록 수용 가능 자본(capacity)이 큼 — [Novy-Marx 원문 PDF](https://mysimon.rochester.edu/novy-marx/research/ToAatTC.pdf)
- [학술] Chen & Velikov(2020, Fed FEDS): 거래비용과 데이터 지연을 넣으면 이상현상 기대수익이 훨씬 낮다 — [Federal Reserve FEDS 2020-039](https://www.federalreserve.gov/econres/feds/files/2020039pap.pdf)
- [실무] Vanguard(2024-12, TDF): 200bp 임계 리밸런싱이 전 빈티지에 적합, 축적기 연 15~22bp 기대 편익; "200/175"(200bp 이탈 시 175bp 지점까지만 복귀) 방식 — [Vanguard Rebalancing Edge](https://corporate.vanguard.com/content/dam/corp/research/pdf/the_rebalancing_edge_optimizing_target_date_fund_rebalancing_through_threshold_based_strategies.pdf); [Vanguard 요약](https://corporate.vanguard.com/content/corporatesite/us/en/corp/articles/balancing-act-enhancing-target-date-fund-efficiency.html)
- [실무] Vanguard(2015): 리밸런싱 최적 빈도·임계값은 없다 — 위험조정 수익 차이가 의미 있게 나지 않음 — [Vanguard Best practices(사본)](https://journal.tinkoff.ru/media/best-practices-for-portfolio-rebalancing-tlrv.pdf); 비용·추적오차 트레이드오프의 분석적 접근 — [Vanguard Rational Rebalancing](https://corporate.vanguard.com/content/dam/corp/research/pdf/rational_rebalancing_analytical_approach_to_multiasset_portfolio_rebalancing.pdf)
- [실무·한국] 개인 연간 거래회전율 1999~2000년대 초 300~400% → 2014년 100% 수준 — [자본시장연구원](https://www.kcmi.re.kr/report/report_view?report_no=1481)
- [언론·한국] 코로나 이후 신규 개인투자자 60% 이상 손실; 잦은 매매가 거래비용 증가로 수익 악화(자본시장연구원 인용) — [Economist(이코노미스트) 기사](https://economist.co.kr/article/view/ecn202108290001); 군집거래 후 수익률 반전 — [자본시장연구원](https://www.kcmi.re.kr/report/report_view?report_no=598)

### Inferences
- 우리 시스템 적용형 번역: (1) **진입 점수 임계 > 유지 점수 임계**(히스테리시스) — 이미 보유한 종목은 신호가 약간 약해져도 손절·익절선 외에는 내보내지 않는다; (2) 기대 엣지가 왕복비용(수수료+거래세+스프레드/슬리피지)의 일정 배수 미만인 진입은 거르는 **비용 인지 임계**; (3) 단기 회전 전략은 월 회전율을 측정해 50% 기준과 비교.
- 국내 매도 시 증권거래세가 붙으므로(정확한 2025~2026 세율은 이 조사 범위 밖 — 다른 노트 참조) 단타 전략은 회전 1회당 고정비가 커서 Novy-Marx 기준의 "고회전 = 순수익 소멸" 패턴에 해당할 가능성이 높다.
- 리밸런싱 밴드는 다자산 정적 배분(예: 아래 Q5 의 코어 ETF 비중) 관리에 적합하고, 단기 신호 전략 자체에는 buy/hold spread 가 해당 개념이다.

### Gaps
- 한국 개별 종목의 실효 스프레드·슬리피지 실측치는 이번 조사에서 확보 못 함(시스템 체결 로그로 측정 권장).
- 히스테리시스 폭의 최적값에 대한 한국 실증 없음.

---

## Q4. 유휴 현금 — 한국 증권사 CMA·RP·MMF·발행어음·예탁금 이용료 금리(2025~2026)와 자동매매 계좌 적용 가능성, 수익 기여 정량화

### Takeaway
2026-11-26 한은 기준금리 3.25% 인상 이후(연중 2.50%→3.25%) 증권사 RP형 CMA 는 **연 2.5~3.05%**, 발행어음형 CMA **2.70~3.10%**, MMW **3.03~3.27%**(세전) 수준이다. 반면 위탁계좌 **예탁금 이용료는 평균 1.13%, 한국투자증권 0.7%**(2026-08 금투협 공시 기준 보도)로 1.5~2.4%p 낮다. 90% 유휴 현금을 예탁금(0.7%)에서 RP/발행어음(~2.75~3.1%)으로 옮기면 **자본 전체 기준 세전 연 +1.8~2.2%p** — 연 6~12% 전략 대비 상대적으로 큰 몫이다. 단, KIS 오픈API 는 위탁(-01) 계좌만 지원한다는 비공식 정보가 있어 "같은 계좌에서 자동 스윕"은 불확실하다.

### Cited Findings — 금리 (세전, 개인)
- [언론] 기준금리: 2026년 7·8·11월 각 0.25%p 인상, 2.50% → 3.25%; 최근 인상 **2026-11-26**; CMA 인상 다수는 11-27, 미래에셋 RP형·대신·KB 는 11-30 반영 — [뉴스투데이 2026-11-30](https://news2day.co.kr/article/20261130500327)
- [언론] RP형 CMA (7월 인상 전 → 2026-11-30 기사 시점): 삼성·KB 2.00→2.75%, 교보 2.20→2.95%, 하나 2.05→2.80%, 신한 1.95→2.70%, 대신 2.35→3.05%, 유안타 2.75%, 미래에셋 2.50%, 한화 2.70~2.85%(잔액 구간별); 국공채 RP형 2.30→3.00% — [뉴스투데이](https://news2day.co.kr/article/20261130500327)
- [언론] MMW형: 한국투자 2.32→3.07%(보수 차감 후 세전, 비대면 개인 3.27%), NH 2.28→3.03%, 메리츠 2.37→3.07%; 미래에셋 Wrap 2.22→2.97% — [뉴스투데이](https://news2day.co.kr/article/20261130500327)
- [언론] 발행어음형 CMA: 하나 3.10%, 삼성·KB 2.85%, 메리츠 2.75%, 미래에셋 2.70%. 1년 만기 발행어음(CMA 아님): 미래에셋 3.40→4.05%, 신한 3.65→4.15%, 삼성 3.95→4.10%, 메리츠 특판 5.9% — [뉴스투데이](https://news2day.co.kr/article/20261130500327)
- [블로그, 한투 공시 인용] 한국투자증권 CMA 공시(2026-12-04 조회): RP형 2.75%(기준일 2026-11-30, 1~30일 구간), 발행어음형 3.10%(법인 2.95%, 기준일 2026-12-02), MMF형 1주 실적 3.28/3.41/3.43%·12개월 실적 2.80~2.87%(기준일 2026-12-03, 실적배당) — [tilnote](https://tilnote.io/pages/6b11e7e39ce5bbb9505a3bae)
- [블로그 인용 공시] 2025년 비교점: 한투 CMA RP형 개인 1~30일 연 2.05%(기준일 2025-06-02) — [한국투자증권 CMA 안내](https://www.truefriend.com/main/mall/opencma/CmaInfo.jsp) (검색 요약 경유, 원 페이지 시점 재확인 필요)
- [언론] CMA 잔액 연중 고점 117조 → 106조원(9.4% 감소), 2026-09-30 기사 — [CEO스코어데일리](https://ceoscoredaily.com/page/view/2026093015155907326)

### Cited Findings — 예탁금 이용료 (위탁계좌 대기자금)
- [언론] 28개 증권사 예탁금 이용료율 평균 **1.13%**; 카카오페이 0.15%(최저), **한국투자 0.7%**, NH 0.8%, 상상인 1.05%, 하나 1.75%, 현대차·키움·미래에셋 2.0%. 1,000만원 30일 기준 예탁금 이용료 평균 약 9,291원 vs 신용융자 이자 약 65,935원 (금투협 공시 분석, 기사 2026-08-12) — [CEO스코어데일리 2026-08](https://www.ceoscoredaily.com/page/view/2026081116173396657)
- [언론] 2026-10: 한투 100만원 이하 원화 예탁금 이용료를 연 1% → 2배(2%) 인상, 대신 100만원 이하 1%→1.5%, KB 같은 구간 +0.5%p; 10대사 100만원 이하 평균 약 1.4%. 상반기 10대사 예탁금 운용수익 약 1.2조원 vs 지급 이용료 약 4,300억원; 금감원 관행 개선 추진 — [검색 요약: SBS Biz](https://biz.sbs.co.kr/amp/article/20000337923), [그린에너지](https://greened.kr/news/articleView.html?idxno=345787) (세부는 기사 원문 확인 필요)
- 주의: 소액 구간(100만원 이하) 인상이라 **수천만원 이상 대기자금에는 기존 저율(0.7% 내외)이 적용될 가능성**이 높다(구간 구조 기준 추론).

### Cited Findings — 자동매매(KIS API) 계좌 적용 가능성
- [비공식 가이드] KIS 오픈API 는 계좌 끝자리 -01 위탁계좌만 이용 가능, -02 CMA 등은 제한 — 공식 문서 아님, 시점 불명 — [wikidocs(검색 요약 경유, 원문 403)](https://wikidocs.net/164056)
- [공식] KIS Developers 는 REST·WebSocket 기반 국내·해외 주식 시세·주문 제공 — [KIS API 포털](https://apiportal.koreainvestment.com/provider); [머니투데이방송](https://news.mtn.co.kr/news-detail/2022041410531464653)
- 발행어음·CMA 자동투자 관련 API 정보는 찾지 못함.

### 정량화 — 유휴 현금 수익의 기여 (직접 계산)
가정: 자본 1, 주식 노출 평균 10~15%, 유휴 85~90%. 이자소득세 15.4% 가정(일반과세; 세율은 일반 지식 기반, 출처 미첨부).

| 유휴 현금 처리 | 세전 금리 | 90% 유휴 기여(세전) | 85% 유휴 기여(세전) | 90% 기여(세후 15.4%) |
|---|---|---|---|---|
| 한투 예탁금 이용료 | 0.7% | +0.63%p | +0.60%p | +0.53%p |
| 업계 평균 예탁금 | 1.13% | +1.02%p | +0.96%p | +0.86%p |
| RP형 CMA (2.75%) | 2.75% | +2.48%p | +2.34%p | +2.09%p |
| 발행어음형 (3.10%) | 3.10% | +2.79%p | +2.64%p | +2.36%p |
| 과업 가정 2.5~3% | 2.5~3.0% | +2.25~2.70%p | +2.13~2.55%p | +1.90~2.28%p |

- 예탁금(0.7%) → RP형(2.75%) 전환의 **증분 = 세전 +1.85%p / 세후 약 +1.56%p (90% 유휴)**.
- 전략이 자본 전체 기준 연 6% 를 번다면 증분은 그 수익의 약 +31%(세전), 12% 라면 +15%. 즉 **유휴 현금 운용 하나가 6% 전략의 수익을 7.85% 수준으로 끌어올리는 효과**(세전, 다른 조건 불변).
- 변동성은 사실상 0 에 가깝게 더해지므로 **총수익/변동성 비율은 개선**되지만, 무위험금리 대비 초과수익 샤프는 변하지 않는다(현금 수익은 알파가 아니다 — 성과 평가 시 벤치마크를 "현금 2.75%"로 잡아야 전략 자체의 기여가 보인다).
- 역으로 보면: 10% 노출로 연 6% 를 번다는 것은 노출 자본 대비 매우 높은 수익이 필요하다는 뜻이며, 같은 기간 RP 에 100% 두기만 해도 2.75% 이므로 **전략의 진짜 초과 기여는 "6% − (유휴 현금 처리 차이)"로 다시 계산**해야 한다.

### Inferences
- KIS 위탁(-01) 계좌에서 API 매매를 하면서 유휴 현금을 높은 금리로 굴리려면, 현실적 후보는 (a) 같은 위탁계좌에서 **단기금리형 ETF**(CD·KOFR 금리 추종 액티브 ETF 등)를 매수해 대기자금으로 두는 방식, (b) 수동으로 CMA/발행어음 계좌로 자금을 옮겨 두고 필요분만 위탁계좌로 이체하는 방식이다. (a) 는 레버리지·인버스가 아닌 현물 ETF 라 시스템 규칙(현금 현물만)과 충돌하지 않는 것으로 보이나, 매수가능현금(`ord_psbl_cash`) 계산·매도 결제(T+2) 지연·ETF 매매비용이 엔진 로직에 영향을 준다(추론, 미검증).
- 금리형 ETF 의 매도 대금은 T+2 결제라 당일 신규 매수 재원으로 바로 쓰려면 증거금/재사용 규칙 확인이 필요 — 손절 감시·주문 경로에 끼어들지 않는 "장후 일괄 정리" 방식이 안전해 보인다.
- 모의투자 계좌에는 이 효과가 없다 — 모의 성과에 유휴 현금 수익을 가상으로 더해 비교해야 실거래 기대치를 왜곡 없이 볼 수 있다.

### Gaps
- KIS API 의 계좌 유형 제한은 비공식 출처뿐 — 공식 공지·고객센터 확인 필요.
- 단기금리형 ETF(CD금리·KOFR) 2025~2026 실현 수익률·보수는 이번 조사에서 확보 못 함.
- 예금자보호: 한 블로그는 RP형이 5,000만원 한도 보호된다고 썼으나([tilnote 검색 요약](https://tilnote.io/pages/6b11e7e39ce5bbb9505a3bae)), 일반적으로 RP형·발행어음형 CMA 는 예금자보호 대상이 아니고(종금형 CMA·위탁 예수금만 해당) — 본 조사에서 공식 출처로 확인하지 못했으므로 **상충 정보로 표시**, 예금보험공사 확인 필요.
- 예탁금 이용료 고액 구간(1억원 등) 별 요율표는 원문 미확보.

---

## Q5. 코어-위성 구조, KOSPI200 장기 보유 vs 개인 능동매매

### Takeaway
코어-위성의 정량 근거를 직접 다룬 Vanguard 연구는 이번 조사에서 찾지 못했다. 한국 자료로는 (블로그 수준이지만) **KODEX 200 단순 보유가 2003~2026 CAGR 11.3% 로 대표적 추세추종 규칙(7.9%)을 이겼고**, 자본시장연구원 자료들은 **개인의 잦은 매매·군집 매매가 비용과 반전으로 성과를 깎는다**고 일관되게 보고한다. 따라서 "유휴 현금 일부를 지수 ETF 코어로"라는 선택지는 근거상 유력하나, 우리 시스템 목표(안전한 수익·낮은 낙폭)와의 위험 수준 차이를 명시적으로 판단해야 한다.

### Cited Findings
- [블로그·한국] KODEX 200 보유 2003~2026 누적 +1,096.91%, CAGR 11.3% (50/200일 골든크로스 7.9%) — [AlgoLab](https://algolab.co.kr/blog/golden-cross-kodex200-backtest-23years-2026)
- [공식/정보] KODEX 200 상장 2002-10-14, 총보수 0.15%, 분기 분배(PR형). 동일 지수 RISE·ACE·PLUS 200 총보수 0.02% — [funetf](https://www.funetf.co.kr/product/etf/view/KR7069500007); [머니투데이 2025-10](https://www.mt.co.kr/stock/2025/10/30/2025102908373541343)
- [언론] KODEX 200 2025년 연초 이후(2025-10 기사 시점) +75.33% — 단일 연도 수치라 장기 기대수익 근거 아님 — [머니투데이](https://www.mt.co.kr/stock/2025/10/30/2025102908373541343)
- [실무·한국] 개인 순매수 군집 후 수익률 반전; 매수 다음날 이익 포지션 41% 매도 vs 손실 22%(처분효과) — [자본시장연구원](https://www.kcmi.re.kr/report/report_view?report_no=598); [Investing.com 요약](https://kr.investing.com/analysis/article-200435849)
- [언론·한국] 2026년 보고서: 개인 순매수 종목은 특히 코스닥에서 향후 6개월 시장 대비 부진 — [Investing.com](https://kr.investing.com/analysis/article-200458239)
- [실무] Vanguard: 액티브 펀드는 시장 위험 외 액티브(개별) 위험을 추적오차 등으로 평가해야 함(2024-08) — [Vanguard considerations for active fund investing](https://externalcrewnet.vanguard.com/content/dam/corp/research/pdf/considerations_for_active_fund_investing.pdf)

### Inferences
- 우리 시스템 관점의 코어-위성 번역: 코어 = 유휴 현금(RP/금리형 ETF) 또는 지수 ETF, 위성 = 현재 단기 전략. **"코어를 지수 ETF 로"는 수익 기대를 높이지만 자본 전체의 낙폭을 지수 수준(KOSPI 역사적 MDD 50% 이상)으로 끌어올린다** — "안전한 수익 개선"이 목표라면 코어는 현금성(금리) 자산이 맞고, 지수 코어는 비중을 작게·별도 승인 사항으로 다뤄야 한다(추론).
- 지수 코어에 국면 필터(Q1)를 붙이면 낙폭은 줄지만 한국 블로그 근거상 수익이 보유보다 낮아질 수 있고, 판정 빈도를 월 1회로 낮춰야 휩소 비용이 통제된다.
- 시스템의 "현금 현물만" 규칙 하에서 지수 ETF·금리형 ETF 는 허용 범위로 보이나, 시스템 규칙이 ETF 보유(손절선 없는 장기 포지션)를 허용하는지는 기존 "손절선 없는 잔여 포지션은 다음 장 매도 예약" 규칙과 충돌할 수 있다 — 설계 판단 필요(추론).

### Gaps
- Vanguard/Morningstar 의 코어-위성 정량 연구(위성 비중별 추적오차·정보비율)는 이번 조사에서 확보 못 함.
- KOSPI200 TR(배당 재투자) 장기 CAGR·MDD 의 공식 수치(지수 산출기관·운용사) 미확보 — 블로그 11.3% 는 가격/배당 포함 여부 불명.
- 한국 개인 능동매매의 비용 차감 후 연환산 성과를 직접 KOSPI200 보유와 비교한 원문 수치는 미확보(신규 투자자 손실 비율 등 2차 인용만).
