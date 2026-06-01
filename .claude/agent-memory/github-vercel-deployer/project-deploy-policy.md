---
name: project-deploy-policy
description: 배포 정책 — 소스-온리, 로컬 빌드 없음, Vercel이 빌드 담당
metadata:
  type: project
---

배포 정책은 **소스-온리**. 로컬에서 `npm run build`를 수행하지 않는다. 빌드는 push 후 Vercel이 자체적으로 실행한다.

**커밋 제외 대상:** `dist/`, `node_modules/`, `.env`
- `frontend/dist` → 루트 `.gitignore`에서 `**/dist/` 패턴으로 무시됨
- `frontend/node_modules` → `frontend/.gitignore`에서 `node_modules` 패턴으로 무시됨

**Why:** Vercel이 빌드를 담당하므로 로컬 빌드는 중복이다. 빌드 성공 여부는 push 후 Vercel 배포 결과(대시보드)로 확인한다.

**How to apply:** push 전 `git check-ignore -v frontend/dist frontend/node_modules`로 gitignore 적용 여부만 확인. 로컬 빌드 단계 생략.
