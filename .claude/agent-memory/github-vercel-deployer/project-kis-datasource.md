---
name: KIS Open API 데이터 소스 전환 완료
description: Yahoo Finance에서 KIS Open API로 시세 어댑터 교체 완료 상태 및 환경변수 설정
type: project
---

시세 데이터 소스를 Yahoo Finance(비공식, 15~20분 지연)에서 한국투자증권 KIS Open API로 단일 전환 완료. 커밋 `0cc74ab`(2026-06-01).

**변경 범위**
- `frontend/api/quote.ts`: KIS OAuth 토큰 캐시 + 국내(KOSPI/KOSDAQ)/해외(NASDAQ/NYSE/AMEX) 어댑터 인라인
- `scripts/get-price.mjs`: KIS REST 호출로 교체 (`node --env-file=.env scripts/get-price.mjs <ticker> [market]`)
- `.env.example`: 키 발급 안내 포함(플레이스홀더만, 시크릿 없음)
- 프론트(`useQuote`/`LivePrice`/`PriceChart`): **무수정** — 인터페이스 보존

**Vercel 환경변수 (사용자가 대시보드에서 등록 완료)**
- `KIS_BASE_URL` — 모의(VTS): `https://openapivts.koreainvestment.com:29443`
- `KIS_APP_KEY`
- `KIS_APP_SECRET`

**Why:** Yahoo Finance는 비공식 엔드포인트로 안정성·약관 리스크 존재. KIS는 공식 무료 API이며 증권 계좌 개설 후 앱키 발급 가능.

**How to apply:** 향후 시세 관련 오류(502 등) 발생 시 KIS 필드명(`ovrs_nmix_*` 등)이 실제 스펙과 다를 가능성 점검. 로그를 보고 `frontend/api/quote.ts` 내 해외 어댑터 필드명 수정.
