---
name: project-vercel-setup
description: Vercel 프로젝트 배포 설정 — Root Directory, 빌드 커맨드, 브랜치 등 핵심 구성
metadata:
  type: project
---

Vercel 프로젝트는 GitHub 저장소 `faqwer/Stock`과 연동되어 있으며, `main` 브랜치 push 시 자동 배포가 트리거된다.

**Vercel 프로젝트 설정 (확인된 정책)**
- Root Directory: `frontend`
- Framework Preset: Vite
- Build Command: `npm run build`
- Output Directory: `dist`
- 프로덕션 브랜치: `main`

**Why:** 모노레포 구조로 앱이 저장소 루트가 아닌 `frontend/` 하위에 있음. 서버리스 프록시(`frontend/api/quote.ts`)가 있어 Root Directory가 `frontend`여야 `/api/quote`가 정상 인식됨.

**How to apply:** push 전 Vercel 설정이 변경됐을 가능성이 있으면 대시보드에서 Root Directory를 재확인한다.

[[reference-deploy-history]]
