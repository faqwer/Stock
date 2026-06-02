---
name: project-vercel-config
description: Vercel 프로젝트 설정 및 GitHub 연동 상태
metadata:
  type: project
---

Vercel ↔ GitHub 연동이 완료되어 있음. `origin`(https://github.com/faqwer/Stock.git)의 `main` 브랜치에 push하면 Vercel이 자동 빌드·배포를 트리거한다.

**Vercel 설정:**
- Root Directory: `frontend`
- Framework: Vite (자동 감지)
- Build Command: `npm run build`
- Output Directory: `dist`

**Why:** 모노레포 구조로 앱이 저장소 루트가 아닌 `frontend/` 하위에 위치하기 때문에 Root Directory 설정이 필수다.

**How to apply:** push 전 별도 Vercel 연결 안내 불필요. push만 하면 자동 배포 트리거됨. 배포 확인은 vercel.com 대시보드 Deployments 탭에서 한다.

**최근 배포 이력:**
- 2026-06-02: 커밋 3500ee9 — POSCO홀딩스 신규 리포트 + 삼성SDI·LG에너지솔루션 현재가 정정. 푸시 성공, Vercel 자동 배포 트리거됨.
