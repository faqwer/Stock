/**
 * 카카오톡 알림 메시지 템플릿 (docs/ARCHITECTURE.md §7.3)
 *
 * 사용자 요구: 어떤 전략으로 왜 거래했는지 명시.
 * 카카오 텍스트 템플릿 1000자 제한 — 초과 시 자동 트림.
 */

const MAX = 1000

const REASON_KO = {
  STOP_LOSS: '🔴 손절',
  TRAILING_STOP: '🔴 트레일링 스톱',
  TAKE_PROFIT_1: '🟢 1차 익절',
  TAKE_PROFIT_2: '🟢 2차 익절',
  DAILY_LOSS_LIQUIDATE: '🔴 일일 손실 한도 청산',
  EOD_LIQUIDATE: '🔴 장마감 청산',
  REGIME_EXIT: '🟠 국면 전환 청산',
  PLAN_ENTRY_1: '계획 진입 1차',
  PLAN_ENTRY_2: '계획 진입 2차',
}

const REGIME_KO = {
  UPTREND: '상승장',
  SIDEWAYS: '횡보장',
  CORRECTION: '조정장',
  DOWNTREND: '하락장',
}

function n(v) {
  return v == null ? '-' : Number(v).toLocaleString('ko-KR')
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
function modeTag(mode) {
  return mode === 'live' ? '실전' : '모의투자'
}

/**
 * 매수 체결 알림.
 * @param p {
 *   ticker, name, price, qty, strategyTag, regime, regimeConfidence,
 *   rationale, portfolioPct, stopLoss:{price,pct}, tp1:{price,pct,sellPct},
 *   tp2:{price,pct}, riskReward, mode, ts
 * }
 */
export function buyMessage(p) {
  const amount = p.price != null && p.qty != null ? p.price * p.qty : null
  const regimeName = REGIME_KO[p.regime] ?? p.regime ?? '-'
  const conf = p.regimeConfidence != null ? ` (신뢰도 ${Math.round(p.regimeConfidence * 100)}%)` : ''

  const lines = [
    `🔵 매수 체결 — ${p.name ?? ''}(${p.ticker})`,
    ``,
    `전략  ${p.strategyTag ?? '-'}`,
    `국면  ${regimeName}${conf}`,
    p.rationale ? `근거  ${p.rationale}` : null,
    ``,
    `체결  ${n(p.price)}원 × ${n(p.qty)}주 = ${n(amount)}원`,
    p.portfolioPct != null ? `비중  포트폴리오 ${pct(p.portfolioPct)}` : null,
    ``,
    p.stopLoss ? `🛑 손절  ${n(p.stopLoss.price)}원 (${pctSigned(p.stopLoss.pct)})` : null,
    p.tp1 ? `🎯 익절1 ${n(p.tp1.price)}원 (${pctSigned(p.tp1.pct)}) — ${n(p.tp1.sellPct)}% 매도` : null,
    p.tp2 ? `🎯 익절2 ${n(p.tp2.price)}원 (${pctSigned(p.tp2.pct)}) — 잔량 매도` : null,
    p.riskReward != null ? `R:R  ${p.riskReward}` : null,
    ``,
    `${hhmmss(p.ts)} · ${modeTag(p.mode)}`,
  ].filter((l) => l !== null)

  return trim(lines.join('\n'))
}

/**
 * 매도 체결 알림.
 * @param p {
 *   ticker, name, price, qty, reason, strategyTag,
 *   realizedPnl, realizedPnlPct, holdingDays, avgBuyPrice, pricingUnknown, mode, ts
 * }
 *
 * pricingUnknown=true일 때는 시세 폴백이 avgPrice까지 내려간 상태다 — 이 경우 실현손익을
 * 계산해 봐야 0원/0%가 나와 무손실 청산으로 오독될 수 있으니, 숫자 대신 "체결가 미확인"
 * 배지를 노출한다. 판별은 daemon에서 계산해 넘긴다(여기는 순수 프리젠테이션).
 */
export function sellMessage(p) {
  // reasonLabel이 있으면 그것으로 라벨을 대체한다 — EOD_LIQUIDATE는 하위 사유
  // (STOP_BELOW_CLOSE / STALE_POSITION)에 따라 문구가 달라져야 하는데, REASON_KO는
  // reason 코드 하나에 라벨 하나뿐이라 여기서만 우회한다. 다른 매도 경로는 종전과 동일.
  const reasonKo = p.reasonLabel ?? REASON_KO[p.reason] ?? p.reason ?? '매도'
  const pricingUnknown = p.pricingUnknown === true
  const amount = p.price != null && p.qty != null ? p.price * p.qty : null
  const pnlSign = p.realizedPnl != null && p.realizedPnl >= 0 ? '+' : ''

  // 시세 폴백이 avgPrice까지 내려가면 실현손익이 0원/0%로 계산돼 "무손실 청산"으로 오독된다.
  // 스펙(§3): 실현손익 라인의 숫자 표기를 대체해 오해 원천을 차단한다. daemon이 판별해 넘긴다.
  const pnlLine = pricingUnknown
    ? `실현손익  참고값 · 체결가 미확인 (실제 체결가 확인 필요)`
    : p.realizedPnl != null
      ? `실현손익  ${pnlSign}${n(p.realizedPnl)}원 (${pctSigned(p.realizedPnlPct)})`
      : null

  const lines = [
    `${reasonKo} — ${p.name ?? ''}(${p.ticker})`,
    ``,
    p.strategyTag ? `전략  ${p.strategyTag}` : null,
    ``,
    `체결  ${n(p.price)}원 × ${n(p.qty)}주 = ${n(amount)}원`,
    p.avgBuyPrice != null ? `평단  ${n(p.avgBuyPrice)}원` : null,
    pnlLine,
    p.holdingDays != null ? `보유  ${p.holdingDays}일` : null,
    ``,
    `${hhmmss(p.ts)} · ${modeTag(p.mode)}`,
  ].filter((l) => l !== null)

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
