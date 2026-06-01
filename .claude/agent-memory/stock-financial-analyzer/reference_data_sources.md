---
name: reference-data-sources
description: 한국 상장사 재무 분석에 쓰는 데이터 출처별 신뢰도·시차·주의점
metadata:
  type: reference
---

한국 종목 재무 데이터 출처.

- **FnGuide(comp.fnguide.com, A+종목코드)**: 표준화된 연결 재무지표(매출/영업이익/순이익/마진/PER/PBR/ROE/부채비율). 회사 발표와 영업이익 정의가 다를 수 있음(AMPC 등 조정 항목 제외 기준일 때가 있음). 가장 신뢰할 만한 1차 정량 출처.
- **회사 IR 보도자료(inside.lgensol.com 등)**: 헤드라인 실적은 회사 기준(LGES는 AMPC 포함). 회사가 강조하는 숫자라 긍정 편향 주의.
- **한국경제(markets.hankyung.com/stock/<code>/financial-summary)**: 컨센서스·추정치 포함. 미래 연도(2026E) 수치는 추정.
- **밸류라인/와이즈리포트/캐치**: 보조 확인용.

**시차**: 연간 확정 실적은 보통 1월 말 발표, 사업보고서(상세 재무상태표)는 3월. 유동비율 등 세부 항목은 분기보고서 반영에 시차 존재.
**주의**: 회사 발표 영업이익과 FnGuide 영업이익이 충돌하면 둘 다 제시하고 기준 차이를 명시. [[sector-battery-benchmarks]]
