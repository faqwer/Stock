import type { ReportListItem } from '../types/report'

/**
 * 리포트 목록 — 최신 분석/갱신 순 정렬(인덱스 0 = 최상단)
 * 동일 종목 재분석 시 generatedAt만 갱신하고 중복 항목 추가 금지
 */
export const reportList: ReportListItem[] = [
  {
    ticker: '454910',
    name: '두산로보틱스',
    market: 'KOSPI',
    verdict: '분할 매수',
    generatedAt: '2026-06-04T06:52:30.000Z',
    filePath: '454910-2026-06-04',
  },
  {
    ticker: '005935',
    name: '삼성전자우',
    market: 'KOSPI',
    verdict: '적극 매수',
    generatedAt: '2026-06-02T06:27:03.000Z',
    filePath: '005935-2026-06-02',
  },
  {
    ticker: '005930',
    name: '삼성전자',
    market: 'KOSPI',
    verdict: '적극 매수',
    generatedAt: '2026-06-02T06:27:02.000Z',
    filePath: '005930-2026-06-02',
  },
  {
    ticker: '066570',
    name: 'LG전자',
    market: 'KOSPI',
    verdict: '분할 매수',
    generatedAt: '2026-06-02T06:17:33.000Z',
    filePath: '066570-2026-06-02',
  },
  {
    ticker: '064400',
    name: 'LG씨엔에스',
    market: 'KOSPI',
    verdict: '분할 매수',
    generatedAt: '2026-06-02T00:29:21.000Z',
    filePath: '064400-2026-06-02',
  },
  {
    ticker: '373220',
    name: 'LG에너지솔루션',
    market: 'KOSPI',
    verdict: '분할 매수',
    generatedAt: '2026-06-02T00:18:12.000Z',
    filePath: '373220-2026-06-02',
  },
  {
    ticker: '006400',
    name: '삼성SDI',
    market: 'KOSPI',
    verdict: '분할 매수',
    generatedAt: '2026-06-02T00:16:36.000Z',
    filePath: '006400-2026-06-02',
  },
  {
    ticker: '005490',
    name: '포스코홀딩스',
    market: 'KOSPI',
    verdict: '분할 매수',
    generatedAt: '2026-06-02T00:03:45.000Z',
    filePath: '005490-2026-06-02',
  },
]
