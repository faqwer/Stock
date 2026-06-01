---
name: reference-data-sources
description: 국내 KOSPI/KOSDAQ 종목 재무 데이터 확보용 출처별 신뢰도와 반영 시차
metadata:
  type: reference
---

국내 종목 재무 분석 시 웹 검색으로 확보 가능한 출처와 특성.

- **FnGuide(comp.fnguide.com)** — 연도별 재무제표/투자지표 표준. 신뢰도 높음. 분기 보고서 반영 시차 있음.
- **한국경제 markets.hankyung.com/stock/<코드>/financial-summary** — 부채비율·유동비율·순차입금 등 안정성 지표와 추정치(E) 함께 제공.
- **삼성SDI 등 기업 공식 IR/보도자료** — 분기/연간 실적 발표 원문, 가장 정확하나 표준 비율은 직접 계산 필요.
- **증권사 리포트 PDF(SK증권, IBK 등)** — 2022~2026E 시계열 투자지표 표 형태로 정리되어 추세 파악에 유용.
- **investing.com / stockanalysis.com / Daum 금융** — PER/PBR/BPS/EPS 등 밸류에이션 실시간 지표.

**How to apply:** 연도별 매출·이익은 기업 IR + FnGuide, 안정성 비율(부채/유동)은 한경 financial-summary, 밸류에이션(PBR/EPS)은 Daum/investing 교차 확인. 적자 종목은 PER이 음수/무의미하므로 PBR 우선. 데이터 시점 불일치 가능성 항상 명시.
