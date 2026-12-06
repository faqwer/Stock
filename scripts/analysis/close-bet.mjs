#!/usr/bin/env node
/**
 * 종가매매(종가배팅) 1단계 — 일봉 백테스트: t 종가 매수 → t+1 시가 매도 (분석 전용 · 2026-11-30 사용자 요청)
 *
 *     node scripts/analysis/close-bet.mjs [--load-from 20231101] [--from 20231201] [--to 20261127] [--top 5] [--tag x]
 *       호출 0 · KRX 원천(`bt-paths` 의 raw/ · `l-backtest.mjs --fetch` 가 받은 것) → <BT_DIR>/close-bet[-tag].json
 *       ⚠️ --load-from·--to 로 원천 구간을 잘라라 — 떨어진 두 기간을 한 번에 읽으면 시계열이 공백을 건너 이어 붙는다(l-backtest 와 같은 주의)
 *
 * 무엇을 재나:
 *   거래일 t 마다 KRX 전 종목(보통주 6자리 · 상품명 제외 · 종가 ≥ MIN_PRICE)에서 아래 **사전 고정 변형**의 조건을 t 일봉으로 판정하고,
 *   통과 종목을 t 종가에 사서 t+1 시가에 판 수익률을 센다(대조: t+1 종가 매도).
 *   변형(⛔ 결과를 보고 임계를 고치지 마라 — 고치면 과최적화다. 바꾸려면 새 변형을 **추가**하고 둘 다 남긴다):
 *     A  전체 종목(대조군)
 *     B  거래대금 상위 30/시장(종가×거래량 근사)
 *     C  B + 등락률 +3% ~ +15%
 *     D  C + 종가 위치 ≥ 0.8 (고가 근처 마감 = 장 막판까지 매수세)
 *     E  D + 20일 신고가 종가(t 종가 > t-20..t-1 최고가)
 *     F  D + 거래량 ≥ 20일 평균의 2배
 *     G  E ∩ F
 *     H  C + 윗꼬리 ≥ 40% (반대 검증 — 막판에 밀린 종목)
 *   저위험 쪽(2026-11-30 추가 · 사용자 *"급등주를 사서 다음날 매도는 리스크가 크다"* · 같은 사전 고정 규칙):
 *     P  조용한 강세 — 등락률 0~+5% · 종가 위치 ≥ 0.7 · 대형주 · 20일선 위 · 20일 변동성(일간 수익률 표준편차) ≤ 2.5%
 *     Q  눌림 종가매수 — 어제 종가가 20일선 위 · 오늘 −3% ~ −1% · 대형주 · 20일 변동성 ≤ 3%
 *     R  지수 ETF 오버나잇 — KODEX 200(069500) 매일 종가 매수 → 익일 시가 매도(+ 코스피 20일선 위인 날만 · 대조: 장중 시가→종가)
 *        원천 raw-etf/(판독 1벌 = ds-account-run.mjs::loadEtfSeries) · 비용 0.05%·0.15%(ETF 매도 거래세 면제 가정) · 분배금 미반영
 *     H2 H ∧ 코스피 20일선 위 — 2026-12-01 결과 열람 **후** 추가(사후 변형) · 판정은 표본 밖 구간(2016~2023-10) 결과로만
 *   만쥬 기법 일봉판(2026-12-01 추가 · 원형은 분 단위 스캘핑 — 하루 단위 근사):
 *     L1 상따 — 상한가 마감(+29% 이상 · 종가 = 고가) 종가 매수 · ⚠️ 실제로는 잔량 대기로 체결이 어렵다(결과가 좋게 나오는 쪽)
 *     L2 첫 상한가 — L1 ∧ 전일 등락률 < +10%
 *     J1 짝꿍(테마) — 그날 상한가 종목과 KIS 테마(theme_code.mst) 공유 · 본인 비상한가 · +3~+15% · 거래대금 ≥ 50억
 *     J2 짝꿍(업종) — 같은 조건 · 묶음 = KIS 마스터 업종 코드(KOSDAQ part2 221 은 자기검증 통과 시만)
 *   강도별 표 열람 뒤 사후 변형(2026-12-02 · 판정은 120거래일 재판단으로만):
 *     K1 +3~15% · 윗꼬리 ≥ 40% · 거래대금 ≥ 1,000억 · K2 H 의 등락률 +3~11% 미만 · K3 H ∧ 업종 짝꿍
 *     원천: cache/sector-master/*.mst.zip(sector-master-probe.mjs · 공개 다운로드 · 앱키 불요) · ⚠️ 현재 스냅샷(테마는 미래 참조가 특히 크다)
 *     대형주 = raw-ext(`l-backtest.mjs --fetch --ext`) 두 시장 합산 시가총액 상위 200 · raw-ext 가 없는 날은 P·Q 0건(추측 0)
 *   포트폴리오 곡선: 매일 통과 종목 중 거래대금 상위 --top(기본 5)개 동일 비중 + 통과 종목 전부 동일 비중 · 하루 보유 · 복리 · 왕복 비용 차감.
 *   위험 지표(건별 · 비용 전): 최악 1건 · 하위 5% 평균 · −3%/−5% 이하 비율 · 손익비.
 *
 * 알려진 한계(결과와 함께 적는다):
 *   - **가벼운 미래 참조** — 조건을 t 의 확정 일봉(종가·고가·거래량)으로 판정한다. 실제로는 15:20 전 값으로 판정하고 동시호가에 산다.
 *     종가 위치·등락률은 동시호가에서 움직일 수 있어 결과가 실제보다 좋게 나올 수 있다.
 *   - 체결가 = 종가 가정(동시호가 슬리피지 0) · 매도 = 시가 가정(시초가 동시호가 체결).
 *   - 거래대금 = 종가×거래량 근사(KRX raw 에 거래대금 열이 없다).
 *   - 장중 수급(외국인·기관)·체결강도·미국장은 원천이 없어 재현하지 않는다.
 *   - KRX 비수정주가 — t→t+1 시가 변동 ±31% 초과·t+1 봉 없음(거래정지)은 버린다(건수를 따로 센다).
 *   - 비용: 왕복 0.25%·0.35% 두 가정(다른 분석 스크립트와 같은 값) — 수수료·거래세 실제 요율은 계좌마다 다르다.
 *
 * ── 계약 (l-backtest 계열과 같은 결) ──────────────────────────────────────
 *  1. 매매 경로가 아니다(엔진 판정 import 0) · 2. `test-gate` 미등록 · 3. `state/` 쓰기 0 — 산출물은 원천 폴더 아래 JSON 1개
 *  4. KIS·KRX 호출 0 · 5. ⛔ 원천·산출물 커밋·업로드 금지(KRX 약관 §11②) — 문서엔 집계만
 * ──────────────────────────────────────────────────────────────────────────
 * 면책: 분석 도구이며 투자 자문이 아니다. 과거 재현은 미래 성과를 보장하지 않는다.
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { cachePath } from '../../engine/paths.mjs'
import { BT_DIR, BT_EXT, BT_RAW } from './bt-paths.mjs'
import { loadEtfSeries } from './ds-account-run.mjs'
import { MIN_PRICE, isProductLike, loadPeriod } from './l-backtest-run.mjs'

const fin = (v) => typeof v === 'number' && Number.isFinite(v)
const JUMP = 0.31
const POOL_N = 30
export const COSTS = [0.0025, 0.0035]
/** 지수 ETF 왕복 비용 가정 — 국내 주식형 ETF 는 매도 증권거래세 면제라 수수료+슬리피지만(0.05%·0.15%). 계좌 요율은 다르다. */
export const ETF_COSTS = [0.0005, 0.0015]
const ETF_CODE = '069500' // KODEX 200 (1배 일반형 · ⛔ 레버리지·인버스 금지 — 운영규칙 4)
const CAP_N = 200 // 대형주 = 두 시장 합산 시가총액 상위 200(raw-ext)
export const LIMIT_UP = 0.29 // 상한가 마감 판정(가격제한폭 30% · 호가 단위 반올림 여유)
const PEER_MIN_VALUE = 5e9 // 짝꿍 후보 유동성 — 거래대금(종가×거래량) 50억 이상

/**
 * 짝꿍 묶음 원천 — KIS 공개 마스터(sector-master-probe.mjs 가 cache/sector-master/ 에 받는 zip · 앱키 불요 · ⛔ 여기서 받지 않는다).
 * theme: theme_code.mst [코드 3 · 이름 40 · 종목 6 · filler 3] → ticker → Set(테마 코드)
 * sector: kospi_code(part2 227 · 확정) + kosdaq_code(part2 221 · 추정) → ticker → 업종 코드 · 자기검증 = **오프셋 검사**:
 *   읽힌 코드의 ≥ 99% 가 그 시장 코드 공간(KOSPI 00xx · KOSDAQ 1xxx)이고 주식 행의 ≥ 50% 가 코드를 가질 때만 쓴다.
 *   (2026-12-01 개정 — 옛 "유효 비율 ≥ 90%" 는 KOSDAQ 원천의 실제 미분류(대분류 0000 · 250/1818)에 걸려 오프셋이 맞는데도 제외했다.
 *    probe 실측: KOSDAQ 대분류 1009·1006·1014… 정상 판독. 변형 임계가 아니라 원천 검증 기준의 수정이다 — J2 결과 열람 후 개정임을 기록한다.)
 * ⚠️ 둘 다 **현재 시점 스냅샷**이다 — 과거에 함께 움직여서 테마에 묶인 종목이 섞인다(미래 참조 · 테마 쪽이 특히 심하다).
 */
let peerMemo = null
export function loadPeerMaps(dir = cachePath('sector-master')) {
  if (peerMemo) return peerMemo
  const out = { theme: null, sector: null, notes: [] }
  let unzip, part2
  const read = (name) => {
    const f = join(dir, `${name}.mst.zip`)
    if (!existsSync(f)) return null
    return new TextDecoder('euc-kr').decode(unzip(readFileSync(f))).split(/\r?\n/).filter((l) => l.trim())
  }
  return (peerMemo = import('../core-monthly.mjs').then(async (cm) => {
    unzip = cm.unzipFirstEntry
    part2 = cm.MASTER_PART2_LEN
    const { krxSectorCode } = await import('../sectorCode.mjs')
    const th = read('theme_code')
    if (th) {
      out.theme = new Map()
      for (const l of th) {
        const code = l.slice(0, 3), tk = l.slice(-9, -3)
        if (!/^\d{6}$/.test(tk)) continue
        if (!out.theme.has(tk)) out.theme.set(tk, new Set())
        out.theme.get(tk).add(code)
      }
      out.notes.push(`테마 ${out.theme.size}종목`)
    } else out.notes.push('theme_code.mst.zip 없음 → J1 0건')
    const sec = new Map()
    for (const [name, tail] of [['kospi_code', part2], ['kosdaq_code', 221]]) {
      const rows = read(name)
      if (!rows) {
        out.notes.push(`${name} 없음`)
        continue
      }
      let st = 0, ok = 0, inSpace = 0
      const space = name === 'kosdaq_code' ? /^1\d{3}$/ : /^00\d{2}$/
      const local = new Map()
      for (const row of rows) {
        if (row.length <= tail) continue
        const p2 = row.slice(-tail)
        const tk = row.slice(0, row.length - tail).slice(0, 9).trim()
        if (!/^\d{6}$/.test(tk) || p2.slice(0, 2) !== 'ST') continue
        st++
        const code = krxSectorCode(p2.slice(3, 7), p2.slice(7, 11))
        if (code) {
          ok++
          if (space.test(code)) inSpace++
          local.set(tk, code)
        }
      }
      if (st > 0 && ok / st >= 0.5 && inSpace / ok >= 0.99) {
        for (const [k, v] of local) sec.set(k, `${name}:${v}`) // 시장별 코드 공간 분리
        out.notes.push(`${name} 업종 ${ok}/${st}(코드 공간 ${inSpace}/${ok})`)
      } else out.notes.push(`${name} 업종 자기검증 실패(코드 ${ok}/${st} · 코드 공간 ${inSpace}/${ok || 0}) → 제외`)
    }
    out.sector = sec.size ? sec : null
    if (!out.sector) out.notes.push('업종 원천 없음 → J2 0건')
    return out
  }))
}

/** t 일봉 특징량. 필요한 과거 봉(20)이 없으면 null. */
export function features(s, ti) {
  if (ti < 20) return null
  const b = s.bars[ti]
  const p = s.bars[ti - 1]
  const { open: o, high: h, low: l, close: c, volume: v } = b
  if (![o, h, l, c, v, p.close].every(fin) || p.close <= 0 || o <= 0) return null
  const pp = s.bars[ti - 2].close
  const range = h - l
  let hi20 = -Infinity
  let vsum = 0
  for (let k = ti - 20; k < ti; k++) {
    hi20 = Math.max(hi20, s.bars[k].high)
    vsum += s.bars[k].volume
  }
  const sma = (end) => {
    let x = 0
    for (let k = end - 19; k <= end; k++) x += s.bars[k].close
    return x / 20
  }
  const rets = []
  for (let k = ti - 19; k <= ti; k++) rets.push(s.bars[k].close / s.bars[k - 1].close - 1)
  const rm = rets.reduce((a, x) => a + x, 0) / 20
  const vol20 = Math.sqrt(rets.reduce((a, x) => a + (x - rm) ** 2, 0) / 19)
  return {
    chg: c / p.close - 1,
    closeLoc: range > 0 ? (c - l) / range : null, // 상한가 등 H=L 은 null(조건 불통과)
    upperWick: range > 0 ? (h - Math.max(o, c)) / range : null,
    newHigh20: c > hi20,
    hi20, // t-20..t-1 최고가 — 2단계 15:19 재판정이 쓴다
    isLimit: c / p.close - 1 >= LIMIT_UP && c >= h, // 상한가 마감(고가 = 종가)
    prevChg: fin(pp) && pp > 0 ? p.close / pp - 1 : null,
    volRatio: vsum > 0 ? v / (vsum / 20) : null,
    value: c * v,
    aboveSma20: c > sma(ti),
    prevAboveSma20: p.close > sma(ti - 1), // 어제까지 상승 추세(오늘 하락으로 깨졌는지와 무관)
    vol20, // 최근 20일 일간 수익률 표준편차
  }
}

const inChg = (f) => f.chg >= 0.03 && f.chg <= 0.15
const D = (f) => f.top && inChg(f) && f.closeLoc !== null && f.closeLoc >= 0.8
const F = (f) => D(f) && f.volRatio !== null && f.volRatio >= 2
export const VARIANTS = {
  A: () => true,
  B: (f) => f.top,
  C: (f) => f.top && inChg(f),
  D,
  E: (f) => D(f) && f.newHigh20,
  F,
  G: (f) => F(f) && f.newHigh20,
  H: (f) => f.top && inChg(f) && f.upperWick !== null && f.upperWick >= 0.4,
  // H2 = H ∧ 코스피 t 종가 ≥ 20일선 — ⚠️ 2026-12-01 2023-12~2026-11 결과를 **본 뒤** 추가한 변형이다(H 가 20일선 아래·2024 에서 비용 미달).
  //   그 구간 수치는 증거가 아니다 — 판정은 **표본 밖 구간(2016~2023-10)** 결과로만 한다. ⛔ 임계를 더 고치지 마라.
  H2: (f) => f.top && inChg(f) && f.upperWick !== null && f.upperWick >= 0.4 && f.kospiUp === true,
  // ── 저위험 쪽(2026-11-30 추가 · 급등주 제외 · 대형주 = raw-ext 시총 상위 CAP_N · raw-ext 없으면 0건) ──
  // P 조용한 강세: 0~+5% · 고가 근처(≥0.7) 마감 · 대형주 · 20일선 위 · 20일 변동성 ≤ 2.5%
  P: (f) => f.bigCap && f.chg >= 0 && f.chg <= 0.05 && f.closeLoc !== null && f.closeLoc >= 0.7 && f.aboveSma20 && f.vol20 <= 0.025,
  // Q 눌림 종가매수: 어제까지 20일선 위 · 오늘 −3%~−1% · 대형주 · 20일 변동성 ≤ 3%
  Q: (f) => f.bigCap && f.prevAboveSma20 && f.chg >= -0.03 && f.chg <= -0.01 && f.vol20 <= 0.03,
  // ── 만쥬 기법 일봉판(2026-12-01 추가 · 사전 고정 · 원형은 분 단위 스캘핑 — 이건 하루 단위 근사다) ──
  // L1 상따: 상한가 마감 종목을 종가 매수 — ⚠️ 실제로는 상한가 잔량 대기로 체결이 어렵다(결과가 실제보다 좋게 나오는 쪽)
  L1: (f) => f.isLimit,
  // L2 첫 상한가: L1 ∧ 전일 등락률 < +10%
  L2: (f) => f.isLimit && f.prevChg !== null && f.prevChg < 0.1,
  // J1 짝꿍(테마): 그날 상한가 마감 종목과 KIS 테마를 하나 이상 공유 · 본인은 상한가 아님 · +3~+15% · 거래대금 ≥ 50억
  J1: (f) => f.themePeer && !f.isLimit && inChg(f) && f.value >= PEER_MIN_VALUE,
  // J2 짝꿍(업종): 같은 조건 · 묶음 = KIS 마스터 업종 코드(중분류 우선)
  J2: (f) => f.sectorPeer && !f.isLimit && inChg(f) && f.value >= PEER_MIN_VALUE,
  // ── 강도별 표(close-bet-dose.mjs) 열람 **뒤** 만든 사후 변형(2026-12-02) — 2016~2023-10·2023-12~ 두 구간 수치는 증거가 아니다.
  //    판정은 2026-12-02 이후 120거래일 재판단(EQ 기록 §5)으로만 한다. ⛔ 임계를 더 고치지 마라.
  // K1 대형 거래: +3~15% · 윗꼬리 ≥ 40% · 거래대금 ≥ 1,000억(상위 30 제한 없음 · 동시호가 슬리피지 ≈ 0 가정이 현실적인 종목)
  K1: (f) => inChg(f) && f.upperWick !== null && f.upperWick >= 0.4 && f.value >= 1000e8,
  // K2 H 의 등락률 상한 축소: +3% 이상 +11% 미만(강도별 표에서 +11% 이상이 두 구간 모두 약했다)
  K2: (f) => f.top && f.chg >= 0.03 && f.chg < 0.11 && f.upperWick !== null && f.upperWick >= 0.4,
  // K3 신호 겹침: H ∧ 상한가 업종 짝꿍 표식(J2 와 같은 업종 묶음)
  K3: (f) => f.top && inChg(f) && f.upperWick !== null && f.upperWick >= 0.4 && f.sectorPeer,
}
// R(지수 ETF 오버나잇)은 종목 변형이 아니라 runEtf() 가 따로 센다.

/** 수익률 배열 → 요약. */
function summarize(rets, costs = COSTS) {
  const n = rets.length
  if (!n) return { n: 0 }
  const sorted = [...rets].sort((a, b) => a - b)
  const mean = rets.reduce((a, b) => a + b, 0) / n
  const pct = (x) => Number((x * 100).toFixed(3))
  const out = { n, winRate: pct(rets.filter((r) => r > 0).length / n), meanGross: pct(mean), median: pct(sorted[Math.floor(n / 2)]) }
  for (const c of costs) out[`meanNet${c * 1e4}bp`] = pct(mean - c)
  // 꼬리 위험(비용 전)
  const k5 = Math.max(1, Math.floor(n * 0.05))
  const wins = rets.filter((r) => r > 0)
  const losses = rets.filter((r) => r < 0)
  out.worst = pct(sorted[0])
  out.worst5pctMean = pct(sorted.slice(0, k5).reduce((a, b) => a + b, 0) / k5)
  out.le3pct = pct(rets.filter((r) => r <= -0.03).length / n) // −3% 이하 비율
  out.le5pct = pct(rets.filter((r) => r <= -0.05).length / n)
  out.payoff = wins.length && losses.length ? Number((wins.reduce((a, b) => a + b, 0) / wins.length / Math.abs(losses.reduce((a, b) => a + b, 0) / losses.length)).toFixed(2)) : null
  return out
}

/** 일별 포트폴리오 수익률 → 복리·MDD. */
function curve(daily, cost) {
  let eq = 1
  let peak = 1
  let mdd = 0
  for (const r of daily) {
    if (r === null) continue // 통과 0 인 날 = 현금(비용 0)
    eq *= 1 + r - cost
    peak = Math.max(peak, eq)
    mdd = Math.min(mdd, eq / peak - 1)
  }
  return { totalPct: Number(((eq - 1) * 100).toFixed(2)), mddPct: Number((mdd * 100).toFixed(2)) }
}

/** t 일 대형주 집합 — raw-ext(행: [코드, 이름, 시, 고, 저, 종, 거래량, 거래대금, 시총, …]) 두 시장 합산 시총 상위 CAP_N. 파일 없음·손상 = null(대형주 조건 불통과 · 추측 0). */
function capSetOf(day, extOk) {
  if (!extOk) return null
  const rows = []
  for (const m of ['KOSPI', 'KOSDAQ']) {
    const f = join(BT_EXT, `${m}-${day}.json`)
    if (!existsSync(f)) return null
    let r
    try {
      r = JSON.parse(readFileSync(f, 'utf8'))
    } catch {
      return null
    }
    if (!Array.isArray(r) || !r.length) return null
    rows.push(...r.filter((x) => /^\d{6}$/.test(x[0]) && !isProductLike(x[1]) && fin(x[8]) && x[8] > 0))
  }
  return new Set(rows.sort((a, b) => b[8] - a[8]).slice(0, CAP_N).map((x) => x[0]))
}

/** R — 지수 ETF(KODEX 200) 오버나잇: 매 거래일 t 종가 매수 → t+1 시가 매도. 대조로 같은 날 시가→종가(장중)도 센다.
 *  분배금은 반영하지 않는다(분배락 날 시가 하락만 들어가 연 1회 실제보다 불리하게 나온다 — 보수적). */
export function runEtf({ loadFrom, from, to, idx }) {
  let s
  try {
    s = loadEtfSeries(ETF_CODE, loadFrom ?? '0', null)
  } catch (e) {
    return { error: e.message }
  }
  if (s.bars.length < 2) return { error: `ETF 원천(loadEtfSeries)에 ${ETF_CODE} 시세 없음` }
  const kIdx = new Map(idx.KOSPI.map((x, i) => [x.date, i]))
  const up = (t) => {
    const ki = kIdx.get(t)
    if (!(ki >= 19)) return null
    return idx.KOSPI[ki].close >= idx.KOSPI.slice(ki - 19, ki + 1).reduce((a, x) => a + x.close, 0) / 20
  }
  const lines = { R: [], Rup: [], intraday: [] }
  const years = new Map() // 연도 → { R: [], hold: [] } (hold = 종가→종가 · 단순 보유)
  const holdDaily = []
  for (let i = 0; i + 1 < s.bars.length; i++) {
    const b = s.bars[i]
    const nb = s.bars[i + 1]
    if ((from && b.date < from) || (to && b.date > to)) continue
    const r = nb.open / b.close - 1
    const yr = years.get(b.date.slice(0, 4)) ?? { R: [], hold: [] }
    years.set(b.date.slice(0, 4), yr)
    yr.R.push(r)
    yr.hold.push(nb.close / b.close - 1)
    holdDaily.push(nb.close / b.close - 1)
    lines.R.push(r)
    lines.Rup.push(up(b.date) ? r : null) // 코스피 20일선 아래인 날은 쉰다(현금)
    lines.intraday.push(nb.close / nb.open - 1)
  }
  const out = { code: ETF_CODE, costs: ETF_COSTS }
  for (const [k, xs] of Object.entries(lines)) {
    out[k] = { ...summarize(xs.filter((x) => x !== null), ETF_COSTS), curve: Object.fromEntries(ETF_COSTS.map((c) => [`${c * 1e4}bp`, curve(xs, c)])) }
  }
  // 단순 보유 — 같은 구간 첫 종가 매수 → 끝 종가 보유(매일 비용 0 · 분배금 미반영은 같다)
  out.hold = curve(holdDaily, 0)
  out.byYear = Object.fromEntries([...years].map(([y, v]) => [y, { n: v.R.length, R5bp: curve(v.R, ETF_COSTS[0]).totalPct, R15bp: curve(v.R, ETF_COSTS[1]).totalPct, hold: curve(v.hold, 0).totalPct }]))
  return out
}

/** 2단계 재판정용 — 후보 객체에서 판정 특징량만(시세 원본·수익률 제외). */
const featOf = ({ rOpen, rClose, bar, ticker, close, nextOpen, prevClose, market, ...f }) => f

export function run({ rawDir = BT_RAW, loadFrom = null, from = null, to = null, top = 5, collect = null, peers = null, onCand = null } = {}) {
  const { tradingDays, series, byDay, idx } = loadPeriod({ rawDir, loadFrom, to })
  const kIdx = new Map(idx.KOSPI.map((x, i) => [x.date, i]))
  const keys = Object.keys(VARIANTS)
  const acc = Object.fromEntries(keys.map((k) => [k, { open: [], close: [], gapUp: 0, byYear: {}, byTrend: { up: [], down: [] }, daily: [], dailyAll: [], dailyYear: [], tradeDays: 0 }]))
  const extOk = existsSync(BT_EXT)
  let capMissDays = 0
  const picksOut = [] // collect 변형의 일별 포트폴리오 종목(2단계 분봉 대상)
  let dropped = { jump: 0, halted: 0 }
  let days = 0
  const evalDays = [] // 평가 거래일(통과 0 인 날 포함 · 비용 분석의 현금 일)

  for (let di = 0; di + 1 < tradingDays.length; di++) {
    const t = tradingDays[di]
    const n1 = tradingDays[di + 1]
    if ((from && t < from) || (to && t > to)) continue
    days++
    evalDays.push(t)
    // 지수 추세(대조용 구분): KOSPI t 종가 vs 20일 평균
    const ki = kIdx.get(t)
    let trend = null
    if (ki >= 19) {
      const m20 = idx.KOSPI.slice(ki - 19, ki + 1).reduce((a, x) => a + x.close, 0) / 20
      trend = idx.KOSPI[ki].close >= m20 ? 'up' : 'down'
    }
    const bigCap = capSetOf(t, extOk)
    if (!bigCap) capMissDays++
    const cands = []
    const leaders = [] // 그날 상한가 마감 종목(다음 날 봉 유무와 무관)
    for (const m of ['KOSPI', 'KOSDAQ']) {
      const rows = byDay.get(t)[m].filter(([tk, name, , , , c, v]) => /^\d{6}$/.test(tk) && !isProductLike(name) && fin(c) && c >= MIN_PRICE && fin(v) && v > 0)
      const topSet = new Set([...rows].sort((a, b) => b[5] * b[6] - a[5] * a[6]).slice(0, POOL_N).map((r) => r[0]))
      for (const [tk] of rows) {
        const s = series.get(tk)
        const ti = s?.at.get(t)
        if (ti === undefined) continue
        const f = features(s, ti)
        if (!f) continue
        if (f.isLimit) leaders.push(tk)
        const ni = s.at.get(n1)
        if (ni === undefined) {
          dropped.halted++
          continue
        }
        const c = s.bars[ti].close
        const nb = s.bars[ni]
        if (!fin(nb.open) || nb.open <= 0 || Math.abs(nb.open / c - 1) > JUMP || Math.abs(nb.close / c - 1) > JUMP) {
          dropped.jump++
          continue
        }
        cands.push({ ...f, kospiUp: trend === null ? null : trend === 'up', bigCap: bigCap?.has(tk) ?? false, ticker: tk, market: m, close: c, nextOpen: nb.open, top: topSet.has(tk), rOpen: nb.open / c - 1, rClose: nb.close / c - 1, bar: s.bars[ti], prevClose: s.bars[ti - 1].close })
      }
    }
    // 짝꿍 표식 — 상한가 종목의 테마·업종 합집합에 속하는 후보
    const leadThemes = new Set()
    const leadSectors = new Set()
    for (const tk of leaders) {
      for (const th of peers?.theme?.get(tk) ?? []) leadThemes.add(th)
      const sc = peers?.sector?.get(tk)
      if (sc) leadSectors.add(sc)
    }
    for (const c of cands) {
      c.themePeer = [...(peers?.theme?.get(c.ticker) ?? [])].some((th) => leadThemes.has(th))
      c.sectorPeer = leadSectors.has(peers?.sector?.get(c.ticker))
      if (onCand) onCand(t, c) // 강도별 표(close-bet-dose.mjs) — 후보 1건씩 · 집계 불변
    }
    for (const k of keys) {
      const picks = cands.filter(VARIANTS[k])
      const a = acc[k]
      a.dailyYear.push(t.slice(0, 4))
      if (!picks.length) {
        a.daily.push(null)
        a.dailyAll.push(null)
        continue
      }
      a.tradeDays++
      const y = t.slice(0, 4)
      for (const p of picks) {
        a.open.push(p.rOpen)
        a.close.push(p.rClose)
        if (p.rOpen > 0) a.gapUp++
        ;(a.byYear[y] ??= []).push(p.rOpen)
        if (trend) a.byTrend[trend].push(p.rOpen)
      }
      const port = [...picks].sort((x, z) => z.value - x.value).slice(0, top)
      a.daily.push(port.reduce((s, p) => s + p.rOpen, 0) / port.length)
      a.dailyAll.push(picks.reduce((s, p) => s + p.rOpen, 0) / picks.length) // 통과 종목 전부 동일 비중
      if (k === collect) for (const p of port) picksOut.push({ day: t, next: n1, ticker: p.ticker, market: p.market, value: p.value, close: p.close, nextOpen: p.nextOpen, prevClose: p.prevClose, open: p.bar.open, high: p.bar.high, low: p.bar.low, f: featOf(p) })
    }
  }

  const result = { days, evalDays, top, dropped, peerNotes: peers?.notes ?? ['짝꿍 원천 미적재'], capMissDays, variants: {}, etf: runEtf({ loadFrom, from, to, idx }), ...(collect ? { picks: picksOut } : {}) }
  for (const k of keys) {
    const a = acc[k]
    const curves = Object.fromEntries(COSTS.map((c) => [`${c * 1e4}bp`, curve(a.daily, c)]))
    result.variants[k] = {
      exitNextOpen: summarize(a.open),
      exitNextClose: summarize(a.close),
      gapUpRate: a.open.length ? Number(((a.gapUp / a.open.length) * 100).toFixed(2)) : null,
      tradeDays: a.tradeDays,
      portfolioTop: curves,
      portfolioAll: Object.fromEntries(COSTS.map((c) => [`${c * 1e4}bp`, curve(a.dailyAll, c)])),
      byYear: Object.fromEntries(Object.entries(a.byYear).map(([y, r]) => [y, { ...summarize(r), portfolioTop25bp: curve(a.daily.filter((_, i) => a.dailyYear[i] === y), COSTS[0]) }])),
      byKospiTrend: { up: summarize(a.byTrend.up), down: summarize(a.byTrend.down) },
    }
  }
  return result
}

function print(r) {
  const log = (s) => process.stdout.write(`${s}\n`)
  const pad = (v, n) => String(v ?? '-').padStart(n)
  log(`평가 거래일 ${r.days} · 제외(거래정지 ${r.dropped.halted} · ±31% ${r.dropped.jump}) · 대형주 판정 불가일 ${r.capMissDays}(raw-ext 없음 → P·Q 0건)`)
  log(`짝꿍 원천: ${r.peerNotes.join(' · ')} (없으면 node scripts/analysis/sector-master-probe.mjs — 공개 다운로드 4건 · 앱키 불요)`)
  log('')
  log('[수익] 종가 매수 → 익일 시가 매도 · 곡선 = 왕복 0.25% 차감 복리 (상위5 = 거래대금 상위 5 · 전부 = 통과 종목 전부 동일 비중)')
  log('변형 |     건수 | 거래일 | 승률% | 평균(총)% | 순0.25% | 순0.35% | 익일종가매도% | 곡선 상위5 누적/MDD | 곡선 전부 누적/MDD')
  for (const [k, v] of Object.entries(r.variants)) {
    const o = v.exitNextOpen
    if (!o.n) {
      log(`  ${k}  | 0건`)
      continue
    }
    const c = v.portfolioTop['25bp']
    const ca = v.portfolioAll['25bp']
    log(`  ${k}  | ${pad(o.n, 8)} | ${pad(v.tradeDays, 6)} | ${pad(o.winRate, 5)} | ${pad(o.meanGross, 8)} | ${pad(o.meanNet25bp, 7)} | ${pad(o.meanNet35bp, 7)} | ${pad(v.exitNextClose.meanGross, 12)} | ${pad(`${c.totalPct}% / ${c.mddPct}%`, 19)} | ${pad(`${ca.totalPct}% / ${ca.mddPct}%`, 19)}`)
  }
  log('')
  log('[위험] 건별 · 비용 전 — 최악 1건 · 하위 5% 평균 · −3% 이하 비율 · −5% 이하 비율 · 손익비(평균 이익 ÷ 평균 손실)')
  log('변형 |  최악% | 하위5%평균 | ≤−3%(%) | ≤−5%(%) | 손익비')
  for (const [k, v] of Object.entries(r.variants)) {
    const o = v.exitNextOpen
    if (!o.n) continue
    log(`  ${k}  | ${pad(o.worst, 6)} | ${pad(o.worst5pctMean, 10)} | ${pad(o.le3pct, 7)} | ${pad(o.le5pct, 7)} | ${pad(o.payoff, 6)}`)
  }
  log('')
  const years = [...new Set(Object.values(r.variants).flatMap((v) => Object.keys(v.byYear)))].sort()
  log('[연도별] 칸 = 평균(총)% / 그해 곡선 상위5(0.25% 차감) 누적% · 건수 적은 해(첫·끝 해)는 부분 연도')
  log(`변형 | ${years.map((y) => pad(y, 20)).join(' | ')}`)
  for (const [k, v] of Object.entries(r.variants)) {
    if (!v.exitNextOpen.n) continue
    log(`  ${k}  | ${years.map((y) => {
      const x = v.byYear[y]
      return pad(x?.n ? `${x.meanGross} / ${x.portfolioTop25bp.totalPct}%` : '-', 20)
    }).join(' | ')}`)
  }
  log('')
  log('[국면별] 코스피 t 종가가 20일선 위/아래 — 칸 = 건수 · 승률% · 평균(총)%')
  log('변형 |              20일선 위 |             20일선 아래')
  for (const [k, v] of Object.entries(r.variants)) {
    if (!v.exitNextOpen.n) continue
    const f = (x) => pad(x.n ? `${x.n} · ${x.winRate} · ${x.meanGross}` : '-', 22)
    log(`  ${k}  | ${f(v.byKospiTrend.up)} | ${f(v.byKospiTrend.down)}`)
  }
  log('')
  const e = r.etf
  if (e.error) log(`[R 지수 ETF] 건너뜀 — ${e.error}`)
  else {
    log(`[R 지수 ETF ${e.code} KODEX 200] 왕복 비용 가정 0.05%·0.15%(ETF 매도 거래세 면제) · 분배금 미반영`)
    log('라인      |  건수 | 승률% | 평균(총)% | 순0.05% | 순0.15% | 최악% | ≤−3%(%) | 곡선0.05% 누적/MDD | 곡선0.15% 누적/MDD')
    for (const [k, label] of [['R', '오버나잇'], ['Rup', '오버나잇(20일선↑)'], ['intraday', '대조:장중']]) {
      const x = e[k]
      if (!x.n) continue
      log(`  ${label.padEnd(12)} | ${pad(x.n, 5)} | ${pad(x.winRate, 5)} | ${pad(x.meanGross, 8)} | ${pad(x.meanNet5bp, 7)} | ${pad(x.meanNet15bp, 7)} | ${pad(x.worst, 5)} | ${pad(x.le3pct, 7)} | ${pad(`${x.curve['5bp'].totalPct}% / ${x.curve['5bp'].mddPct}%`, 18)} | ${pad(`${x.curve['15bp'].totalPct}% / ${x.curve['15bp'].mddPct}%`, 18)}`)
    }
    log(`  ${'단순 보유'.padEnd(12)} | 같은 구간 종가→종가 · 비용 0 → 누적 ${e.hold.totalPct}% / MDD ${e.hold.mddPct}%`)
    log('  연도별 누적% — 오버나잇(0.05%) / 오버나잇(0.15%) / 단순 보유')
    for (const [y, x] of Object.entries(e.byYear)) log(`    ${y} (${x.n}일): ${x.R5bp}% / ${x.R15bp}% / ${x.hold}%`)
  }
  log('')
  log('※ 미래 참조(확정 일봉 판정)·동시호가 슬리피지 0 가정 — 실제보다 좋게 나올 수 있다. 투자 자문 아님.')
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = (name) => {
    const i = process.argv.indexOf(name)
    return i > 0 ? process.argv[i + 1] : null
  }
  const tag = arg('--tag')
  const peers = await loadPeerMaps()
  const r = run({ loadFrom: arg('--load-from'), from: arg('--from'), to: arg('--to'), top: Number(arg('--top') ?? 5), peers })
  print(r)
  const out = join(BT_DIR, `close-bet${tag ? `-${tag}` : ''}.json`)
  writeFileSync(out, `${JSON.stringify(r, null, 2)}\n`)
  process.stdout.write(`→ ${out}\n`)
}
