---
name: feedback-exclude-analysis-json
description: output/reports/*.json 분석 산출물은 소스 파일이 아니므로 커밋 스테이징에서 제외한다
metadata:
  type: feedback
---

output/reports/ 하위의 JSON 파일은 LLM 분석 파이프라인이 생성하는 런타임 산출물이다. 소스 코드가 아니므로 배포 커밋에 포함하지 않는다.

**Why:** git status에 untracked로 표시되더라도 이는 투자 리포트 데이터이며, Vercel 빌드에 필요하지 않다. 프론트엔드 소스(frontend/), 스크립트(scripts/), 설정(CLAUDE.md) 등만 커밋 대상.

**How to apply:** git add 시 파일을 명시적으로 지정하고, output/ 디렉터리는 항상 제외한다. 추후 .gitignore에 output/ 추가를 검토할 수 있다.
