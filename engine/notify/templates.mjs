/**
 * 텔레그램 알림 메시지 템플릿 (docs/ARCHITECTURE.md §7.3)
 *
 * 사용자 요구: 어떤 전략으로 왜 거래했는지 명시.
 * **템플릿 자체 상한 1000자** — 초과 시 자동 트림. 채널 상한(텔레그램 4096자)은
 * `notify/telegram.mjs` 가 따로 소유한다 — 여기서 먼저 자르므로 그쪽에 닿는 일은 드물다.
 */

const MAX = 1000

const REASON_KO = {
  STOP_LOSS: '🔴 손절선 청산',
  TRAILING_STOP: '🔴 트레일링 스톱',
  TAKE_PROFIT_1: '🟢 1차 익절',
  TAKE_PROFIT_2: '🟢 2차 익절',
  DAILY_LOSS_LIQUIDATE: '🔴 일일 손실 한도 청산',
  EOD_LIQUIDATE: '🔴 장마감 청산',
  REGIME_EXIT: '🟠 국면 전환 청산',
  PLAN_ENTRY_1: '계획 진입 1차',
  PLAN_ENTRY_2: '계획 진입 2차',
  CORE_REBALANCE: '🔁 월간 보유 재조정',
  // 후보 EI — 하락장 신고가 뒤 재눌림 전략 전용 15:00 판정 매도(하위 사유는 daemon.mjs::afternoonExitLabel).
  AFTERNOON_EXIT: '🔵 15시 판정 청산',
  // 후보 HB — 종가 매수 전략 전용. 정규장으로 밀린 매도는 `daemon.mjs::eodExitLabel` 이 '시가 놓침' 으로 말한다.
  OVERNIGHT_ENTRY: '종가 매수',
  OVERNIGHT_OPEN: '🔵 다음 날 시가 매도',
}

// 국면 원코드 → 사람 말. 소유자는 여기 하나다(후보 BK — premarket.mjs 가 import · ⛔ 사본 금지).
export const REGIME_KO = {
  UPTREND: '상승장',
  SIDEWAYS: '횡보장',
  CORRECTION: '조정장',
  DOWNTREND: '하락장',
}

// 원·주 표기 — **원 단위 반올림**(표시 전용). KIS 평균 체결가(`avg_prvs`)는 소수가 올 수 있다(2026-11-02 HMM
// 23,748.75원 = 474,975원 ÷ 20주 · 모의). 판정·저장 값은 그대로이고 이 함수만 반올림한다.
function n(v) {
  if (v == null) return '-'
  const r = Math.round(Number(v))
  return (Object.is(r, -0) ? 0 : r).toLocaleString('ko-KR') // -0.3 → "0"(⛔ `|| 0` 금지 — NaN 을 0 으로 세탁한다)
}
// 체결가 라벨 — 평균가가 정수가 아니면 `평균 ` 을 붙인다(반올림한 단가 × 수량 ≠ 금액이 될 수 있어서).
function fillPriceText(price) {
  const p = Number(price)
  // 정수 판정은 오차 허용 — 엔진 나눗셈의 부동소수 꼬리(81400.00000000001)에 `평균` 이 붙지 않게.
  return `${Math.abs(p - Math.round(p)) < 1e-6 ? '' : '평균 '}${n(price)}원`
}
// 전략 줄 — 표시 이름이 있으면 `전략 <이름>` + `신호 <진입 근거 요약>`, 없으면 종전대로 `전략 <요약>`(후보 DJ).
function strategyLines(strategyName, strategyTag) {
  if (strategyName) return [`전략  ${strategyName}`, strategyTag ? `신호  ${strategyTag}` : null]
  return [strategyTag ? `전략  ${strategyTag}` : null]
}
function pct(v, digits = 1) {
  return v == null ? '-' : `${Number(v).toFixed(digits)}%`
}
function pctSigned(v, digits = 1) {
  if (v == null) return '-'
  const s = Number(v) >= 0 ? '+' : ''
  return `${s}${Number(v).toFixed(digits)}%`
}
function trim(msg) {
  return msg.length <= MAX ? msg : msg.slice(0, MAX - 3) + '...'
}
function hhmmss(ts = new Date()) {
  const d = ts instanceof Date ? ts : new Date(ts)
  return d.toTimeString().slice(0, 8)
}
// 모드 어휘는 셋뿐이다(후보 BK §4.4 · 2026-10-13 사용자 판정) — 드라이런은 모드와 무관하게 주문이 안
// 나가므로 먼저 가른다. `테스트` 는 텔레그램 표기 전용이다(코드·GUI·문서의 "드라이런" 은 그대로).
function modeTag(mode, dryRun) {
  if (dryRun === true) return '테스트'
  return mode === 'live' ? '⚠️ 실투자' : '모의투자'
}

/**
 * 매수 **주문** 알림 — 주문 전송 시점에 나간다(체결 전 · 후보 CX).
 * 체결 여부는 `buyFillMessage` 가 체결 확정 시점에 따로 알린다. 지정가가 90초 미체결로 취소되면 이 알림의
 * 주문은 0주로 끝난다 — 그래서 제목이 "체결" 이면 안 된다(2026-10-26 유한양행 실측 · 중복 매수 오독).
 * @param p {
 *   ticker, name, price, qty, strategyTag, strategyName(전략 표시 이름 · 모르면 생략), regime, regimeConfidence,
 *   rationale, portfolioPct, stopLoss:{price,pct}, tp1:{price,pct,sellPct},
 *   tp2:{price,pct}, riskReward, mode, ts
 * }
 */
export function buyMessage(p) {
  const amount = p.price != null && p.qty != null ? p.price * p.qty : null
  const regimeName = REGIME_KO[p.regime] ?? p.regime ?? '-'
  const conf = p.regimeConfidence != null ? ` (신뢰도 ${Math.round(p.regimeConfidence * 100)}%)` : ''

  // 후보 BK §4.6 — 라벨·필드는 그대로 두고 순서만 바꾼다: 첫 줄 다음에 핵심 숫자(체결 금액·손절선) 1줄.
  const lines = [
    `🔵 매수 주문 — ${p.name ?? ''}(${p.ticker})`,
    `${n(amount)}원 (${n(p.price)}원 × ${n(p.qty)}주)` + (p.stopLoss ? ` · 손절 ${n(p.stopLoss.price)}원` : ''),
    `체결되면 따로 알립니다.`,
    ``,
    ...(p.strategyName ? strategyLines(p.strategyName, p.strategyTag) : [`전략  ${p.strategyTag ?? '-'}`]),
    `국면  ${regimeName}${conf}`,
    p.rationale ? `근거  ${p.rationale}` : null,
    p.portfolioPct != null ? `비중  포트폴리오 ${pct(p.portfolioPct)}` : null,
    p.stopLoss ? `🛑 손절  ${n(p.stopLoss.price)}원 (${pctSigned(p.stopLoss.pct)})` : null,
    p.tp1 ? `🎯 익절1 ${n(p.tp1.price)}원 (${pctSigned(p.tp1.pct)}) — ${n(p.tp1.sellPct)}% 매도` : null,
    p.tp2 ? `🎯 익절2 ${n(p.tp2.price)}원 (${pctSigned(p.tp2.pct)}) — 잔량 매도` : null,
    p.riskReward != null ? `손익비  ${p.riskReward}` : null,
    ``,
    `${hhmmss(p.ts)} · ${modeTag(p.mode, p.dryRun)}`,
  ].filter((l) => l !== null)

  return trim(lines.join('\n'))
}

/**
 * 매수 **체결 확정** 알림 (후보 CX). `resolvePendingOrders` 의 `buyFillsToNotify` 1건 = 1통.
 * 체결 0주(미체결 취소)도 여기서 알린다 — 조용히 지우면 앞선 "매수 주문" 알림이 체결로 남고, 같은 계획의
 * 재주문이 중복 매수로 보인다. 제목은 "매수 미체결" 로 짧게 둔다(첫 줄 30자 · 긴 종목명 여유).
 * @param p { ticker, name, orderedQty, filledQty, price(체결평균 · 모르면 null), limitPrice, market, overnight(종가 매수 · 다시 주문하지 않는다), mode, dryRun, ts }
 */
export function buyFillMessage(p) {
  const tail = `${hhmmss(p.ts)} · ${modeTag(p.mode, p.dryRun)}`
  if (!(p.filledQty > 0)) {
    const priceLabel = p.market ? '시장가' : `${n(p.limitPrice)}원`
    return trim(
      [
        `ℹ️ 매수 미체결 — ${p.name ?? ''}(${p.ticker})`,
        `주문  ${priceLabel} × ${n(p.orderedQty)}주 — 체결 0주`,
        // DN-3 C-2 — 추가 매수(기보유 > 0)는 기존 보유가 그대로다(후보 CX 리뷰 권고 · BL 계약 승계).
        p.prevQty > 0
          ? `추가 매수분은 체결되지 않았습니다 — 기존 보유 ${n(p.prevQty)}주는 그대로입니다. 조건이 다시 맞으면 같은 계획으로 다시 주문합니다.`
          : p.overnight
            ? `보유에 넣지 않았습니다. 종가 매수는 하루 한 번이라 다시 주문하지 않습니다.`
            : `보유에 넣지 않았습니다. 진입 조건이 다시 맞으면 같은 계획으로 다시 주문합니다.`,
        ``,
        tail,
      ].join('\n'),
    )
  }
  const amount = p.price != null ? p.price * p.filledQty : null
  return trim(
    [
      `🔵 매수 체결 — ${p.name ?? ''}(${p.ticker})`,
      p.price != null
        ? `체결  ${fillPriceText(p.price)} × ${n(p.filledQty)}주 = ${n(amount)}원`
        : `체결  ${n(p.filledQty)}주 (체결가 미확인)`,
      p.filledQty < p.orderedQty ? `부분 체결 ${n(p.filledQty)}/${n(p.orderedQty)}주 — 잔량은 취소됐습니다` : null,
      ``,
      tail,
    ]
      .filter((l) => l !== null)
      .join('\n'),
  )
}

/**
 * 매도 **주문** 알림 — 주문 전송 시점에 나간다(체결 전 · 후보 DA).
 * 시장가는 체결가가 주문 뒤에 정해지므로 이 시점의 시세를 "체결" 로 적으면 거짓이 된다(2026-10-27 유한양행 실측:
 * 알림 81,700원 · 실체결 81,400원). 체결가·실현손익은 `sellFillMessage` 가 체결 확정 시점에 따로 알린다.
 * 첫 줄은 사유 라벨이다 — 손절 경보는 이 통이 즉시 나간다.
 * @param p { ticker, name, qty, market, price(지정가 · 시장가면 무시), reason, reasonLabel, strategyTag, strategyName(전략 표시 이름 · 모르면 생략), avgBuyPrice, mode, dryRun, ts }
 */
export function sellMessage(p) {
  // reasonLabel이 있으면 그것으로 라벨을 대체한다 — EOD_LIQUIDATE는 하위 사유
  // (STOP_BELOW_CLOSE / STALE_POSITION)에 따라 문구가 달라져야 하는데, REASON_KO는
  // reason 코드 하나에 라벨 하나뿐이라 여기서만 우회한다. 다른 매도 경로는 종전과 동일.
  const reasonKo = p.reasonLabel ?? REASON_KO[p.reason] ?? p.reason ?? '매도'
  const how = p.market === true ? '시장가' : `${n(p.price)}원 지정가`
  const lines = [
    `${reasonKo} — ${p.name ?? ''}(${p.ticker})`,
    `${how} ${n(p.qty)}주 매도 주문했습니다 · 체결되면 따로 알립니다.`,
    ``,
    p.avgBuyPrice != null ? `평단  ${n(p.avgBuyPrice)}원` : null,
    ...strategyLines(p.strategyName, p.strategyTag),
    ``,
    `${hhmmss(p.ts)} · ${modeTag(p.mode, p.dryRun)}`,
  ].filter((l) => l !== null)

  return trim(lines.join('\n'))
}

/**
 * 매도 **체결 확정** 알림 (후보 DA). `resolvePendingOrders` 의 `sellFillsToNotify` 1건 = 1통.
 * 체결가는 확정 체결의 평균가만 쓴다 — 모르면 "체결가 미확인" 이고 실현손익 줄을 싣지 않는다(주문가·시세로 메우지 않는다).
 * 0주(미체결 취소)도 알린다 — 앞선 "매도 주문" 이 체결로 남지 않게.
 * 미확정(POST 타임아웃) 매도는 주문 알림이 없었으므로 `unconfirmed` 면 사유 줄을 싣는다(eodExit 하위 사유는 코드 라벨로 접힌다).
 * @param p { ticker, name, orderedQty, filledQty, price(체결평균 · 모르면 null), limitPrice, market, unconfirmed, reason, realizedPnl, realizedPnlPct, mode, dryRun, ts }
 */
export function sellFillMessage(p) {
  const tail = `${hhmmss(p.ts)} · ${modeTag(p.mode, p.dryRun)}`
  const why = p.unconfirmed === true && p.reason ? `사유  ${REASON_KO[p.reason] ?? p.reason}` : null
  if (!(p.filledQty > 0)) {
    const priceLabel = p.market ? '시장가' : `${n(p.limitPrice)}원`
    return trim(
      [
        `ℹ️ 매도 미체결 — ${p.name ?? ''}(${p.ticker})`,
        why,
        `주문  ${priceLabel} × ${n(p.orderedQty)}주 — 체결 0주`,
        `보유는 그대로이고 손절·익절 감시를 계속합니다.`,
        ``,
        tail,
      ]
        .filter((l) => l !== null)
        .join('\n'),
    )
  }
  const priced = p.price != null && p.realizedPnl != null
  const pnlSign = p.realizedPnl >= 0 ? '+' : ''
  return trim(
    [
      `🔵 매도 체결 — ${p.name ?? ''}(${p.ticker})`,
      why,
      priced ? `실현손익 ${pnlSign}${n(p.realizedPnl)}원 (${pctSigned(p.realizedPnlPct)})` : null,
      p.price != null
        ? `체결  ${fillPriceText(p.price)} × ${n(p.filledQty)}주 = ${n(p.price * p.filledQty)}원`
        : `체결  ${n(p.filledQty)}주 (체결가 미확인 — 실현손익은 장후 정산에서 확인)`,
      p.filledQty < p.orderedQty ? `부분 체결 ${n(p.filledQty)}/${n(p.orderedQty)}주 — 잔량은 보유로 남아 감시를 계속합니다` : null,
      ``,
      tail,
    ]
      .filter((l) => l !== null)
      .join('\n'),
  )
}

/**
 * 기동 잔고 대조 경보 (§9-8). `risk.reconcilePositions`의 반환값을 그대로 받는다.
 *
 * sendText가 1000자에서 **조용히 자르므로** 배치 순서가 안전장치다: 가장 위험한
 * UNTRACKED(손절 감시가 아예 없는 실보유)를 맨 앞에 두어 절단돼도 살아남게 한다.
 * 유형당 5종목까지만 나열하고 나머지는 "외 N건"으로 접는다(전체 목록은 로그에 남는다).
 */
export function reconcileMessage(r, { mode, mirrorConfigured = false } = {}) {
  const total = r.untracked.length + r.phantom.length + r.qtyOver.length + r.qtyUnder.length
  const blocks = [
    section('🚨 미추적 실보유', r.untracked, (p) => `• ${p.name ?? ''}(${p.ticker}) 잔고 ${n(p.qty)}주 @${n(p.avgPrice)}`),
    // 후보 `BT` R6 — 미추적 블록 **바로 뒤**(맨 앞을 밀지 않는다 · 절단 규약). 원격 미러를 쓰는 설치에서만
    // 다른 PC 의 포지션일 수 있다. 안내뿐이다 — 채택은 `sync-state` 가 KIS 잔고로 중재해 한다.
    r.untracked.length > 0 && mirrorConfigured === true
      ? [
          `다른 PC 가 보유·관리하던 포지션일 수 있습니다.`,
          `→ 그 PC 에서 상태 동기화를 한 번 돌리고(원격에 손절선 문서를 올림), 이 PC 는 데몬 STOP 뒤 상태 동기화 → 재START 하세요.`,
          ``,
        ].join('\n')
      : null,
    section('⚠️ 유령 포지션(보유 기록에만)', r.phantom, (p) => `• ${p.name ?? ''}(${p.ticker}) 기록 ${n(p.fileQty)}주`),
    section('⚠️ 수량 초과(기록>잔고)', r.qtyOver, (p) => `• ${p.name ?? ''}(${p.ticker}) 기록 ${n(p.fileQty)} / 잔고 ${n(p.brokerQty)}주`),
    section('⚠️ 수량 부족(기록<잔고)', r.qtyUnder, (p) => `• ${p.name ?? ''}(${p.ticker}) 기록 ${n(p.fileQty)} / 잔고 ${n(p.brokerQty)}주`),
  ].filter((b) => b !== null)

  // 후보 BK §4.2 — 손절 감시 영향은 2줄 안에. 블록 순서(미추적 맨 앞)는 절단 규약이라 그대로다.
  const lines = [
    `🚨 기동 잔고 대조 — 불일치 ${total}건`,
    r.untracked.length
      ? `미추적 실보유는 손절 감시 밖입니다 — 나머지는 보유 기록 기준으로 감시를 계속합니다.`
      : `손절 감시는 보유 기록 기준으로 계속됩니다.`,
    `→ 장전 계획을 다시 만들거나 HTS 에서 직접 확인하세요`,
    ``,
    ...blocks,
    r.excludedCount ? `미체결로 대조 제외 ${r.excludedCount}건\n` : null,
    `자동 편입·삭제하지 않습니다 — 손절선을 알 수 없어 편입하면 무감시 포지션이 됩니다.`,
    r.untracked.length ? `미추적분은 일일 손실 한도 분모에도 빠져 있습니다.` : null,
    ``,
    `${modeTag(mode)}`,
  ].filter((l) => l !== null)

  return trim(lines.join('\n'))
}

/**
 * 기동 계좌 현황 — live 전용 보고(L0 스펙 C2 · 판정 입력 아님). 사람이 HTS 예수금·총평가와 대조한다(L-3·L-6).
 * 모르는 값은 0 이 아니라 **"확인 불가"** — 0원은 "돈이 없다" 는 거짓 사실이다(⛔ `|| 0`).
 * @param p { deposit, totalAssets, orderableCash, cashSource('kis'|'plan'|null), cashFrozen, baseEquity, holdings }
 */
export function accountReportMessage(p) {
  const won = (v) => (typeof v === 'number' && Number.isFinite(v) ? `${n(v)}원` : '확인 불가')
  const cash = p.cashFrozen
    ? '확인 불가 — 신규 진입 동결(BM)'
    : typeof p.orderableCash === 'number' && Number.isFinite(p.orderableCash)
      ? `${n(p.orderableCash)}원 (출처 ${p.cashSource ?? '미상'})`
      : '확인 불가'
  const lines = [
    `💰 실계좌 현황 (LIVE)`,
    `예수금  ${won(p.deposit)}`,
    `주문가능현금  ${cash}`,
    `총평가  ${won(p.totalAssets)}`,
    `당일 기준 자산  ${p.cashFrozen ? '미확정 — 신규 진입 동결(BM)' : won(p.baseEquity)}`,
    `보유  ${n(p.holdings)}종목 (보유 기록 기준)`,
    ``,
    `→ HTS 의 예수금·총평가와 같은지 확인하세요`,
    ``,
    modeTag('live'),
  ]
  return trim(lines.join('\n'))
}

const RECONCILE_LIST_MAX = 5

function section(title, rows, fmt) {
  if (!rows?.length) return null
  const shown = rows.slice(0, RECONCILE_LIST_MAX).map(fmt)
  const rest = rows.length - shown.length
  return [`[${title} ${rows.length}건]`, ...shown, rest > 0 ? `외 ${rest}건` : null, ``]
    .filter((l) => l !== null)
    .join('\n')
}

/**
 * 미확정 상한 도달 알림 (WORK-2026-08-25-order-timeout §③-4-b).
 *
 * 매수: 포지션 등록 취소 + HTS 확인 안내.
 * 매도: pendingOrder 해제 · 손절 감시 부활 + HTS 확인 안내.
 *
 * `sendText`가 1000자에서 조용히 자르므로 요점(경보·조치)을 앞에 둔다.
 * @param u { ticker, name, side, qty, price, market, reason, unconfirmedSec, ts, mode }
 */
export function unconfirmedTimeoutMessage(u) {
  const mode = u.mode
  const ts = u.ts ?? new Date()
  const sec = Math.max(0, Number(u.unconfirmedSec) || 0)
  const m = Math.floor(sec / 60)
  const s = sec % 60
  const elapsed = m > 0 ? `${m}분 ${s}초` : `${s}초`
  const priceLabel = u.market ? '시장가' : `${n(u.price)}원`
  const amount = !u.market && u.price != null && u.qty != null ? u.price * u.qty : null

  if (u.side === 'buy' && u.outcome === 'ISOLATED') {
    // 후보 BO §3.4 — 미접수가 증명되지 않은 매수는 지우지 않는다(체결됐다면 실보유가 무추적이 된다).
    // 미확정은 orgNo 가 없어 API 취소가 불가하다 → 사람이 HTS 에서 취소·체결을 본다.
    const lines = [
      `🚨 진입 주문 격리 — ${u.name ?? ''}(${u.ticker})`,
      `이 종목 손절 감시가 꺼져 있습니다 — 체결 여부를 KIS 값으로 확정하지 못했습니다.`,
      `→ HTS 에서 주문 취소·체결 여부를 확인하세요`,
      ``,
      `주문  ${priceLabel} × ${n(u.qty)}주` + (amount != null ? ` = ${n(amount)}원 (매수)` : ' (매수)'),
      `경과  ${elapsed} 미확정`,
      `포지션·중복 주문 가드를 유지합니다.`,
      `체결됐으면 데몬 재기동 전 보유 기록의 미확정 주문 표식을 정리하세요.`,
      `${hhmmss(ts)} · ${modeTag(mode, u.dryRun)}` + (u.reasonCode ? ` · 코드 ${u.reasonCode}` : ''),
    ]
    return trim(lines.join('\n'))
  }
  if (u.side === 'buy' && u.outcome === 'REVERTED') {
    // DN-3 C-2 — 추가 매수 미접수 증명: 포지션은 지우지 않고 수량을 주문 전으로 되돌렸다(기존 보유는 실보유다).
    const lines = [
      `⚠️ 추가 매수 주문 미확정 — ${u.name ?? ''}(${u.ticker})`,
      `KIS 에 접수되지 않은 것으로 확인돼 보유 수량을 주문 전(${n(u.prevQty)}주)으로 되돌렸습니다(중복 매수 방지).`,
      `→ HTS 에서 접수 여부를 확인하세요 — 접수됐다면 보유 기록과 실잔고가 어긋납니다`,
      ``,
      `주문  ${priceLabel} × ${n(u.qty)}주` + (amount != null ? ` = ${n(amount)}원 (매수)` : ' (매수)'),
      `경과  ${elapsed} 미확정`,
      `${hhmmss(ts)} · ${modeTag(mode, u.dryRun)}`,
    ]
    return trim(lines.join('\n'))
  }
  if (u.side === 'buy') {
    const lines = [
      `⚠️ 진입 주문 미확정 — ${u.name ?? ''}(${u.ticker})`,
      `KIS 응답이 유실됐을 수 있어 포지션 등록을 취소했습니다(중복 매수 방지).`,
      `→ HTS 에서 접수 여부를 확인하세요 — 접수됐다면 수동 청산 후 데몬 재기동`,
      ``,
      `주문  ${priceLabel} × ${n(u.qty)}주` + (amount != null ? ` = ${n(amount)}원 (매수)` : ' (매수)'),
      `경과  ${elapsed} 미확정`,
      `접수 안 됐으면 조치할 것이 없습니다.`,
      `${hhmmss(ts)} · ${modeTag(mode, u.dryRun)}`,
    ]
    return trim(lines.join('\n'))
  }
  // sell
  const reasonKo = REASON_KO[u.reason] ?? u.reason ?? '매도'
  const lines = [
    `⚠️ 매도 주문 미확정 — ${u.name ?? ''}(${u.ticker})`,
    ...(u.noResell
      ? [`접수 여부를 모릅니다. 두 번 팔지 않으려고 오늘은 자동으로 다시 팔지 않습니다(손절 감시는 계속합니다).`, `→ HTS 에서 확인하고, 아직 갖고 있으면 직접 파세요`]
      : [`접수 여부를 모르지만 손절 감시를 재개합니다(조건이 여전히 참이면 새 주문이 나갑니다).`, `→ HTS 에서 미체결 주문 유무를 확인하세요`]),
    ``,
    `주문  ${reasonKo} · ${priceLabel} × ${n(u.qty)}주`,
    `경과  ${elapsed} 미확정`,
    `${hhmmss(ts)} · ${modeTag(mode, u.dryRun)}`,
  ]
  return trim(lines.join('\n'))
}

/**
 * 체결 확정 불가 · 격리 알림 (후보 BO R6). 주문번호는 있는데 체결 조회 상세 행이 없고, 체결 요약·
 * 잔고 증분으로도 확정하지 못한 pending. **가드를 유지한다** — 기계가 수량을 정하면 유령이 된다.
 * `gaveUp` 이면 자동 점검 상한(12회)에 닿은 두 번째 알림이다.
 * @param d { ticker, name, side, qty, reasonCode, brokerQty, baseQty, elapsedSec, checkCount, gaveUp, ts, mode }
 */
const ISOLATION_REASON_KO = {
  OPEN: '미체결(잔고·요약에 체결 없음)',
  NOT_SEEN: '잔량 없음 응답인데 체결이 아직 안 보임',
  PARTIAL_OPEN: '부분체결 · 잔량이 살아 있을 수 있음',
  NO_BASE: '주문 전 보유 미지',
  NO_BALANCE: '잔고 조회 실패',
  NO_SUMMARY: '체결 요약 없음',
  SUMMARY_ERROR: '체결 요약 조회 실패',
  LOCAL_DRIFT: '로컬 수량과 실잔고가 이미 다름',
  INCONSISTENT: '수동 매매·다른 주문 간섭 의심',
  NO_PRICE: '체결가 미확인',
  NO_DATE: '주문 시각 판독 불가',
}

export function isolatedPendingMessage(d) {
  const ts = d.ts ?? new Date()
  const sec = Math.max(0, Number(d.elapsedSec) || 0)
  const m = Math.floor(sec / 60)
  const lines = [
    `🚨 체결 확정 불가 — ${d.name ?? ''}(${d.ticker})`,
    `이 종목 손절 감시가 꺼져 있습니다(중복 주문 가드 유지)${d.gaveUp ? ' · 오늘 자동 점검 종료' : ''}.`,
    `→ HTS 에서 체결·미체결을 확인하세요`,
    ``,
    `주문  ${d.side === 'buy' ? '매수' : '매도'} ${n(d.qty)}주 · 경과 ${m > 0 ? `${m}분 ${sec % 60}초` : `${sec}초`}`,
    `사유  ${ISOLATION_REASON_KO[d.reasonCode] ?? '확인 불가'}`,
    `잔고 ${d.brokerQty ?? '-'}주 · 주문 전 보유 ${d.baseQty ?? '-'}주`,
    `이 주문이 남아 있는 동안 이 PC 의 포지션 동기화가 멈춥니다.`,
    d.gaveUp
      ? `오늘 자동 재점검을 멈췄습니다 — 다음 거래일 데몬 기동 직후 다시 결론을 시도합니다.`
      : `자동 재점검은 계속합니다(최대 약 50분).`,
    ...(d.gaveUp ? [`그래도 남으면 ARCHITECTURE §6.2 "격리 해제" 절차로 수동 정리하세요.`] : []),
    `${hhmmss(ts)} · ${modeTag(d.mode, d.dryRun)}` + (d.reasonCode ? ` · 코드 ${d.reasonCode}` : ''),
  ]
  return trim(lines.join('\n'))
}

/**
 * 장후 요약.
 * @param p {
 *   date, realizedPnl, realizedPnlPct, positions:[{ticker,name,qty,unrealizedPct,newStopLoss,newTp1}],
 *   watchlist:[{ticker,name,strategyTag}], mode, dashboardUrl
 * }
 */
export function eodSummary(p) {
  const pnlSign = p.realizedPnl != null && p.realizedPnl >= 0 ? '+' : ''

  const posLines = (p.positions ?? []).map((h) => {
    const line = [
      `• ${h.name ?? ''}(${h.ticker}) ${n(h.qty)}주 ${pctSigned(h.unrealizedPct)}`,
      h.newStopLoss != null ? `   🛑 ${n(h.newStopLoss)}` : null,
      h.newTp1 != null ? ` 🎯 ${n(h.newTp1)}` : null,
    ]
      .filter(Boolean)
      .join('')
    return line
  })

  const watchLines = (p.watchlist ?? [])
    .slice(0, 5)
    .map((w) => `• ${w.name ?? ''}(${w.ticker}) — ${w.strategyTag ?? ''}`)

  const lines = [
    `📊 장후 요약 — ${p.date ?? ''}`,
    ``,
    `실현손익  ${pnlSign}${n(p.realizedPnl)}원 (${pctSigned(p.realizedPnlPct)})`,
    ``,
    posLines.length ? `[보유 · 재배치된 라인]` : `[보유 없음]`,
    ...posLines,
    ``,
    watchLines.length ? `[내일 관심종목]` : null,
    ...watchLines,
    p.dashboardUrl ? `\n상세 → ${p.dashboardUrl}` : null,
    ``,
    `${modeTag(p.mode)}`,
  ].filter((l) => l !== null)

  return trim(lines.join('\n'))
}
