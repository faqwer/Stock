#!/usr/bin/env node
/**
 * 장후 정산 + 프론트 스냅샷 (docs/ARCHITECTURE.md §7.3 장후요약, §11)
 *
 * 흐름:
 *   1) state/trades.jsonl 에서 오늘 체결만 집계 (매수/매도, 실현손익 대략치)
 *   2) state/positions.json 현재 보유 요약
 *   3) state/regime.json + state/plan-YYYY-MM-DD.json 병합
 *   4) 스냅샷 저장 — 실거래는 state/snapshot.json, 드라이런은 state/snapshot.dryrun.json.
 *      **둘 다 데이터 루트 안이다**(단계 2.5 S1). 예전에는 실거래 쪽만 코드 루트의
 *      frontend/public/state/에 썼는데, 웹이 그 파일을 git으로 읽던 시절의 잔재였다.
 *      지금 읽는 것은 로컬 GUI 하나뿐이고(웹은 Supabase를 읽는다), 설치본에는 frontend/가
 *      아예 없어 그 경로로는 정산이 죽는다.
 *
 * 스냅샷 정책 (§11):
 *   - 계좌번호·예수금 절대액 등 민감정보 제외
 *   - 손익은 절대액 아니라 %로만
 *
 * 사용:
 *   node --env-file=.env scripts/settle-day.mjs [--date YYYY-MM-DD] [--dry-run] [--no-candles]
 *
 * --dry-run은 데몬의 같은 플래그와 짝이다. 드라이런으로 돌린 엔진의 결과를 정산하려면
 * 붙인다. 기본은 실거래 집계이며, 두 모드의 레코드는 절대 섞이지 않는다(§4.4).
 */

import { kstParts } from '../engine/calendar.mjs'
import { positionsPath, readJSON, readJSONL, statePath, writeJSON } from '../engine/state.mjs'
import { CLOSE_REASON_KO, closeOf, normalizeRationale, summarizePositions } from '../engine/summary.mjs'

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

// 두 모드가 한 파일을 공유하면 드라이런 정산 한 번이 실거래 스냅샷을 지운다(S-3).
// 파일은 갈리되 **둘 다 데이터 루트 안**이다 — statePath가 STOCK_ROOT를 따르므로 설치본에서
// 코드 루트(NSIS가 지우는 곳)로 새지 않는다.
const SNAPSHOT_FILE = statePath(DRY_RUN ? 'snapshot.dryrun.json' : 'snapshot.json')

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
// 다른 값을 내면 알림·데몬 로그와 대시보드가 어긋난다.
const todaysDated = trades.filter((t) => t.ts && kstDateOf(t.ts) === targetDate)
const todaysTrades = todaysDated.filter((t) => !!t.dryRun === DRY_RUN)
// 모드가 안 맞아 버린 건수. 0이 아닌데 집계가 비면 "매매가 없던 날"이 아니라 "플래그를
// 안 붙였다"는 뜻이다 — 드라이런으로 돌린 날을 그냥 정산하면 하루가 통째로 사라져
// 보이므로 CLI가 그 사실을 말해준다. 워크플로우 C의 명령에는 플래그가 없어 밟기 쉽다.
const excludedByMode = todaysDated.length - todaysTrades.length

// ---------- 실현손익 집계 ----------
// FILL_CONFIRMED.realizedPnl(executor.applyPendingFill이 기록)을 진실 원천으로 삼는다.
// 데몬의 daemon.restoreRealizedToday와 동일한 원천 — 대시보드와 알림·데몬 로그가
// 어긋나지 않게 한다. BUY 트레이드 재계산 방식(옛 근사치)은 부분체결·평단 갱신·취소가
// 얽힌 경로에서 데몬 계산값과 어긋난다.
//
// realizedPnl === null(체결가 불명) 건은 % 계산에서 제외하고 unpricedSellCount로 표기한다.
// 낙관치로 메우지 않는다.

function estimateRealized() {
  let realizedTotal = 0
  let realizedBase = 0 // 취득원가 합(SELL 체결 기준). 알림 장후요약의 계좌자산 분모와는 다르다 — 표기 시 유의.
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

// ---------- 포지션 요약 (민감정보 제외) ----------
// 매핑 본문은 engine/summary.mjs가 소유한다 — 장중 제어 서버(GUI)가 같은 함수를 쓴다.
// 각자 매핑을 들고 있으면 필드가 하나 추가될 때 장중 화면과 장후 스냅샷이 조용히 갈라진다.

// ---------- 조립 ----------

const realized = estimateRealized()
const pos = summarizePositions(positionsData.positions ?? [])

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
    // 알림 장후요약(eodSummary)의 분모는 계좌 전체(baseEquityKRW) 기준이라 두 지표의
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
if (DRY_RUN) console.log('   ↳ 드라이런 산출물이라 GUI 스냅샷 뷰(state/snapshot.json)에는 반영되지 않는다.')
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

// ---------- Market Pulse 수집 (후보 X) ----------
//
// **캔들 수집 앞에** 온다(스펙 §3.1 · §7.1). KIS 3회짜리 짧은 수집이고, `--no-candles` 로
// 캔들을 건너뛰는 상황에서도 이 지표는 함께 갱신한다 — 스펙 §3.4 가 별도 `--no-market-pulse`
// 플래그를 두지 않기로 정한 결정이다(3회면 스킵 이득이 없다).
//
// 실패해도 정산은 계속된다 — 캔들과 같은 규약이다. 표시용 참고 지표라 데몬 감시·손절과
// 무관하다.
try {
  console.log('\n📊 Market Pulse 수집 — KOSPI · KOSDAQ · QQQ 20일 종가 (KIS 3회 · 수 초)')
  const { fetchMarketPulse } = await import('./fetch-market-pulse.mjs')
  const m = await fetchMarketPulse({ dryRun: DRY_RUN, log: (s) => console.log(s) })
  if (m.skipped) console.log(`   미러 push 생략: ${m.skipped}`)
  else if (m.error) console.log(`   ⚠️ 미러 push 실패(${m.pushed}행까지 저장됨): ${m.error}`)
} catch (e) {
  // 정산 결과는 이미 저장돼 있다. Market Pulse 실패는 카드가 하루 밀리는 것으로 끝난다.
  console.log(`   ⚠️ Market Pulse 실패 (정산 결과에는 영향 없음): ${e instanceof Error ? e.message : String(e)}`)
}

// ---------- 캔들 수집 (후보 T-1d 세션 1) ----------
//
// **스냅샷 저장이 끝난 뒤에 온다.** 여기는 유일하게 네트워크를 타는 구간이라 KIS 가
// 죽어 있거나 앱키가 비어 있으면 실패할 수 있는데, 정산 결과가 그 뒤에 저장되면
// 표시용 데이터 수집 하나가 하루치 집계를 통째로 날린다.
//
// 상세 창의 차트가 읽을 일/주/월봉을 보유 + 포착 종목에 대해 하루 1회 모은다
// (docs/WORK-2026-08-19-detail-chart.md §1.2 — 장중 호출과 경합하지 않는다).
// 종목 15개 기준 KIS 75회 · 약 2분이다. 급할 때는 `--no-candles` 로 건너뛴다.
//
// import 를 동적으로 하는 이유: `--no-candles` 로 돌 때 KIS 모듈(limiter 포함)을
// 아예 안 읽는다. 정산은 원래 오프라인으로 도는 스크립트다.
if (args.includes('--no-candles')) {
  console.log('\n📈 캔들 수집 생략 (--no-candles)')
} else {
  console.log('\n📈 캔들 수집 — 보유 + 포착 종목의 일/주/월봉 (KIS · 수 분 소요)')
  try {
    const { fetchCandles } = await import('./fetch-candles.mjs')
    const c = await fetchCandles({ dryRun: DRY_RUN, date: targetDate })
    console.log(
      `   대상 ${c.targets}종목 · 성공 ${c.ok} · 실패 ${c.failed.length}` +
        (c.failed.length ? ` (${c.failed.join(', ')})` : '') +
        ` · 봉 ${c.bars}개`,
    )
    if (c.skipped) console.log(`   미러 push 생략: ${c.skipped}`)
    else if (c.error) console.log(`   ⚠️ 미러 push 실패(${c.pushed}행까지 저장됨): ${c.error}`)
    else console.log(`   미러 push: ${c.pushed}행`)
  } catch (e) {
    // 정산은 이미 저장됐다. 캔들 수집 실패는 차트가 하루 밀리는 것으로 끝난다 —
    // 다음 거래일 정산이 같은 구간을 다시 받는다(upsert 라 멱등).
    console.log(`   ⚠️ 캔들 수집 실패 (정산 결과에는 영향 없음): ${e instanceof Error ? e.message : String(e)}`)
  }

  // ---------- 거래량 풀 스냅샷 (후보 DM · 다음 거래일 1단계의 거래량 풀) ----------
  //
  // 장 마감 뒤 KIS 거래량 순위(당일 누적 거래량 순) = 다음 날 아침의 "전 거래일 거래량 상위" 다.
  // 장 전 응답은 거래량 0 이라 순서가 무의미해서(DM-0 실측) 1단계는 이 파일만 읽는다.
  // KIS 2회 · 유니버스 캔들 **앞**(2회짜리를 ~2분 수집 뒤로 미루지 않는다) · 위 캔들과 같은 규약:
  // 데몬이 살아 있으면 생략(limiter 는 프로세스 단위) · 실패는 삼킨다(다음 날 1단계는 KOSPI100 캐시 풀만).
  // 드라이런 축 없음 — 시장 사실이다(팩터 스냅샷과 같은 결).
  try {
    const { runningDaemonPid } = await import('../engine/daemonPid.mjs')
    const pid = runningDaemonPid()
    if (pid) {
      console.log(`\n📊 거래량 풀 스냅샷 생략: 데몬 실행 중 (pid ${pid})`)
    } else {
      const { writeVolumePoolSnapshot } = await import('./screen-candidates.mjs')
      const v = await writeVolumePoolSnapshot()
      if (v.written) console.log(`\n📊 거래량 풀 스냅샷 — ${v.sessionDate} · KOSPI ${v.counts.KOSPI} · KOSDAQ ${v.counts.KOSDAQ}`)
      else console.log(`\n📊 거래량 풀 스냅샷 생략: ${v.reason}${v.sessionDate ? ` (대상 ${v.sessionDate})` : ''}`)
    }
  } catch (e) {
    console.log(`\n   ⚠️ 거래량 풀 스냅샷 실패 (정산 결과에는 영향 없음): ${e instanceof Error ? e.message : String(e)}`)
  }

  // ---------- 유니버스 캔들 (스펙 ③ §6.1.1 · B1) ----------
  //
  // 팩터 모멘텀의 **원천 조달**이다. 위 본체는 보유 ∪ 포착만 받으므로, 이게 없으면
  // 월간 코어가 3종목 유니버스에서 상위 10 을 뽑는다(리뷰 차단 B1 — percentile 이
  // 0/0.5/1 이 되어 그 3건이 전부 실매수됐다).
  //
  // 평소 D 1회 · 99종목 = KIS 99회 · 실측 1.9분 (2026-08-31 사용자 승인 · 백로그 Y-1).
  // 후보 W §3 자기치유(`W-2` · 2026-10-13 승인): 251봉 미만·공백 종목만 3회 → 251봉 유지
  // (1단계 캐시 풀 원천) · 최초 1회 약 +4분 · 이후 +0.
  // 위 본체와 같은 데몬 스킵 규약을 상속하고, 실패는 그 종목만 건너뛴다.
  try {
    console.log('\n📉 유니버스 캔들 — KOSPI100 일봉 251개 유지 (팩터 모멘텀·캐시 풀 원천 · KIS 약 2분 · 첫 자기치유 ~6분)')
    const { fetchUniverseCandles } = await import('./fetch-candles.mjs')
    const u = await fetchUniverseCandles({ dryRun: DRY_RUN, date: targetDate })
    if (u.skipped) console.log(`   생략: ${u.skipped}`)
    else console.log(`   대상 ${u.targets}종목 · 성공 ${u.ok} · 실패 ${u.failed.length}`)
  } catch (e) {
    // 캔들과 같은 규약 — 실패하면 다음 거래일 정산이 다시 받는다. 채점 커버리지가
    // 임계 아래로 떨어지면 §6.6 가드가 코어 편성을 fail-closed 로 막는다.
    console.log(`   ⚠️ 유니버스 캔들 실패 (정산 결과에는 영향 없음): ${e instanceof Error ? e.message : String(e)}`)
  }

  // ---------- 신호 채점 (후보 T-3 세션 2) ----------
  //
  // 20거래일이 지난 포착 신호를 닫는다 — "사지 않은 후보가 그 뒤 어떻게 됐나".
  // **신호 1건당 KIS 1회**이고 대상은 그날 추적이 끝나는 건수(하루 신규 포착 수와 같은
  // 규모, 5~8건)뿐이다(2026-08-24 승인 A안).
  //
  // 캔들 수집과 같은 자리에 두는 이유: 둘 다 표시용 KIS 수집이고, 데몬이 내려간 뒤에만
  // 도는 구간이다. `--no-candles` 로 급히 건너뛸 때 채점만 남겨 KIS 를 태울 이유도 없다.
  try {
    const { trackSignals } = await import('./track-signals.mjs')
    const t = await trackSignals({ dryRun: DRY_RUN, date: targetDate })
    if (t.skipped) console.log(`   신호 채점 생략: ${t.skipped}`)
    else if (t.error) console.log(`   ⚠️ 신호 채점 실패: ${t.error}`)
    else if (t.due > 0)
      console.log(
        `   신호 채점 — 대상 ${t.due}건 · 완료 ${t.done} · 불가 ${t.failed} · KIS ${t.calls}회`,
      )
  } catch (e) {
    // 캔들과 같은 규약 — 표시용 수집 실패가 정산·rollover 를 막지 않는다.
    console.log(`   ⚠️ 신호 채점 실패 (정산 결과에는 영향 없음): ${e instanceof Error ? e.message : String(e)}`)
  }
}

// ---------- 종가 대조 경고 (후보 BR-2 R4) ----------
//
// **캔들·유니버스·채점 블록 뒤**에 온다 — 오늘 D봉이 방금 수집됐어야 대조가 된다. `--no-candles` 분기
// 밖이라 그날도 돈다(이전에 받은 캔들 파일로 판정 — 오늘 D봉이 없으면 "미검증" 경고). 스냅샷은 고치지 않는다
// (Q2 · 표시 축 · 경고만). 캔들 파일은 읽기만 한다. 실패는 삼키고 1줄 — 정산은 이미 저장됐다(캔들 블록과 같은
// 규약 · exit code 무변경). `candleFilePath` 는 동적 import 다 — 이 블록의 try 안에 두어 모듈 로드 실패도 경고 1줄로
// 끝나게 한다(정적 import 면 정산 전체가 시작도 못 한다). --no-candles 날에도 이 import 는 일어난다(KIS 호출 0).
try {
  const { candleFilePath } = await import('./fetch-candles.mjs')
  const today = todayKstIso().replaceAll('-', '')
  for (const p of positionsData.positions ?? []) {
    let candle = null
    try {
      candle = readJSON(candleFilePath(p.ticker))
    } catch {
      candle = null // 손상 = 부재 — 미검증 경고로 드러난다
    }
    const c = closeOf(p, candle?.periods?.D ?? null, today, candle?.updatedAt)
    if (c.mismatch) console.log(`⚠️ 스냅샷 미실현은 종가 기준이 아니다 — ${p.ticker} 관측 ${c.observed} · 종가 ${c.price}`)
    else if (c.source === 'OBSERVED') console.log(`⚠️ 스냅샷 미실현 종가 미검증 — ${p.ticker}(${CLOSE_REASON_KO[c.reason]})`)
  }
} catch (e) {
  console.log(`   ⚠️ 종가 대조 실패 (정산 결과에는 영향 없음): ${e instanceof Error ? e.message : String(e)}`)
}
