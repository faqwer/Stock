/**
 * 종목군 필터 1벌 — 이름(상품·우선주·스팩) · 최저 원가격. 1단계 거래량 풀(`screen-candidates`)·백테스트
 * (`scripts/analysis/l-backtest-run` · 옛 월간 보유 시총 선발 재현 `scripts/analysis/coreSim.mjs`)가 같은 규칙을 import 한다 — ⛔ 사본 금지.
 * 엔진 모듈에 두는 이유: 스크립트끼리 import 하면 순환이 생긴다(옛 월간 보유 스크립트 시절의 실측 · EU ② 에서 그 스크립트는 삭제).
 * I/O 0.
 */

export const MIN_PRICE = 3000 // 저가주 제외

const EXCLUDE_NAME_PATTERNS = [
  /KODEX/i, /TIGER/i, /ARIRANG/i, /KINDEX/i, /SOL /i, /HANARO/i, /KOSEF/i, /KBSTAR/i,
  /인버스/, /레버리지/, /선물/, /채권/, /스팩/, /우$/, /2우B$/, /3우B$/,
]

export const isProductLike = (name) => EXCLUDE_NAME_PATTERNS.some((r) => r.test(name ?? ''))
