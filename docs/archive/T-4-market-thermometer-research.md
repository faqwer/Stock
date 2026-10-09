# T-4 시장 온도계 — 외부 데이터 소스 조사 (2026-08-24)

**상태:** **T-4 온도계 진행하지 않기로 함 (2026-08-24 사용자 결정 · "굳이 필요없을 것 같아").**
나중에 재개할 수도 있어 조사 결과만 보존. 재개 시 이 문서 · 아래 나스닥 옵션 · KOSPI/KOSDAQ
단독 온도계 구성을 먼저 확인한다. 자발적으로 열지 마라.

**목적:** T-4 원래 요구(KOSPI·VIX·환율·금리·원자재의 5년 백분위) 중 KIS 로 안 되는
4개 지표(VIX·환율·금리·원자재)의 무료 소스·라이선스·호출 한도·비용 확인.

**원칙 재확인:**
- KOSPI·KOSDAQ 은 `scripts/market-indicators.mjs` 가 이미 KIS `inquire-index-price` 로 뽑음
- 나머지 4개는 KIS 안 되거나 별도 신청 대상(백로그 §11-5 미결과 겹침)
- 제0원칙 — 유료 인프라·유료 API 도입은 승인 대상

---

## 지표별 권장 소스

| 지표 | 권장 소스 | 인증 | 무료 한도 | 라이선스 |
|---|---|---|---|---|
| **VIX** | CBOE 공식 CSV 다운로드 | 없음 | 정적 파일 | ⚠️ TOS 에 자동화 반복 다운로드 명시 조항 검색 미확인 |
| **환율 USD/KRW** | 한국은행 ECOS OpenAPI | 무료 키(자동 발급) | 공식 명시치 검색 미확인(국내 사례 10k/day 언급) | ✅ 공공데이터 |
| **금리(한국 기준금리)** | 한국은행 ECOS | 위와 동일 | 위와 동일 | ✅ 공공데이터 |
| **금리(미국 10년 국채)** | FRED (`DGS10`) 또는 Treasury Fiscal Data API | FRED 무료 키 / Treasury 불필요 | FRED 120 req/min | ✅ Treasury public domain · FRED 자체 OK |
| **원자재(WTI)** | EIA API(원천) 또는 FRED (`DCOILWTICO`) | EIA 무료 키 · 5k/hour | 넉넉함 | ✅ 미국 정부 저작물 |
| **원자재(금)** | FRED (`GOLDAMGBD228NLBM`) | FRED 키 | 위와 동일 | ⚠️ 원천이 LBMA — 상업 재배포 회색지대. 개인 판단 신호 사용은 무난할 것 |

## 최종 조합 (도입 시)

- **API 키 3개** (전부 무료, 이메일 등록만): FRED · ECOS · EIA
- **CBOE VIX 는 정적 CSV** — 키 불필요
- **예상 호출량**: 하루 4~10회 × 4소스 = 최대 40 req/day → 모든 무료 한도의 1% 미만
- **비용 0원 · 유료 인프라 0 · 새 npm 의존성 0** (전부 `fetch` 로 충분)

## KIS API 지원 여부 (§11-5 관련)

- **국내 지수만 확정.** KOSPI/KOSDAQ 은 KIS `inquire-index-price` 로 이미 됨
- **해외 지수(나스닥·VIX)·환율·원자재:** KIS 문서에 명시 엔드포인트 확인 안 됨. 해외지수
  API 는 별도 신청·심사 대상. 우리 계약 상태로는 4개 지표 다 못 부른다는 전제로 진행
- **결론:** T-4 착수 시 KIS 경로는 넣지 않는 쪽 권장 — 외부 무료 소스가 라이선스도 명확하고
  KIS 호출 한도(§9.3)도 아낌

## 회색지대·리스크 (착수 시 사용자 확인 필요)

1. **Yahoo Finance / `yfinance` 는 배제 권장.** TOS 원문 인용: *"must not... exploit for
   any commercial purposes... trade..."* — `yfinance` 는 비공식 스크래퍼. 개인 자동매매의
   상업성 여부는 판례 없음. 후보 목록에서 뺀다
2. **CBOE VIX 다운로드** — 개인 사용은 명확하나 자동화된 반복 다운로드에 대한 명시 조항이
   검색으로 확인 안 됨. 착수 전 [CBOE Terms](https://cboe.com/us/options/market_statistics/historical_data/)
   를 사용자가 열어 확인. 대안: FRED 의 `VIXCLS`(원천이 CBOE 라 하위 라이선스 승계 가능성)
3. **FRED 서드파티 원천 승계** — FRED 자체는 자유 사용이나 원천이 상업 제공자(S&P·LBMA 등)면
   그 라이선스가 승계됨. VIX(CBOE)·금(LBMA)이 여기 걸린다. 개인 판단 신호로만 쓰고 재배포·
   화면 노출 안 하면 실무상 리스크 낮음
4. **하루 호출 상한** — 예상량은 낮으나 개발 중 실수로 폴링 루프를 걸면 순식간에 넘긴다.
   착수 시 **하루 1회 캐시 + 파일 저장** 을 스펙에 못박기

## 착수 시 검토할 것 (스펙 초안 힌트)

- **호출 시점:** 장전 브리핑 트랙에 얹혀 하루 1회
- **캐시 경로:** `state/market-thermometer.json` (KIS 산출물과 동일 파일 저장 구조)
- **재배포 금지:** 데이터를 웹 화면에 그대로 노출하지 않고 **엔진 판단용 백분위 값만** 노출
  (LBMA·CBOE 승계 라이선스 회피)
- **캐시 miss 대응:** 소스 다운 시 이전 값 재사용 + 경보. 브리핑을 막지 않는다
- **KOSPI/KOSDAQ 백분위** 는 이 지표군 없이도 KIS 로 독립 계산 가능 — T-4 를 KOSPI/KOSDAQ
  만으로 축소하는 옵션(사용자 제안)도 열려 있다

## 원본 근거 링크

- [FRED API Terms of Use](https://fred.stlouisfed.org/docs/api/terms_of_use.html)
- [한국은행 Open API 서비스](https://ecos.bok.or.kr/api/)
- [Yahoo Terms of Service](https://legal.yahoo.com/us/en/yahoo/terms/otos/index.html)
- [CBOE VIX Historical Data](https://cboe.com/us/options/market_statistics/historical_data/)
- [EIA Open Data API Documentation](https://www.eia.gov/opendata/documentation.php)
- [Treasury Fiscal Data API](https://fiscaldata.treasury.gov/api-documentation/)

---

## 부록 A — 나스닥 지수 옵션 (2026-08-24 조사)

원 T-4 에는 없지만 후속 논의에서 사용자가 "코스피·코스닥·나스닥" 셋을 언급해 함께 조사.

| 옵션 | 소스 | 라이선스 | 인증·비용 | 판단 |
|---|---|---|---|---|
| **A. KIS 해외지수 API** | KIS OpenAPI | KIS 계약 범위 | 이미 앱키 보유 | ⚠️ 나스닥 종합지수 코드가 KIS 문서에 명확 안 됨 (S&P500 `PSPX`·다우 `.DJU` 만 확인). **별도 신청 대상일 가능성** — 착수 시 KIS 개발자센터에서 실제 지원 여부 확인 |
| **B. FRED `NASDAQCOM`** | FRED | ⚠️ **"Copyrighted: Pre-Approval Required"** (Nasdaq OMX Group) | FRED 무료 키 | 원천 라이선스 문구가 CBOE/LBMA 보다 강함. 재배포·상업사용은 명시적 사전 승인 필요. **화면 노출 목적이면 배제 권장** |
| **C. QQQ / ONEQ ETF 를 KIS 로 조회** | KIS 해외 개별종목(`get-price.mjs:56`) | 개별종목 시세 = 우리가 이미 쓰는 경로 | 이미 됨 · 새 키 0 · 새 라이선스 0 | ✅ **실무상 가장 안전.** ETF 근사값이라 화면이 "QQQ · NASDAQ-100 ETF" 임을 밝혀야 (지수 그 자체가 아님) |

**권장 (재개 시): C**. 새 외부 소스 0, 새 API 키 0, 새 라이선스 검토 0. KIS 만으로 완결.
A 는 이론상 가장 깨끗하나 KIS 나스닥 종합지수 코드 확인이 선행. B 는 배제.

---

## 부록 B — KOSPI/KOSDAQ 만으로 온도계 구성 (2026-08-24 논의)

외부 지표 없이 KIS 만으로 만들 수 있는 온도 축. 전부 이미 뽑거나 KIS 일봉 5년으로 계산
가능. **다만 원 T-4 의 "여러 자산군 통합 온도" 는 잃는다** — 단일 자산군(주식) 안에서의
과열/침체 판정만 남는다.

| 축 | 뜻 | 필요 데이터 | 이미 있는가 |
|---|---|---|---|
| **52주 위치** | 52주 고점/저점 대비 현재가 위치(%) | 일봉 250건 | 계산 필요 |
| **이평 이격도 백분위** | 20·60·200일선 대비 현재가 괴리(%)의 5년 백분위 | 일봉 5년 (초기 13페이지 페치 + 증분) | 계산 필요 |
| **실현변동성 백분위** | 최근 20일 종가 실현변동성의 5년 백분위 (VIX 대체) | 위와 동일 | 계산 필요 |
| **거래대금 상대치** | 20일 평균 거래대금 대비 현재 배율 | `market-indicators.mjs` 산출값 | ✅ 있음 |
| **PER/PBR 백분위** | 지수 밸류에이션 5년 백분위 | KRX 지수 PER/PBR 시계열 | ⚠️ KIS 지원 여부 미확인 |
| **20일선 상회 연속일수** | 국면 판정이 쓰는 값 | `aboveMA20Days` | ✅ 있음 |

**국면 판정과 겹친다.** 위 지표 다수는 이미 `market-regime-analyst` 가 소비 중이므로,
온도계로 화면화한다는 건 "국면 판정 재료의 시각화" 가 된다. 재개 시 국면 카드와의 중복
여부를 먼저 판정한다.

---

## 부록 C — 후보 X (Market Pulse) 와의 관계

두 개는 다른 화면이다. 재개 시 헷갈리지 말 것.

| 화면 | 목적 | 데이터 |
|---|---|---|
| **후보 X 스파크라인** | 지금 시장 방향을 눈으로 봄 | 지수 종가선 (직선 하나) |
| **T-4 온도계** | 지금이 5년 대비 얼마나 뜨거운가 (백분위) | 위 부록 B 의 축들 |

**같은 데이터(KIS 지수 일봉)를 공유**하므로 재개 시 한 스펙으로 묶어 화면 하나에 스파크라인
+ 온도 게이지를 나란히 두는 옵션도 열려 있다.
