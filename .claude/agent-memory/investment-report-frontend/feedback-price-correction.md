---
name: feedback-price-correction
description: 가격 정정 작업 시 계산값 불일치 발견 및 정정 절차
metadata:
  type: feedback
---

사용자가 지정한 가격 수치라도 currentPrice × (1±%) 계산으로 검증한 뒤, 불일치 시 정확한 계산값으로 덮어쓴다.

**Why:** 사용자가 제공한 006400 stopLossPrice1(561,820)이 646,000 × 0.87 = 562,020과 200원 차이가 있었다. 사용자의 의도는 -13% 손절이므로 % 기준 계산값이 권위값이다.

**How to apply:** 모든 가격 기반 수치 기록 후 반드시 `node -e` 로 계산 검증 — 1원 단위 불일치도 정정한다. 검증 없이 사용자 제공 수치를 그대로 기록하면 % ↔ 가격 정합성이 깨진다. [[project-frontend-stack]]
