---
name: project-verdict-color-mapping
description: 판정 5단계별 컬러 시맨틱 및 아이콘 매핑 규칙 (VerdictBadge, ReportList 공통)
metadata:
  type: project
---

## 판정 컬러 시맨틱

| 판정 | 배경 | 텍스트 | 보더 | 아이콘 |
|------|------|--------|------|--------|
| 적극 매수 | #dcfce7 | #14532d | #16a34a | ▲▲ |
| 분할 매수 | #d1fae5 | #065f46 | #059669 | ▲ |
| 관망       | #f3f4f6 | #374151 | #9ca3af | ─ |
| 비중 축소  | #fff7ed | #7c2d12 | #f97316 | ▼ |
| 매도       | #fee2e2 | #7f1d1d | #dc2626 | ▼▼ |
| null/unknown | #f3f4f6 | #6b7280 | #d1d5db | ? |

## 감성/등급 컬러

- 재무 등급 A/B: 그린 계열, C: 오렌지 계열, D: 레드 계열
- 뉴스/업종 긍정: 그린, 중립: 그레이, 부정: 레드
- 호재 불릿: #059669, 악재 불릿: #dc2626
- 긍정 요인(financial): #2563eb, 리스크: #f97316, 업종 노트: #7c3aed

**Why:** 투자 판정의 위험 수준을 직관적으로 전달하기 위한 일관된 컬러 체계.
**How to apply:** VerdictBadge, ReportList 미니 배지에 동일 컬러 적용. 신규 판정 추가 시 이 표 먼저 갱신.
