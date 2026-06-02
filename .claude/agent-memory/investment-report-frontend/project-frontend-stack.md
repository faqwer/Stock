---
name: project-frontend-stack
description: 투자 리포트 프론트엔드 스택·디렉터리 구조·빌드 설정 및 JSON 저장 경로 규칙
metadata:
  type: project
---

## 프론트엔드 스택

- **빌드 도구**: Vite 6 + @vitejs/plugin-react
- **언어**: TypeScript 5.6 (strict mode)
- **UI 라이브러리**: React 18 (StrictMode)
- **스타일링**: CSS Modules (.module.css), BEM 없음 — 컴포넌트별 파일 분리
- **패키지 매니저**: npm
- **프로젝트 루트**: `S:\wd\Stock\frontend\`

## 디렉터리 구조

```
frontend/
  src/
    types/report.ts          — 공유 TypeScript 인터페이스
    data/reportList.ts       — 종목 목록 (정렬: 최신 우선)
    components/
      VerdictBadge.tsx/.module.css
      TargetMetrics.tsx/.module.css
      SignalCard.tsx/.module.css   (3종 카드 단일 파일)
      RationaleList.tsx/.module.css
      Disclaimer.tsx/.module.css
      ReportList.tsx/.module.css   (사이드바)
      InvestmentReport.tsx/.module.css (루트 뷰)
    App.tsx / App.module.css
    main.tsx / index.css
    vite-env.d.ts            — CSS Modules 타입 선언
  public/reports/            — fetch 가능한 JSON 복사본
  dist/                      — 빌드 아티팩트
```

## JSON 저장 경로 규칙

- 원본(정규): `S:\wd\Stock\output\reports\<ticker>-<YYYY-MM-DD>.json`
- 프론트엔드 fetch용: `S:\wd\Stock\frontend\public\reports\<ticker>-<YYYY-MM-DD>.json` — **이 경로가 실제 서빙 경로**
- `frontend/public/reports/`는 워킹트리에서 `ls`(bash)로 빈 것처럼 보일 수 있으나 실제로는 파일이 존재. Python `os.path.exists()`나 `git ls-files`로 확인할 것.
- 새 종목 분석 시 두 경로 모두 생성. 재분석 시 **새 날짜 파일명으로 신규 생성** + reportList.ts의 generatedAt·filePath 갱신.
- 구버전 파일(이전 날짜)은 그대로 두어도 됨(filePath가 변경되어 더 이상 참조되지 않음).

## 리포트 리스트 관리 정책

- `src/data/reportList.ts`에서 종목 목록 관리
- 정렬: generatedAt 내림차순 (최신 상단)
- 신규 종목: 배열 앞에 push
- 재분석: 동일 ticker 항목의 generatedAt·filePath 갱신 (중복 항목 금지), 배열에서 해당 항목을 index 0으로 이동
- 삭제: ticker로 필터링하여 항목 제거

## 현재 등록 종목 (2026-06-02 기준)

| 순번 | ticker | 종목명 | 판정 | 최신 파일 |
|------|--------|--------|------|-----------|
| 1 | 005490 | 포스코홀딩스 | 분할 매수 | 005490-2026-06-02.json |
| 2 | 006400 | 삼성SDI | 분할 매수 | 006400-2026-06-01.json |
| 3 | 373220 | LG에너지솔루션 | 분할 매수 | 373220-2026-06-01.json |

## 손절 스키마 관행

- **2단계 손절 구조**: `stopLossPrice1`/`stopLossPct1`(1차 부분 손절) + `stopLossPriceAll`/`stopLossPctAll`(전량 손절)
- **펀더멘털 트리거**: `fundamentalStopNote` 필드 — 해당 판정에 펀더멘털 손절 조건이 명시된 경우 포함(삼성SDI·포스코홀딩스 사례), 없으면 생략
- **R:R 비율**: `riskRewardRatioFirst`(1차 기준)·`riskRewardRatioAverage`(평균) 두 필드로 분리

**Why:** 초기 프로젝트에 프론트엔드 관행 없어 Vite+React+CSS Modules로 신규 구성.
**How to apply:** 추후 컴포넌트 추가 시 동일 src/components/ 패턴 따름.
