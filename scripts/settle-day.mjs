#!/usr/bin/env node
/**
 * 장후 정산 + 프론트 스냅샷 (docs/ARCHITECTURE.md §7.3 장후요약, §11)
 *
 * 흐름:
 *   1) state/trades.jsonl 에서 오늘 체결만 집계 (매수/매도, 실현손익 대략치)
 *   2) state/positions.json 현재 보유 요약
 *   3) state/regime.json + state/plan-YYYY-MM-DD.json 병합
 *   4) 스냅샷 저장 — 실거래는 frontend/public/state/snapshot.json (Vercel 대시보드가 읽음),
 *      드라이런은 state/snapshot.dryrun.json (커밋·배포되지 않음)
 *
 * 스냅샷 정책 (§11):
 *   - 계좌번호·예수금 절대액 등 민감정보 제외
 *   - 손익은 절대액 아니라 %로만
 *
 * 사용:
 *   node --env-file=.env scripts/settle-day.mjs [--date YYYY-MM-DD] [--dry-run]
 *
 * --dry-run은 데몬의 같은 플래그와 짝이다. 드라이런으로 돌린 엔진의 결과를 정산하려면
 * 붙인다. 기본은 실거래 집계이며, 두 모드의 레코드는 절대 섞이지 않는다(§4.4).
 */

import { fileURLToPath } from 'node:url'

import { kstParts } from '../engine/calendar.mjs'
import { positionsPath, readJSON, readJSONL, statePath, writeJSON } from '../engine/state.mjs'

function todayKstIso() {
  const p = kstParts()
  return `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`
}

const args = process.argv.slice(2)
const dateArg = (() => {
  const i = args.indexOf('--date')
  if (i < 0) return null
  const v = args[i + 1]
  // `--date --dry-run` 순서면 v가 플래그다. 검증 없이 받으면 targetDate='--dry-run'이 되어
  // 아무것도 매칭되지 않는 빈 스냅샷이 조용히 저장된다. 조용한 오답보다 즉시 실패가 낫다.
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v ?? '')) {
    console.error(`--date 값이 YYYY-MM-DD 형식이 아닙니다: ${v ?? '(없음)'}`)
    process.exit(1)
  }
  return v
})()
const targetDate = dateArg || todayKstIso()
// 데몬(daemon.mjs:44)과 동일한 플래그다. 드라이런 체결이 실거래 집계에 섞이지 않게 하는
// executor.mjs:263의 표식을 여기서 실제로 쓴다 — 그 약속이 정산에서만 지켜지지 않고 있었다.
const DRY_RUN = args.includes('--dry-run')

// 실거래 스냅샷은 커밋·배포되는 산출물이고, 드라이런 스냅샷은 로컬 테스트 산출물이다.
// 한 파일을 공유하면 드라이런 정산 한 번이 배포된 실거래 스냅샷을 되돌릴 수 없게 지운다(S-3).
// state/는 .gitignore 대상이라 드라이런 결과가 커밋·배포로 새지 않는다.
const SNAPSHOT_FILE = DRY_RUN
  ? statePath('snapshot.dryrun.json')
  : fileURLToPath(new URL('../frontend/public/state/snapshot.json', import.meta.url))

// ---------- 데이터 로드 ----------

const trades = readJSONL(statePath('trades.jsonl'))
const positionsData = readJSON(positionsPath(DRY_RUN)) ?? { positions: [] }
const regime = readJSON(statePath('regime.json')) ?? null
const plan = readJSON(statePath(`plan-${targetDate}.json`))

// trades.jsonl의 ts는 UTC ISO(`toISOString()`)다. 문자열을 그대로 자르면 KST 기준으로
// 하루가 쪼개진다 — 09:00 KST가 00:00 UTC라 PRE_AUCTION(08:30~09:00 KST) 체결은
// 통째로 전일로 잡혀 오늘 집계에서 누락된다. daemon.restoreRealizedToday가 같은 이유로
// kstParts를 쓴다(daemon.mjs 주석). 날짜·시각 모두 KST로 변환해서 본다.
const KST_TIME_FMT = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Seoul',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
})

function kstDateOf(ts) {
  const d = new Date(ts)
  return Number.isFinite(d.getTime()) ? kstParts(d).isoDate : null
}

function kstTimeOf(ts) {
  const d = new Date(ts)
  return Number.isFinite(d.getTime()) ? KST_TIME_FMT.format(d) : null
}

// 오늘분만 (KST 기준) + 현재 실행 모드와 일치하는 레코드만.
// 모드 필터를 여기 한 곳에 걸어 estimateRealized·fillList·todayTrades가 모두 상속하게 한다.
// 집계마다 따로 걸면 한 곳을 빠뜨렸을 때 실현손익%는 실거래인데 체결 테이블에는
// 드라이런이 남는 식으로 화면이 서로 모순된다.
// 식은 daemon.restoreRealizedToday(daemon.mjs:694)와 동일하게 맞춘다 — 두 집계가
// 다른 값을 내면 카톡·데몬 로그와 대시보드가 어긋난다.
const todaysDated = trades.filter((t) => t.ts && kstDateOf(t.ts) === targetDate)
const todaysTrades = todaysDated.filter((t) => !!t.dryRun === DRY_RUN)
// 모드가 안 맞아 버린 건수. 0이 아닌데 집계가 비면 "매매가 없던 날"이 아니라 "플래그를
// 안 붙였다"는 뜻이다 — 드라이런으로 돌린 날을 그냥 정산하면 하루가 통째로 사라져
// 보이므로 CLI가 그 사실을 말해준다. 워크플로우 C의 명령에는 플래그가 없어 밟기 쉽다.
const excludedByMode = todaysDated.length - todaysTrades.length

// ---------- 실현손익 집계 ----------
// FILL_CONFIRMED.realizedPnl(executor.applyPendingFill이 기록)을 진실 원천으로 삼는다.
// 데몬의 daemon.restoreRealizedToday와 동일한 원천 — 대시보드와 카톡·데몬 로그가
// 어긋나지 않게 한다. BUY 트레이드 재계산 방식(옛 근사치)은 부분체결·평단 갱신·취소가
// 얽힌 경로에서 데몬 계산값과 어긋난다.
//
// realizedPnl === null(체결가 불명) 건은 % 계산에서 제외하고 unpricedSellCount로 표기한다.
// 낙관치로 메우지 않는다.

function estimateRealized() {
  let realizedTotal = 0
  let realizedBase = 0 // 취득원가 합(SELL 체결 기준). 카톡 장후요약의 계좌자산 분모와는 다르다 — 표기 시 유의.
  let unpricedSellCount = 0
  let sellFillCount = 0
  for (const t of todaysTrades) {
    if (t.event !== 'FILL_CONFIRMED') continue
    if (t.side !== 'sell') continue // BUY는 realizedPnl=0이라 합산해도 무해하지만 base 산정에서 배제
    // 취소도 FILL_CONFIRMED를 남긴다(§4.4). realizedPnl이 null이라 거르지 않으면
    // "체결가 불명"으로 잘못 세어 UI 배지가 실제보다 큰 숫자를 보인다. 체결이 아니다.
    if (!(Number(t.filledQty) > 0)) continue
    sellFillCount += 1
    if (t.realizedPnl === null || t.realizedPnl === undefined) {
      unpricedSellCount += 1
      continue
    }
    if (!Number.isFinite(t.realizedPnl)) continue
    realizedTotal += t.realizedPnl
    // 취득원가 = avgPrice × filledQty. executor.applyPendingFill이 두 값 모두 기록한다.
    const base = Number(t.avgPrice) * Number(t.filledQty)
    if (Number.isFinite(base) && base > 0) realizedBase += base
  }
  return {
    realizedPnlKRW: Math.round(realizedTotal),
    realizedPnlPct: realizedBase > 0 ? Number(((realizedTotal / realizedBase) * 100).toFixed(2)) : 0,
    realizedBaseKRW: Math.round(realizedBase),
    unpricedSellCount,
    sellFillCount,
  }
}

// ---------- 체결 내역 ----------
// FILL_CONFIRMED에는 reason·strategyTag가 없다(주문 이벤트에만 있음). orderId로 조인한다.
// 조인 원천은 todaysTrades가 아니라 trades 전체다 — 어제 낸 주문이 오늘 체결되면
// 오늘 파일에 주문 이벤트가 없어서 오늘분만 훑으면 사유가 통째로 비어버린다.
// 그래도 못 찾으면 null로 두고 UI가 '-'를 표시한다. 조인 실패가 렌더를 막지 않는다.

// KIS 주문번호(ODNO)는 주문일자 단위로 유일하다. trades.jsonl은 영구 append-only라
// 다른 날 주문이 같은 번호를 받으면 last-wins가 엉뚱한 사유를 붙일 수 있다. ticker를 함께
// 저장해 두고 체결 종목과 다르면 조인을 버린다 — 틀린 사유를 붙이느니 비우는 게 낫다.
function orderMetaById() {
  const map = new Map()
  for (const t of trades) {
    if (t.event || !t.orderId) continue
    map.set(t.orderId, {
      ticker: t.ticker,
      reason: t.reason ?? null,
      strategyTag: t.strategyTag ?? null,
    })
  }
  return map
}

function fillList() {
  const meta = orderMetaById()
  return todaysTrades
    .filter((t) => t.event === 'FILL_CONFIRMED')
    // 취소도 종료 사유라 executor가 FILL_CONFIRMED를 남긴다(applyPendingFill: canceled면
    // filled=0이어도 closed). 그대로 실으면 체결 0주가 "매도 / 0주 / 체결가 미확인"으로
    // 렌더돼 손절이 미지의 가격에 나간 것처럼 읽힌다. 데몬이 30초 만기 주문을 상시
    // 취소하므로 드문 경우도 아니다. 체결 내역에는 실제로 체결된 건만 싣는다.
    .filter((t) => Number(t.filledQty) > 0)
    .map((t) => {
      const hit = meta.get(t.orderId)
      const m = hit && hit.ticker === t.ticker ? hit : null
      return {
        time: kstTimeOf(t.ts),
        ticker: t.ticker,
        side: t.side,
        filledQty: t.filledQty ?? null,
        avgFillPrice: t.avgFillPrice ?? null,
        // 매수는 applyPendingFill이 0을 넣지만 실현손익 개념이 없다. 0원 확정 손익으로
        // 오독되지 않게 null로 싣는다. UI(FillLog.PnlCell)도 side를 다시 판별하는데,
        // 이는 중복이 아니라 계층별 책임이다 — 스냅샷은 외부(옛 파일·수기 편집)에서도
        // 오므로 UI가 side만 보고도 안전한 표기를 내야 한다.
        realizedPnl: t.side === 'sell' ? (t.realizedPnl ?? null) : null,
        reason: m?.reason ?? null,
        strategyTag: m?.strategyTag ?? null,
        dryRun: !!t.dryRun,
      }
    })
}

// ---------- 근거 텍스트 정규화 ----------
// rationale은 LLM이 쓴 자연어다. 스냅샷은 공개 URL로 배포되는 파일이라 임의 길이·임의
// 개행이 그대로 실리면 안 된다. 길이 제한을 쓰기 측에 두면 소비처가 늘어도 한 곳에서 잠긴다.
// (XSS는 React 기본 이스케이프가 막는다 — 소비 측에서 dangerouslySetInnerHTML을 쓰지 않는다.)
const RATIONALE_MAX = 300

function normalizeRationale(v) {
  if (typeof v !== 'string') return null
  const s = v
    .replace(/\r\n?/g, '\n') // CRLF·CR → LF
    .replace(/\n{3,}/g, '\n\n') // 3연속 이상 개행은 2개로
    .trim()
  if (!s) return null
  return s.length > RATIONALE_MAX ? `${s.slice(0, RATIONALE_MAX)}…` : s
}

// ---------- 포지션 요약 (민감정보 제외) ----------

function positionSummary() {
  const rows = (positionsData.positions ?? []).map((p) => {
    const last = p.lastPrice ?? p.avgPrice
    const unrealizedPct = p.avgPrice ? Number((((last - p.avgPrice) / p.avgPrice) * 100).toFixed(2)) : null
    return {
      ticker: p.ticker,
      name: p.name,
      qty: p.qty,
      avgPrice: p.avgPrice,
      lastPrice: last,
      unrealizedPct,
      holdingDays: p.holdingDays ?? 0,
      strategyTag: p.strategyTag ?? null,
      stopLoss: p.stopLoss?.price ?? null,
      tp1: p.takeProfit?.[0]?.price ?? null,
      tp2: p.takeProfit?.[1]?.price ?? null,
      trailingActive: !!p.trailingStop?.active,
      eodExit: p.eodExit ?? null,
      // 상세 뷰용(2026-08-04). rationale은 daemon이 진입 시 기록한다 — 그 이전 보유분은
      // null이고 UI가 "근거 기록 없음"을 표기한다(소급 조인하지 않는다).
      rationale: normalizeRationale(p.rationale),
      entryDate: p.entryDate ?? null, // 캔들 위 진입 마커용
      // 트레일링선을 그리려면 기준값이 있어야 한다. trailingActive 불리언만으로는 못 그린다.
      peakPrice: p.trailingStop?.peakPrice ?? null,
      trailPct: p.trailingStop?.trailPct ?? null,
    }
  })
  const totalUnreal = rows.reduce((s, r) => s + (r.unrealizedPct ?? 0) * (r.avgPrice ?? 0) * (r.qty ?? 0), 0)
  const totalBase = rows.reduce((s, r) => s + (r.avgPrice ?? 0) * (r.qty ?? 0), 0)
  return {
    positions: rows,
    totalUnrealizedPct: totalBase > 0 ? Number((totalUnreal / totalBase).toFixed(2)) : 0,
    positionsCount: rows.length,
  }
}

// ---------- 조립 ----------

const realized = estimateRealized()
const pos = positionSummary()

const snapshot = {
  date: targetDate,
  generatedAt: new Date().toISOString(),
  mode: (process.env.TRADING_MODE ?? 'paper').toLowerCase(),
  // mode(paper/live)와 별개 축이다 — paper여도 실제 모의주문이 나가므로 dryRun=false다.
  // 이 스냅샷이 어느 쪽 집계인지 대시보드가 알아야 드라이런 손익을 실적으로 오독하지 않는다.
  dryRun: DRY_RUN,
  regime: regime
    ? { regime: regime.regime, confidence: regime.confidence, evidence: regime.evidence ?? [] }
    : null,
  portfolio: {
    positionsCount: pos.positionsCount,
    totalUnrealizedPct: pos.totalUnrealizedPct,
    // todayRealizedPnlPct의 분모는 취득원가 합(realizedBase)이다.
    // 카톡 장후요약(eodSummary)의 분모는 계좌 전체(baseEquityKRW) 기준이라 두 지표의
    // 절대값 크기가 다를 수 있다. 데몬 로그의 실현손익(원)은 realizedPnlKRW와 정확히 일치.
    todayRealizedPnlPct: realized.realizedPnlPct,
    todayRealizedPnlKRW: realized.realizedPnlKRW,
    todayRealizedBaseKRW: realized.realizedBaseKRW,
    // 체결가 불명(applyPendingFill의 realizedPnl === null) 건수. 대시보드에서 % 신뢰도
    // 힌트로 쓴다 — 이 값이 크면 표기 %가 실체결과 어긋날 수 있다는 뜻.
    unpricedSellCount: realized.unpricedSellCount,
    todayTradeCount: todaysTrades.filter((t) => !t.event).length,
  },
  positions: pos.positions,
  todayTrades: todaysTrades
    .filter((t) => !t.event)
    .map((t) => ({
      time: kstTimeOf(t.ts),
      ticker: t.ticker,
      side: t.side,
      qty: t.qty,
      price: t.price,
      reason: t.reason,
      strategyTag: t.strategyTag ?? null,
      dryRun: !!t.dryRun,
    })),
  // 실제 체결 결과(FILL_CONFIRMED). todayTrades는 주문 이벤트라 체결 수량·단가·실현손익이
  // 없다 — 대시보드가 주문만 보여주던 공백을 메운다.
  todayFills: fillList(),
  // 상세 뷰(2026-08-04): "왜 보고 있나 / 어떤 조건이면 사나 / 사면 어디서 자르나"에
  // 답하는 필드만 싣는다. budgetKRW·entry.splits[]는 넣지 않는다 — 예산 절대액과
  // 그 %는 계좌 규모를 역산하는 단서라 §11이 금지하는 잔고 노출에 해당한다.
  watchlist: (plan?.candidates ?? []).map((c) => ({
    ticker: c.ticker,
    name: c.name,
    strategyTag: c.strategyTag ?? null,
    conviction: c.conviction ?? null,
    rationale: normalizeRationale(c.rationale),
    financialGrade: c.financialGrade ?? null,
    entryMode: c.entry?.mode ?? null,
    triggerPrice: c.entry?.triggerPrice ?? null,
    maxPrice: c.entry?.maxPrice ?? null,
    plannedStopLoss: c.stopLoss?.price ?? null,
    plannedTp1: c.takeProfit?.[0]?.price ?? null,
    plannedTp2: c.takeProfit?.[1]?.price ?? null,
    riskReward: c.riskReward ?? null,
  })),
  disclaimer: '본 정보는 자동매매 시스템의 스냅샷으로 투자 자문이 아닙니다.',
}

// ---------- 저장 (원자적) ----------

writeJSON(SNAPSHOT_FILE, snapshot) // mkdir → tmp → rename (§4.5)

console.log(`✅ 스냅샷 저장: ${SNAPSHOT_FILE}`)
// 조용한 정상은 조용한 오류와 구분되지 않는다. 드라이런 정산 후 대시보드에 옛 값이 그대로인
// 것이 정상임을 실행 시점에 알려, "정산이 안 됐나"로 오독하지 않게 한다.
if (DRY_RUN) console.log('   ↳ 드라이런 산출물이라 대시보드(frontend/public/state/snapshot.json)에는 반영되지 않는다.')
console.log(
  `   집계 대상: ${DRY_RUN ? '드라이런' : '실거래'} (mode=${snapshot.mode})` +
    (excludedByMode
      ? ` — ${DRY_RUN ? '실거래' : '드라이런'} 레코드 ${excludedByMode}건 제외${
          todaysTrades.length === 0 ? ' ⚠️ 오늘 집계가 비었다. --dry-run 플래그를 확인하라.' : ''
        }`
      : ''),
)
console.log(`   국면: ${snapshot.regime?.regime ?? '-'}`)
console.log(`   보유: ${snapshot.portfolio.positionsCount}종목, 미실현 ${snapshot.portfolio.totalUnrealizedPct}%`)
console.log(
  `   오늘 실현: ${snapshot.portfolio.todayRealizedPnlPct}% ` +
    `(${snapshot.portfolio.todayRealizedPnlKRW.toLocaleString('ko-KR')}원, ` +
    // todayTradeCount는 주문 건수다. 체결 건수는 todayFills가 센다 — 두 값은 다르다
    // (어제 주문이 오늘 체결되면 주문 0건에 체결 N건). 6fccfc4가 UI에서 고친 라벨.
    `주문 ${snapshot.portfolio.todayTradeCount}건 · 체결 ${snapshot.todayFills.length}건` +
    (snapshot.portfolio.unpricedSellCount ? `, 체결가불명 ${snapshot.portfolio.unpricedSellCount}건 제외` : '') +
    `)`,
)
