#!/usr/bin/env node
/**
 * 예약주문 실호출 프로브 — 후보 S §⑧-1 전용
 *
 *   node --env-file=.env scripts/backstop-probe.mjs 005930
 *   node --env-file=.env scripts/backstop-probe.mjs 005930 --keep   # 취소하지 않고 남긴다(§⑧-2)
 *
 * **이 스크립트가 답하는 질문은 하나다: 모의계좌에서 예약주문 TR 이 도는가?**
 * `CTSC0008U`·`CTSC0009U` 는 다른 주문 TR 과 달리 `VTTC*`/`TTTC*` 쌍이 없어, 모의 지원 여부가
 * 문서로 확인되지 않는다. 되면 후보 S 를 만들고, 안 되면 U-1 로 돌아간다.
 *
 * ★ **체결 위험을 구조로 없앤다.** 지정가를 현재가의 50% 로 자동 계산하고, 사용자가 값을
 *   넘기더라도 현재가의 80% 를 넘으면 거부한다. 그 가격에 매도가 체결되려면 주가가 하루에
 *   20% 넘게 빠져야 하는데, 그런 날이라면 애초에 팔리는 게 맞다.
 *
 * ★ **예약주문 접수 시간은 15:40 ~ 익일 07:30.** 장중에 돌리면 KIS 가 거부한다 —
 *   그 거부도 "TR 자체는 존재한다"는 정보이므로 그대로 보여준다.
 *
 * 계좌 상태를 바꾸는 도구다. `--keep` 없이 쓰면 등록 직후 취소해 원복한다.
 */

import { kstParts, isTradingDay } from '../engine/calendar.mjs'
import { getPrice } from '../engine/kis/quote.mjs'
import { placeSellReservation, cancelReservation } from '../engine/kis/orderResv.mjs'

const args = process.argv.slice(2)
const ticker = args.find((a) => /^\d{6}$/.test(a))
const keep = args.includes('--keep')
const priceArg = Number((args.find((a) => a.startsWith('--price=')) ?? '').split('=')[1])
const qtyArg = Number((args.find((a) => a.startsWith('--qty=')) ?? '').split('=')[1])

const say = (s = '') => process.stdout.write(`${s}\n`)

if (!ticker) {
  say('\n사용법: node --env-file=.env scripts/backstop-probe.mjs <6자리종목코드> [--price=N] [--qty=N] [--keep]\n')
  say('  보유 중인 종목으로 하는 것이 좋습니다(등록 조건이 실제와 같아집니다).')
  say('  --keep 을 주면 취소하지 않습니다 — 다음 영업일 09:00 접수 여부를 보려면(§⑧-2) 그때 씁니다.\n')
  process.exit(1)
}

const mode = (process.env.TRADING_MODE ?? 'paper').trim().toLowerCase()
say(`\n== 예약주문 프로브 (TRADING_MODE=${mode}) ==\n`)
if (mode === 'live') {
  say('⚠️  live 모드입니다 — 실계좌에 예약이 걸립니다. 중단하려면 지금 Ctrl+C.')
}

/** `RSVN_ORD_END_DT` = 다음 영업일 (불변식 7). */
function nextTradingDayYmd(from = new Date()) {
  for (let i = 1; i <= 10; i++) {
    const d = new Date(from.getTime() + i * 86_400_000)
    if (isTradingDay(d)) {
      const p = kstParts(d)
      return `${p.y}${String(p.m).padStart(2, '0')}${String(p.d).padStart(2, '0')}`
    }
  }
  throw new Error('다음 영업일을 찾지 못했습니다 (휴일 테이블 확인)')
}

const now = kstParts()
const inWindow = now.hh > 15 || (now.hh === 15 && now.mm >= 40) || now.hh < 7 || (now.hh === 7 && now.mm <= 30)
say(`현재 KST ${String(now.hh).padStart(2, '0')}:${String(now.mm).padStart(2, '0')} — 예약 접수 가능 시간(15:40~07:30) ${inWindow ? '안' : '밖'}`)
if (!inWindow) {
  say('  ※ 지금 거부되면 그것은 시간 제약이지 미지원 근거가 아닙니다. 15:40 이후에 다시 돌리세요.')
}

// ── 가격 결정: 체결 불가능한 낮은 지정가
let quote
try {
  quote = await getPrice(ticker)
} catch (e) {
  say(`\n✗ 현재가 조회 실패 — 종목코드를 확인하세요: ${e.message}\n`)
  process.exit(1)
}
if (!Number.isFinite(quote.price) || quote.price <= 0) {
  say('\n✗ 현재가를 얻지 못했습니다. 값을 추측해 주문을 내지 않습니다(운영규칙 1).\n')
  process.exit(1)
}

const price = Number.isFinite(priceArg) && priceArg > 0 ? Math.floor(priceArg) : Math.floor(quote.price * 0.5)
const ceiling = Math.floor(quote.price * 0.8)
if (price > ceiling) {
  say(`\n✗ 지정가 ${price.toLocaleString()}원이 현재가의 80%(${ceiling.toLocaleString()}원)를 넘습니다 — 체결 위험이 있어 거부합니다.`)
  say('  프로브의 목적은 "TR 이 도는가"이지 실제 매도가 아닙니다.\n')
  process.exit(1)
}
const qty = Number.isInteger(qtyArg) && qtyArg > 0 ? Math.min(qtyArg, 2) : 1
const endDate = nextTradingDayYmd()

say(`\n종목 ${ticker} · 현재가 ${quote.price.toLocaleString()}원`)
say(`예약: 매도 ${qty}주 · 지정가 ${price.toLocaleString()}원 (현재가의 ${Math.round((price / quote.price) * 100)}%) · 종료일 ${endDate}`)

// ── 등록
let placed
try {
  placed = await placeSellReservation({ ticker, qty, price, endDate })
  say(`\n✓ 등록 성공 — RSVN_ORD_SEQ=${placed.rsvnOrdSeq}`)
  say('  → 모의계좌에서 예약주문이 **지원됩니다**. 후보 S 착수 가능(U-1 해소).')
} catch (e) {
  say(`\n✗ 등록 실패: ${e.message}`)
  if (e.kisCode) say(`  msg_cd=${e.kisCode}`)
  say('')
  say('  판정 도움말:')
  say('   · "모의투자 미지원"·"모의투자 대상 아님" 계열 → U-1 로 돌아갑니다(ⓐ live 와 함께 / ⓑ 후보 S 폐기).')
  say('   · 시간 관련 거부 → 15:40 이후에 다시 돌리세요. 미지원 근거가 아닙니다.')
  say('   · 보유 수량 관련 거부 → 보유 중인 종목으로 다시 시도하세요. TR 자체는 도는 것입니다.\n')
  process.exit(1)
}

// ── 취소 (원복)
if (keep) {
  say('\n--keep — 취소하지 않습니다. 다음 영업일 09:00 접수 여부를 확인한 뒤 반드시 취소하세요:')
  say(`  node --env-file=.env scripts/backstop-probe.mjs ${ticker} --cancel=${placed.rsvnOrdSeq}`)
  say('  (취소 전용 경로는 후보 S S2 에서 place-backstop 에 들어갑니다.)\n')
  process.exit(0)
}

try {
  const canceled = await cancelReservation({ rsvnOrdSeq: placed.rsvnOrdSeq })
  say(`✓ 취소 성공 — ${canceled.canceledAt}`)
  say('\n✅ 등록·취소 왕복 확인. 계좌 상태는 원복됐습니다.\n')
} catch (e) {
  say(`\n✗ 취소 실패: ${e.message}`)
  if (e.kisCode) say(`  msg_cd=${e.kisCode}`)
  say(`\n★★ 예약이 계좌에 남아 있습니다 (RSVN_ORD_SEQ=${placed.rsvnOrdSeq}).`)
  say('   지정가가 현재가의 50% 수준이라 체결 가능성은 낮지만, HTS·MTS 에서 직접 취소하세요.')
  say('   취소 API 가 안 되는 것이면 후보 S 는 성립하지 않습니다(생명주기의 전제).\n')
  process.exit(1)
}
