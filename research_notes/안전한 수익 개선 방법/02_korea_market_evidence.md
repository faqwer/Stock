# 한국 주식시장(KOSPI/KOSDAQ) 수익률 이상현상·전략 실증 근거 — 롱온리 관점

> 작성 2026-12-15 · 웹 검색 약 20회 기반. 대부분 **초록·검색 요약 수준**으로 확인했고, 본문까지 읽은 것은 Sim & Kim(JDQS 2021)과 Kang·Ryu·Webb(IAJ) 초록뿐이다. 수치는 출처에 적힌 것만 옮겼다. 투자 자문 아님.

## 1. 모멘텀 vs 반전 (횡단면 · 52주 신고가 · 시계열 · 산업)

### Takeaway
한국에서 표준 횡단면 모멘텀(12-2)은 **유의하지 않거나 반전이 우세**하다. 살아남는 변형은 "최근 6개월을 뺀 중기 모멘텀(12-7)"과 "52주 신고가 근접도"이고, 지수 단위 추세추종(이동평균)은 시계열 모멘텀보다 샤프가 높다는 국내 연구가 있다. 단, 장중 단위에서는 **반전**이 보고된다.

### Cited Findings
- 1983~2023 한국 장기 표본: 개별종목 모멘텀 포트폴리오는 전반적으로 **반전 효과**, 산업 모멘텀은 **유의하지 않음**. 일부 하위기간에만 모멘텀이 나타나고 전체적으로 반전이 지배적. 위험요인 통제 후에도 유지. (Kang·Ryu·Webb, *Investment Analysts Journal* 54(4), DOI 10.1080/10293523.2024.2448054 — 초록에 수치 없음) — [NISC 초록](https://nisc.com/products/abstracts/38749/momentum-and-reversal-effects-in-the-korean-stock-market)
- 1999.01~2021.02 유가증권시장(월평균 약 658종목) 월간 롱숏 수익률(Newey-West t): 전통 **pret(12,2) = 0.276%/월 (t=0.85, 유의하지 않음)** · FF5 알파 0.285% (t=0.85). **pret(12,7) = 0.525%/월 (t=2.11)** · FF5 알파 0.531% (t=2.05). pret(6,2) = −0.042% (t=−0.14). 저자들은 모멘텀 기간구조가 **단기(2개월) 반전 효과의 발현**이라고 해석. 직전 2개월을 빼는 기준(pret(12,3))이 1원→2.43원 vs pret(12,2) 1.43원. **거래비용 논의 없음.** — [Sim & Kim, JDQS 2021](https://emerald.com/insight/content/doi/10.1108/JDQS-02-2021-0005/full/html)
- Eom 등(한국증권학회지 계열, 2020): 시장 국면과 무관하게 **음(−)의 모멘텀 수익이 일관되게 관찰**되고, 과잉반응 정도가 모멘텀 효과에 유의하게 영향 — [검색 요약 경유](https://www.emerald.com/insight/content/doi/10.1108/JDQS-01-2021-0001/full/html) (원문 미확인)
- 2009 재무관리연구: White's Reality Check 적용 시 기존 모멘텀·역발상 전략의 유의성은 **데이터 스누핑 왜곡**이 있고, 위험 조정 후 약형 효율성 기각 불가 — [재무관리연구](https://koreascience.or.kr/article/JAKO200920149325768.page?lang=en) (오래된 표본)
- KOSPI200 하위 유니버스: 대형주(KOSPI50)가 모멘텀 성과를 **훼손**하고, 외국인 매매가 그 원인일 수 있음 — [arXiv 1211.6517](https://ar5iv.arxiv.org/html/1211.6517) (2012, 오래됨)
- 52주 신고가 전략(GH)·RR 모멘텀이 JT 모멘텀보다 유용하며 위험 조정 후에도 결과 동일 (한국자료분석학회지 2021) — [교보 스콜라](https://scholar.kyobobook.co.kr/article/detail/4010028467563)
- 비한국 교차시장 연구: 52주 신고가 모멘텀은 **낙관 심리기 양(+), 비관기 음(−)** 수익 — [Brunel 원문](https://bura.brunel.ac.uk/bitstream/2438/31239/1/FullText.pdf)
- 시계열 모멘텀(TSM) vs 이동평균(MA) — 한국 (2024, 동국대 *Business and Case Studies*): 두 전략 수익률 상관 평균 0.8 이상, **MA 가 샤프·젠센 알파 더 높음**(신호가 더 일찍 나오고, 이른 신호가 양의 수익) · 주가 폭락위험에 둘 다 둔감 — [교보 스콜라](https://scholar.kyobobook.co.kr/article/detail/4010068674156) (표본기간·비용 미확인)
- 실무 블로그: KOSPI 구성종목 70% 이상이 200일선 위일 때 KOSPI 연환산 +33.7% — [SentimenTrader](https://sentimentrader.com/blog/koreas-gains-are-good-for-tech-too) (방법론 불명 · 참고용)
- 장중: KAIST 석사논문(KOSPI 809종목, 2011~2020 고빈도) — 해외와 달리 **첫 30분 모멘텀 없음**, **마지막 1시간 반 구간에서 반전** — [KAIST](https://koasas.kaist.ac.kr/handle/10203/294938)

### Inferences
- 롱온리 "최근 급등주 추격"은 한국에서 근거가 약하다. 단기(1~2개월) 승자는 반전 위험이 크다 → 진입 신호에 **직전 1~2개월 급등 제외**(스킵 구간) 또는 52주 신고가 근접도 같은 "앵커" 기반 측정이 더 타당하다.
- 지수 수준 추세필터(MA)는 국내 연구에서 TSM 보다 나은 위험조정 성과 → 국면 필터로 쓰는 근거가 된다(개별 종목 알파가 아니라 노출 조절 용도).
- 장중 모멘텀(시초 30분 추격)은 한국에서 지지되지 않는다.

### Gaps
- Kang·Ryu·Webb 의 하위기간별 수치·롱 레그 단독 수익 미확인(유료).
- 산업 모멘텀·52주 신고가의 **2015년 이후** 성과, **거래비용 차감 후** 수치는 찾지 못했다.
- 롱 레그만(승자 포트폴리오 − 시장)의 성과를 분리 보고한 한국 연구 미확인.

## 2. 저변동성·저베타·퀄리티·가치·규모 (2015~2026 포함)

### Takeaway
한국에서 **저변동성**은 2000년 이후 비교적 강하고 비용 후에도 유의하다는 연구가 있으나 계절성·KOSDAQ 편중이 있다. **가치·수익성**은 2000~2015 표본에서 확인되나 불안정하고, **규모 효과**는 엇갈린다. 148개 이상현상 재현 연구에서 엄격한 기준(|t|>2.78)을 통과한 것은 **27.7%뿐**이다.

### Cited Findings
- 고봉찬·김진우(2014, 한국증권학회지): 1990.01~2012.12 유가증권시장. 고-저 변동성 헤지 전략이 **거래비용 차감 후 월평균 1.57%** 유의한 초과수익. 단 **2000년 이후에만 유의** — [검색 요약(SNU·KCI 계열)](https://s-space.snu.ac.kr/handle/10371/150581)
- 서울대(2019.02): 변동성 조정 전략의 추가수익 **KOSPI 연 3.23%, KOSDAQ 연 15.70%** — [S-Space](https://s-space.snu.ac.kr/handle/10371/150581)
- 서울대 석사(2016): 1993~2014 유가증권시장에서 저변동성 이상현상은 **여름(5~10월)에만** 두드러지고 11~4월에는 없음 — [S-Space](https://s-space.snu.ac.kr/handle/10371/124659)
- KAIST 석사(2016): 2000.01~2015.07 베타 기준 포트폴리오에서 무위험 대비 유의한 초과수익 찾기 어려움(저베타 효과 약함) — [KAIST](https://dspace.kaist.ac.kr/handle/10203/220708?mode=full)
- Han·Lee·Kang(2020, 선물연구): **148개 이상현상 재현**, |t|>2.78 기준 시 **27.7%만 생존**. 마이크로캡 영향이 크고, KOSDAQ 포함 여부·가치가중/동일가중에 따라 결과가 크게 바뀜. "데이터 마이닝이 이상수익의 상당 부분을 설명" — [DOAJ](https://doaj.org/article/918206c9d4184501a62872ed66451135)
- 신규 팩터모형 비교(2002.07~2015.06): 가치·수익성·투자 효과 존재, **규모 효과 증거 미약**, 분기 수익성을 쓴 수정 5요인 모형이 최선 — [vLex](https://law-journals-books.vlex.com/vid/comparison-of-new-factor-855640888)
- Perez(IJFS): 한국 가치 효과는 **시간에 따라 불안정** — [검색 요약](https://doaj.org/article/918206c9d4184501a62872ed66451135) (원문 미확인)
- 증권사 리포트: 단순 저PBR 베팅은 섹터 쏠림으로 **시장 상승기에만** 강함 · 중장기로는 **업종 내 저PBR**이 우월 — [네이버 리서치 PDF](https://ssl.pstatic.net/imgstock/upload/research/invest/1527474586905.pdf)
- 2024.01 정부 밸류업 정책 발표와 함께 극단적 저PBR 종목 급등(테마화 위험 지적) — [인베스팅 칼럼](https://kr.investing.com/analysis/article-200446636)
- 2010~2022 한국 비금융 상장사 평균 PBR 은 영·독·대만·일본보다 낮고, 2016~2022 에는 최하위 — [자본시장연구원 1811](https://www.kcmi.re.kr/report/report_view?report_no=1811)
- 2026.09: 지수 PBR 상승이 반도체·조선·방산·원전 4개 섹터에 집중 — [한경 머니](https://magazine.hankyung.com/money/article/202609082128c)

### Inferences
- 롱온리로 잡을 수 있는 가장 일관된 축은 **저변동성 롱(=고변동성·복권형 회피)**이다. 롱숏 수익의 상당 부분이 고변동성 숏 레그에서 나오는 일반적 패턴을 감안하면, 롱온리 실익은 "고변동성 종목을 피하는 것"에 가깝다(추론).
- 가치는 2024 밸류업처럼 정책·테마 국면에 몰려 나오므로 **단독 신호로는 불안정** — 수익성(ROE)과 결합하거나 업종 내 상대 비교가 낫다.
- 동일가중·KOSDAQ 소형주로 백테스트하면 이상현상이 부풀려진다(Han 등) → 자체 검증 시 가치가중·유동성 필터 필수.

### Gaps
- **2015~2026 팩터별 한국 성과(저변동성·모멘텀·퀄리티)의 공개 수치를 찾지 못했다.** 증권사 퀀트 리포트(KB·삼성·NH·신한)의 팩터 성과표는 검색에 걸리지 않았다.
- 2020 COVID·2022 약세장·2024~2026 반도체 주도장에서의 팩터별 성과 미확인.

## 3. 단기 효과: 오버나이트 vs 장중 · PEAD · 투자자별 수급

### Takeaway
한국은 **오버나이트 수익과 장중 수익이 음(−)의 관계**(시가 과잉반응 → 장중 반전)이며, 시가 과잉반응은 외국인, 장중 반전은 개인이 주도한다. **PEAD 는 2000년 이후에도 미국과 비슷한 크기로 존재**하고 개인의 역방향 매매가 원인으로 지목된다. 외국인 순매수의 예측력은 **위기 국면에 집중**되며 표본 외에서는 일반화되지 않았다는 최신 결과가 있다.

### Cited Findings
- Ham·Ryu·Webb·Yu(2023, *Finance Research Letters* 54): 한국 오버나이트 수익과 주간 수익 **음의 관계**. 개인은 오버나이트 움직임과 반대로, 국내·외국 기관은 양의 피드백 매매. 좋은 뉴스(나쁜 뉴스)일 때 오버나이트 수익이 후속 주간 수익과 비선형적으로 양(음)의 관계 — [IDEAS](https://ideas.repec.org/a/eee/finlet/v54y2023ics1544612323001526.html)
- Kwon·Eom·Jang·Hahn(2015): 외국인 매매가 **시초 과잉반응**에 기여, 개인이 **장중 반전**을 주도 — [검색 요약 경유](https://bvbvf1.bib-bvb.de/vufind/PrimoRecord/cdi_nrf_kci_oai_kci_go_kr_ARTI_770152)
- Cheon(2020): 1998~2018 오버나이트 수익의 횡단면 예측력 · Cheon(2023): **오버나이트 수익 높고 고유변동성 높은 종목은 미래 수익 약함** — [KoreaScience](https://koreascience.kr/article/JAKO202013150643330.pdf), [KoreaScience 2023](https://koreascience.kr/article/JAKO202332543309190.pdf)
- PEAD: 2000년 이후 한국 PEAD 는 **미국과 크기·지속성이 유사** — [AAMJAF](https://ejournal.usm.my/aamjaf/article/download/aamjaf_vol15-no1-2019_5/pdf/876)
- Eom·Hahn·Sohn(2019, *Pacific-Basin FJ* 53): 개인이 실적 서프라이즈 **반대 방향**으로 매매 → 과소반응·PEAD. **외국인은 PEAD 를 활용**, 국내 기관 매매는 서프라이즈를 예측하지 못함 — [IDEAS](https://ideas.repec.org/a/eee/pacfin/v53y2019icp379-398.html)
- Goh·Jeon(2017, PBFJ 44): **52주 신고가 근처 종목은 좋은 실적 뉴스에 과소반응**(앵커링) — [EconPapers](https://econpapers.repec.org/RePEc:eee:pacfin:v:44:y:2017:i:c:p:150-159)
- 검색량 많은 기업일수록 PEAD 약함(특히 좋은 서프라이즈) — [MDPI](https://mdpi.com/2071-1050/12/22/9358)
- Kang(2026, arXiv 2601.05716): 2020~2024 투자자별 일별 매매 자료. **외국인 예측력이 위기 국면에 수 배로 증가**, 개인은 양의 충격에 비대칭적으로 모멘텀 추종. **표본 내 패턴이 표본 외에서 일반화되지 않음** — [arXiv](https://arxiv.org/abs/2601.05716)
- Choe·Kho·Stulz: 외국인은 전일 상승 종목을 사는 피드백 매매. 1997 말 이전엔 대규모 외국인 순매수 후 반전, 이후엔 없음 — [NBER w6661](https://www.nber.org/papers/w6661.pdf) (1990년대 · 쇠퇴 가능) · 외국인 운용사는 국내 대비 약 **37bp 불리**한 체결 — [NBER w10502](https://nber.org/system/files/working_papers/w10502/w10502.pdf)
- 언론: 2020.11 외국인 순매수 상위 KOSPI 종목 1개월 평균 20.14% vs 지수 14.49% — [아시아경제](https://www.asiae.co.kr/en/article/2020113009504329338) (일화적 · 통제연구 아님)

### Inferences
- **시가 갭상승 종목을 시가에 추격 매수하는 것은 한국 실증과 정면으로 반대**다(오버나이트↑ → 장중 반전). 진입은 시가 직후보다 장중 되돌림 이후가 근거상 유리할 수 있다(추론).
- 롱온리로 쓸 만한 단기 신호 후보: **양(+)의 실적 서프라이즈 후 드리프트**(특히 52주 신고가 근처·검색 관심 낮은 종목). 다만 비용 후 수치는 미확인.
- 외국인 수급 신호는 국면 의존·표본 외 실패 증거가 있어 **단독 매매 신호로 쓰기 어렵다**.

### Gaps
- PEAD 의 비용 차감 후·2015 이후 수익 수치 미확인(초록만 봄).
- 외국인·기관 순매수 기반 횡단면 포트폴리오의 공식 검증(최근 표본)을 찾지 못했다.

## 4. 거래세·비용과 고회전 전략

### Takeaway
한국 증권거래세는 **매도 시 부과**되며 2023~2025 인하 후 **2026.01 부터 KOSPI 0.05%(+농특세 0.15% = 0.20%), KOSDAQ 0.20%**로 환원됐다(국회 기재위 2025.11.30 통과 보도). 왕복 수수료·슬리피지까지 합치면 일간 회전 전략의 손익분기 장벽이 크다. 단, **"이 전략은 비용 후 사라진다"를 직접 보인 한국 연구는 찾지 못했다**(비용 후 유의하다는 쪽: 저변동성 1.57%/월).

### Cited Findings
- 2026.01 부터 거래세 KOSPI 0.05%·KOSDAQ 0.20%, KOSPI 는 농특세 0.15% 합산 시 양 시장 모두 **0.20%** — [아시아경제 2025-12-01](https://view.asiae.co.kr/en/article/2025120109040485489), [PwC 삼일 2025.12](https://www.pwc.com/kr/ko/insights/samil-commentary/samilcommenatry_dec2025_en.pdf)
- 2025 세법개정안: 금투세 폐지로 인하 전제가 사라져 거래세 환원 — [Korea Times 2025-07-21](https://www.koreatimes.co.kr/amp/economy/policy/20250721/korea-set-to-raise-stock-transaction-tax-to-offset-declining-tax-revenue), [EY](https://taxnews.ey.com/news/2025-1662-korea-announces-2025-tax-reform-proposals)
- 1990년대 외국인 운용사 체결비용 국내 대비 약 37bp 불리 — [NBER w10502](https://nber.org/system/files/working_papers/w10502/w10502.pdf)
- 고봉찬·김진우(2014): 저변동성 헤지 전략 **거래비용 차감 후에도** 월 1.57% — [S-Space](https://s-space.snu.ac.kr/handle/10371/150581)

### Inferences
- 매도세 0.20% + 수수료(양방향) + 호가 스프레드·슬리피지를 합치면 왕복 0.3~0.5% 수준이 될 수 있다(추론 · 증권사별 수수료 미확인). 하루 1회전 전략은 연 250회 × 이 비용 → **연 75~125%p 의 비용 장벽**이라 사실상 불가능 영역(추론).
- 월 1회 이하 리밸런싱(저변동성·가치·12-7 모멘텀)은 비용 내성이 상대적으로 높다.

### Gaps
- 거래세 이력 전 구간(0.30% → 0.25% → 0.23% → 0.20% → 0.18% → 0.15%)의 정확한 연도별 수치는 이번 검색에서 1차 출처로 확인하지 못했다.
- 한국 고회전 이상현상의 비용 후 소멸을 정량화한 연구 미확인.

## 5. 개인 단타 성과 (한국 · 대만 비교)

### Takeaway
한국·대만 모두 **회전율이 높을수록 손실이 크다**는 결과가 일관된다. 대만 데이트레이더 중 비용 후 꾸준히 이익을 내는 비율은 **1% 미만**이다.

### Cited Findings
- Barber·Lee·Liu·Odean(대만 1992~2006, *JFM* 2014): 비용 후 예측 가능하게 양의 초과수익을 내는 데이트레이더 **1% 미만** · 데이트레이더 집계 성과는 **15년 전부 음(−)** · 반기 기준 10명 중 8명 이상 손실 — [Day Trading Skill PDF](https://faculty.haas.berkeley.edu/odean/papers/day%20traders/Day%20Trading%20Skill%20110523.pdf), [IDEAS](https://ideas.repec.org/a/eee/finmar/v18y2014icp1-24.html)
- 같은 저자 "Learning fast or slow": 이익 그룹은 데이트레이더의 3% 미만, 거래량의 10% 미만 · 손실자도 거의 같은 빈도로 계속 매매 — [PUC-Rio PDF](https://www.econ.puc-rio.br/uploads/adm/seminarios/Learning_fast_or_slow_180606.pdf)
- 자본시장연구원(2020.03~10, 4개 증권사 표본, 신규 60,446명): 손실 비중 **기존 39% vs 신규 62%**, 잦은 거래와 밀접. 회전율 최상위 그룹의 복권형 포트폴리오 초과 거래대금 비중 38.2%. 매도 완료 거래 63% 이익 vs 보유 종목 63% 평가손(처분효과) — [파이낸셜뉴스](https://www.fnnews.com/news/202104131912345956), [KCMI](https://www.kcmi.re.kr/report/report_view?report_no=1243)
- KCMI 2021.08: 매수일 회전율 22.7%(40일 전 6.7%) · 상승 종목 매도 확률이 하락 종목의 2배 이상 — [이코노미스트](https://economist.co.kr/article/view/ecn202108290001)
- NH투자증권(2022년 국내주식 거래 245만 계좌): **회전율 높을수록 손실 큼** — [다음 뉴스 2023-01-12](https://v.daum.net/v/20230112122100856)
- 토스 인사이트 설문(2026.11, 약 1,000명): 사전 규칙대로 손절하는 비율 23.9% · 국내주식 손실자 중 규칙 손절 그룹 손실률 26.5% vs 버티기 그룹 41.7% — [Korea Times 2026-11-12](https://www.koreatimes.co.kr/economy/20261112/korean-retail-investors-struggle-to-cut-losses-holding-on-to-or-buying-more-losing-stocks) (설문 · 인과 아님)

### Inferences
- 자동매매가 "규칙 손절·저회전"을 지키는 것 자체가 개인 평균 대비 우위의 주된 원천일 가능성(추론). 회전율 증가는 수익 개선 수단이 아니다.

### Gaps
- 한국 데이트레이더만 분리한 Barber 류의 계좌 단위 학술 연구는 찾지 못했다.

## 6. 국면 의존성 (강세/약세 · 2020 · 2022 · 2024~2026)

### Takeaway
한국 전략 성과는 국면 의존이 강하다: 모멘텀은 하위기간에만, 52주 신고가는 낙관기에만, 저PBR 은 상승장·정책 국면에만, 외국인 수급 예측력은 위기기에만 나타난다는 결과가 흩어져 있다. **2020·2022·2024~2026 구간별 팩터 성과의 체계적 수치는 찾지 못했다.**

### Cited Findings
- 개별 모멘텀은 일부 하위기간에만 나타나고 전체로는 반전 우세(1983~2023) — [NISC](https://nisc.com/products/abstracts/38749/momentum-and-reversal-effects-in-the-korean-stock-market)
- Eom 등(2020): 시장 국면과 무관하게 음의 모멘텀 — [검색 요약 경유](https://www.emerald.com/insight/content/doi/10.1108/JDQS-01-2021-0001/full/html) (위 항목과 일부 상충)
- 52주 신고가 모멘텀: 낙관기 +, 비관기 − (비한국) — [Brunel](https://bura.brunel.ac.uk/bitstream/2438/31239/1/FullText.pdf)
- 저PBR: 시장 상승 담보 시 강함 — [네이버 리서치 PDF](https://ssl.pstatic.net/imgstock/upload/research/invest/1527474586905.pdf)
- 외국인 예측력 위기기 수 배(2020~2024), 표본 외 일반화 실패 — [arXiv](https://arxiv.org/abs/2601.05716)
- 저변동성 효과 여름(5~10월)에 집중(1993~2014) — [S-Space](https://s-space.snu.ac.kr/handle/10371/124659)
- PEAD 방향이 시장 심리 추세를 따름(Shin 등 2019) — [IDEAS](https://ideas.repec.org/a/gam/jsusta/v11y2019i18p5137-d268871.html)
- 2026 상반기: 상장 2,875종목 중 587종목이 52주 신고가·신저가를 모두 기록(고변동) · 2026.12.12 까지 신고가 1,508 vs 신저가 1,763 (KOSPI 8,000 돌파에도 폭 좁음) — [서울경제 2026-06-14](https://en.sedaily.com/finance/2026/06/14/kospi-tops-8000-but-52-week-lows-outnumber-highs), [서울경제](https://en.sedaily.com/finance/2026/06/14/1508-korean-stocks-hit-record-highs-but-1763-mark-lows)

### Inferences
- 2024~2026 한국은 소수 섹터(반도체·조선·방산·원전) 주도 + 시장 폭 축소 국면 → 지수와 개별종목 성과 괴리가 크고, 동일가중 종목선택 전략은 지수 대비 부진하기 쉬운 환경(추론).
- 국면 필터(지수 추세·시장 폭)로 노출을 조절하는 것은 국내 MA 연구와 국면 의존 증거 모두와 정합적.

### Gaps
- 2020 COVID 급락·반등, 2022 약세장, 2024~2026 에서의 모멘텀·저변동성·가치 팩터 수익률 수치는 이번 검색에서 1차 출처를 찾지 못했다(증권사 퀀트 리포트 원문 접근 필요).
- 한국 롱온리 팩터 ETF(저변동성·모멘텀·밸류) 실제 성과 대비 KOSPI 비교도 미수행.
