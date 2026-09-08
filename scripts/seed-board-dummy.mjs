#!/usr/bin/env node
/**
 * 통합 보드 화면 확인용 더미 — `positions` · `watchlist` (2026-08-25)
 *
 * 실보유가 없어도 보드 레이아웃·분기를 볼 수 있게 한다. 각 행이 **다른 화면 분기**를 겨냥한다:
 *   보유 — 트레일링 활성 / `pending=true`(미체결 배너) / `stop_loss=null`(손절 없음 경고)
 *   포착 — 정상 / 시세 12분 전(신선도 경고) / `last_price=null`(아직 조회 전)
 *
 * ★ **드라이런 파티션에만 넣는다.** 실거래(`dry_run=false`)는 건드리지 않는다.
 * ★ **가격을 지어내지 않았다** — 전부 `fills`·`orders` 의 실제 KIS 체결가를 재활용했다.
 * ★ **티커가 실보유와 겹친다.** 그래서 지울 때는 티커가 아니라 `rationale` 접두사와
 *   `source='DUMMY'` 로 지운다 — 정리 SQL 은 `docs/STATUS.md`.
 *
 * 사용: `node --env-file=.env scripts/seed-board-dummy.mjs`
 */
const url = process.env.SUPABASE_URL
const key = process.env.SUPABASE_SERVICE_ROLE_KEY
const h = { apikey: key, Authorization: `Bearer ${key}`, 'content-type': 'application/json', prefer: 'resolution=merge-duplicates' }

const now = new Date()
const iso = (minAgo) => new Date(now.getTime() - minAgo * 60000).toISOString()

const positions = [
  {
    ticker: '005930', dry_run: true, name: '삼성전자', market: 'KOSPI',
    qty: 35, avg_price: 75200, last_price: 78900,
    entry_date: '2026-08-11', holding_days: 10,
    stop_loss: 73000, take_profit_1: 79000, take_profit_2: 82000,
    trailing_stop: { activateAtPct: 3, trailPct: 1.875, active: true, peakPrice: 79500 },
    pending: false, strategy_key: 'rsi2-pullback',
    rationale: '[화면 확인용 더미] 반도체 업황 반등 · 트레일링 활성 상태를 보기 위한 행',
    updated_at: iso(1),
  },
  {
    // pending=true → 상세 창의 "미체결 주문 대기 중" 배너 확인용
    ticker: '000660', dry_run: true, name: 'SK하이닉스', market: 'KOSPI',
    qty: 18, avg_price: 188000, last_price: 201500,
    entry_date: '2026-08-13', holding_days: 8,
    stop_loss: 182000, take_profit_1: 199000, take_profit_2: 215000,
    trailing_stop: null, pending: true, strategy_key: 'turtle-20d-breakout',
    rationale: '[화면 확인용 더미] 미체결 주문 부착 상태(pending) 를 보기 위한 행',
    updated_at: iso(2),
  },
  {
    // stop_loss=null → "손절 감시 없음" 경고 분기 확인용
    ticker: '207940', dry_run: true, name: '삼성바이오로직스', market: 'KOSPI',
    qty: 4, avg_price: 858000, last_price: 902000,
    entry_date: '2026-08-18', holding_days: 5,
    stop_loss: null, take_profit_1: 920000, take_profit_2: null,
    trailing_stop: null, pending: false, strategy_key: 'bollinger-lower-reversion',
    rationale: '[화면 확인용 더미] 손절선 없음 경고를 보기 위한 행',
    updated_at: iso(3),
  },
]

const watchlist = [
  {
    ticker: '373220', dry_run: true, name: 'LG에너지솔루션', market: 'KOSPI',
    added_at: iso(120), source: 'DUMMY', strategy_tag: 'rsi2-pullback',
    rationale: '[화면 확인용 더미] 트리거가·목표선이 모두 있는 정상 행',
    entry_min_price: 405000, entry_max_price: 418000, trigger_price: 410000,
    stop_loss: 398000, take_profit_1: 430000, take_profit_2: 445000,
    risk_reward: 1.5, budget_krw: 4100000,
    captured_price: 412000, last_price: 415000, last_price_at: iso(1),
    gate_status: null, gate_reason: null, gate_checked_at: null,
  },
  {
    // last_price_at 이 12분 전 → 시세 신선도(5분 임계) 경고 확인용
    ticker: '035720', dry_run: true, name: '카카오', market: 'KOSPI',
    added_at: iso(90), source: 'DUMMY', strategy_tag: 'bollinger-lower-reversion',
    rationale: '[화면 확인용 더미] 시세가 12분 전 값이라 신선도 경고가 뜨는 행',
    entry_min_price: 45500, entry_max_price: 48000, trigger_price: 47000,
    stop_loss: 45000, take_profit_1: 49500, take_profit_2: null,
    risk_reward: 1.25, budget_krw: 2350000,
    captured_price: 47000, last_price: 46100, last_price_at: iso(12),
    gate_status: null, gate_reason: null, gate_checked_at: null,
  },
  {
    // last_price=null → "아직 한 번도 조회 전" 분기 확인용
    ticker: '068270', dry_run: true, name: '셀트리온', market: 'KOSPI',
    added_at: iso(60), source: 'DUMMY', strategy_tag: 'turtle-20d-breakout',
    rationale: '[화면 확인용 더미] 장전 계획만 올라오고 아직 시세 조회 전인 행',
    entry_min_price: 164000, entry_max_price: 172000, trigger_price: 168000,
    stop_loss: 161000, take_profit_1: 178000, take_profit_2: null,
    risk_reward: 1.43, budget_krw: 1680000,
    captured_price: null, last_price: null, last_price_at: null,
    gate_status: null, gate_reason: null, gate_checked_at: null,
  },
]

for (const [table, rows] of [['positions', positions], ['watchlist', watchlist]]) {
  const res = await fetch(`${url}/rest/v1/${table}`, { method: 'POST', headers: h, body: JSON.stringify(rows) })
  console.log(table, res.status, res.ok ? `${rows.length}행 삽입` : await res.text())
}
