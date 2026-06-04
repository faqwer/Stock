---
name: feedback-deploy-policy
description: 배포 시 반드시 준수해야 하는 커밋 정책 — 소스만, dist·node_modules·.env 절대 금지
metadata:
  type: feedback
---

소스 파일만 커밋한다. 빌드 산출물(`dist/`)·의존성(`node_modules/`)·환경파일(`.env`)은 절대 스테이징하지 않는다.

**Why:** Vercel이 push 후 자체적으로 `npm run build`를 실행하므로 dist를 커밋하면 중복이고 저장소가 오염된다. `.env`는 KIS API 키 등 민감 정보를 포함한다.

**How to apply:**
- 스테이징 전 `git check-ignore -v` 로 dist·node_modules·.env가 gitignore 대상인지 교차 확인.
- `git diff --name-only --cached`로 스테이지 목록을 반드시 최종 검토한 뒤 커밋.
- force-push(`--force`) 및 훅 우회(`--no-verify`) 금지.

[[project-vercel-setup]]
