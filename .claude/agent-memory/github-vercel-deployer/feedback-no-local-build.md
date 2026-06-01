---
name: feedback-no-local-build
description: 로컬 빌드(npm run build) 수행 금지 — Vercel이 빌드 담당
metadata:
  type: feedback
---

로컬에서 `npm run build`를 실행하지 않는다. 빌드 검증 단계를 배포 전 게이트로 두지 않는다.

**Why:** 배포 정책이 소스-온리로 확정됨. Vercel이 자체적으로 `npm run build`를 실행하므로 로컬 빌드는 중복이며 불필요하다.

**How to apply:** 저장소 위생 점검(dist/node_modules 추적 안 됨 확인) → 소스 스테이징·커밋 → push 순서로 진행. 빌드 성공 여부는 Vercel 대시보드에서 확인하도록 사용자에게 안내한다.
