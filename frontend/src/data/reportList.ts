import type { ReportListItem } from '../types/report'

/**
 * 리포트 목록 — 최신 분석/갱신 순 정렬(인덱스 0 = 최상단)
 * 동일 종목 재분석 시 generatedAt만 갱신하고 중복 항목 추가 금지
 */
export const reportList: ReportListItem[] = [
  {
    ticker: '005490',
    name: '포스코홀딩스',
    market: 'KOSPI',
    verdict: '분할 매수',
    generatedAt: '2026-06-01T00:00:00+09:00',
    filePath: '005490-2026-06-01',
  },
  {
    ticker: '006400',
    name: '삼성SDI',
    market: 'KOSPI',
    verdict: '분할 매수',
    generatedAt: '2026-06-01T00:00:00+09:00',
    filePath: '006400-2026-06-01',
  },
  {
    ticker: '373220',
    name: 'LG에너지솔루션',
    market: 'KOSPI',
    verdict: '분할 매수',
    generatedAt: '2026-06-01T00:00:00+09:00',
    filePath: '373220-2026-06-01',
  },
]
