---
name: project-frontend-stack
description: 투자 리포트 프론트엔드의 기술 스택, 디렉터리 구조, 경로 규칙 요약
metadata:
  type: project
---

Vite + React + TypeScript + CSS Modules 스택. 패키지 매니저는 npm.

**핵심 경로 규칙:**
- JSON 리포트 원본: `S:\wd\Stock\output\reports\<ticker>-<date>.json`
- 프론트엔드 public: `S:\wd\Stock\frontend\public\reports\<ticker>-<date>.json`
- fetch 경로: `${import.meta.env.BASE_URL}reports/<filePath>.json` (vite.config.ts에 `base: './'`)
- 리포트 목록: `src/data/reportList.ts` — 인덱스 0이 최상단(최신). 신규 종목은 맨 앞에 추가. 동일 종목 재분석 시 generatedAt만 갱신, 중복 항목 추가 금지.

**컴포넌트 구조:**
- `App.tsx` — fetch 오케스트레이션, selectedItem 상태 관리
- `components/ReportList` — 사이드바 종목 리스트
- `components/InvestmentReport` — 메인 리포트 뷰 (루트)
- `components/VerdictBadge`, `TargetMetrics`, `SignalCard`, `RationaleList`, `Disclaimer` — 재사용 카드 컴포넌트

**타입 스키마:** `src/types/report.ts` — InvestmentReport, ReportListItem, ReportTargets 등 상세 인터페이스 정의. targets 필드는 보수/낙관 분리 구조(targetReturnPctConservative/Optimistic 등). `fundamentalStopNote` 옵셔널 필드(string | null)가 있으며, 값이 있을 때만 TargetMetrics 하단에 주황 박스로 표시됨 — 하위 호환 유지(기존 JSON에 없어도 무관).

**Why:** 기존 LG에너지솔루션 리포트 패턴을 기준으로 삼성SDI를 추가하면서 확인한 구조.
**How to apply:** 새 종목 추가 시 이 규칙을 그대로 따르고, reportList.ts 맨 앞에 신규 항목 삽입.
