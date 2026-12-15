#!/usr/bin/env node
/**
 * 후보 GB(분석 전용 · 2026-12-15) — 첫 1분봉 구간 + 3회 저항 + 속임수 되돌림 단타 규칙의 분봉 검증
 * (사용자 요청: 유튜브 "보조지표 하나도 안 보고 2분 만에 익절" — Rajan Dhall 5단계 · 롱 전용으로 규칙화)
 *
 *     node scripts/analysis/gb-first-candle-scalp.mjs            # 본 실행(백테스트 폴더 minute/ 전부)
 *     node scripts/analysis/gb-first-candle-scalp.mjs --selftest # 합성 분봉으로 규칙 기계 검증(실데이터 0)
 *
 * ── 이 파일의 계약 ─────────────────────────────────────────────────────────
 *  1. 매매 경로가 아니다 — engine/·build-plan·daemon 어디서도 import 하지 않는다 · 전략 키를 만들지 않는다.
 *     (⑤ 의 시가 범위 돌파 적용 제외 결정은 그대로다 — 이 파일은 사용자 지시 2026-12-15 의 **검증**뿐이다.)
 *  2. `test-gate` 에 등록하지 않는다(백테스트 폴더는 환경 데이터다) · KIS·LLM 호출 0 · state/ 무접촉.
 *  3. 규칙은 백로그 3-51 `GB` 사전 고정 그대로다 — 결과를 본 뒤 바꾸지 않는다.
 * ──────────────────────────────────────────────────────────────────────────
 *
 * 규칙(종목·날짜 하루 1회 · 롱 전용 — 운영규칙 4 현물):
 *  ① 구간 = 09:00 봉 고가 H0·저가 L0 · 중간 M = floorToTick((H0+L0)/2) · 손절 S = L0 − 1호가 · 목표 T = ceilToTick(M + 1.7×(M−S)).
 *  ② 방향 = 09:01 이후 종가 > H0 인 첫 봉(시장이 위로 정한다).
 *  ③ 저항 = 그 뒤 최고가 R 에 고가가 R×(1−0.15%) 이상 닿은 봉이 **떨어진 3회** 이상(사이에 R×(1−0.15%) 미만 봉이 있어야 새 회) ·
 *     고가가 R×(1+0.15%) 를 넘으면 새 R 로 다시 1회부터.
 *  ④ 속임수 되돌림 = 3번째 닿음 봉 다음 봉부터 **2봉 이상** 지나서 저가 ≤ M 인 첫 봉에서 매수(지정가 M · 시가가 M 아래면 시가) ·
 *     그 사이 새 R 이 생기면 ③ 으로 돌아간다 · 시가 ≤ S 면 진입하지 않는다 · 진입 봉 시각 ≤ 14:30.
 *  ⑤ 청산 = 손절 우선(같은 봉 손절·목표 = 손절) · 진입 봉은 손절만 본다(목표는 다음 봉부터 — 순서를 모른다) ·
 *     시가가 S 이하면 시가 · 시가가 T 이상이면 시가 · 15:19 봉 종가에 시간 청산.
 *  비용 = 수수료 0.0140527%×2 + 매도세(2025 0.15 · 2026 0.20) + 슬리피지 0.05%×2.
 * 면책: 분석 도구이며 투자 자문이 아니다. 과거 재현은 미래 성과를 보장하지 않는다.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { ceilToTick, floorToTick, tickSize } from '../../engine/pricing.mjs'

const TOL = 0.0015
const TOUCHES = 3
const FAIL_BARS = 2
const RR = 1.7
const ENTRY_LAST = '143000'
const EXIT_AT = '151900'
const FEE = 0.0140527
const SLIP = 0.05
const sellTax = (day) => (day >= '20260101' ? 0.2 : 0.15)
const costOf = (day) => (2 * FEE + sellTax(day) + 2 * SLIP) / 100

/** bars = [{t,o,h,l,c}] (09:00 부터 정렬) · needTouches = 0 이면 ③ 생략(참고 변형) → 거래 | null */
export function tradeOf(bars, needTouches = TOUCHES) {
  if (!bars.length || bars[0].t !== '090000') return null
  const { h: H0, l: L0 } = bars[0]
  if (!(H0 > L0)) return null
  const M = floorToTick((H0 + L0) / 2)
  const S = L0 - tickSize(L0)
  if (!(M > S)) return null
  const T = ceilToTick(M + RR * (M - S))
  let k = 1
  while (k < bars.length && !(bars[k].c > H0)) k++
  if (k >= bars.length) return null
  let R = -Infinity, touches = 0, away = true, k3 = needTouches === 0 ? k : -1
  for (let i = k; i < bars.length && bars[i].t <= ENTRY_LAST; i++) {
    const b = bars[i]
    if (needTouches > 0) {
      if (b.h > R * (1 + TOL)) (R = b.h), (touches = 1), (away = false), (k3 = -1)
      else if (b.h >= R * (1 - TOL)) {
        if (away) touches++, (away = false)
        if (touches >= needTouches && k3 < 0) k3 = i
      } else away = true
      if (k3 < 0 || i === k3) continue
    }
    if (i < k3 + FAIL_BARS) continue
    if (b.l > M) continue
    if (b.o <= S) return null
    const fill = Math.min(b.o, M)
    return exitOf(bars, i, fill, S, T)
  }
  return null
}

function exitOf(bars, ke, fill, S, T) {
  const e = bars[ke]
  if (e.l <= S) return { entryT: e.t, fill, exit: S, why: 'STOP', exitT: e.t }
  for (let i = ke + 1; i < bars.length; i++) {
    const b = bars[i]
    if (b.o <= S) return { entryT: e.t, fill, exit: b.o, why: 'STOP', exitT: b.t }
    if (b.l <= S) return { entryT: e.t, fill, exit: S, why: 'STOP', exitT: b.t }
    if (b.o >= T) return { entryT: e.t, fill, exit: b.o, why: 'TARGET', exitT: b.t }
    if (b.h >= T) return { entryT: e.t, fill, exit: T, why: 'TARGET', exitT: b.t }
    if (b.t >= EXIT_AT) return { entryT: e.t, fill, exit: b.c, why: 'TIME', exitT: b.t }
  }
  const last = bars.at(-1)
  return { entryT: e.t, fill, exit: last.c, why: 'TIME', exitT: last.t }
}

const stat = (xs) => {
  const n = xs.length
  if (!n) return { n: 0, mean: null, win: null, t: null }
  const mean = xs.reduce((a, b) => a + b, 0) / n
  const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, n - 1))
  return { n, mean, win: xs.filter((x) => x > 0).length / n, t: sd > 0 ? (mean / sd) * Math.sqrt(n) : null }
}

function selftest() {
  const bar = (t, o, h, l, c) => ({ t, o, h, l, c })
  // 09:00 구간 10000~10100 · M=10050 · S=9990 · T=ceil(10050+1.7×60)=10152 → 10160(호가 10)?  10152 → ceil 10160
  const base = [bar('090000', 10000, 10100, 10000, 10050), bar('090100', 10060, 10150, 10050, 10140)]
  const touch = (t) => bar(t, 10180, 10200, 10170, 10180)
  const dip = (t) => bar(t, 10150, 10160, 10120, 10130)
  const day = [...base, touch('090200'), dip('090300'), touch('090400'), dip('090500'), touch('090600'), dip('090700'), dip('090800'), bar('090900', 10100, 10110, 10040, 10060), bar('091000', 10070, 10170, 10060, 10160)]
  const r = tradeOf(day)
  const ok1 = r && r.entryT === '090900' && r.fill === 10050 && r.why === 'TARGET' && r.exit === 10160
  // 1봉 되돌림(3번째 닿음 바로 다음 봉이 M 터치)은 진입 안 함 — 2봉째부터
  const fast = [...base, touch('090200'), dip('090300'), touch('090400'), dip('090500'), touch('090600'), bar('090700', 10100, 10110, 10040, 10060), bar('090800', 10060, 10070, 9900, 9950)]
  const r2 = tradeOf(fast)
  const ok2 = r2 && r2.entryT === '090800' && r2.why === 'STOP' && r2.exit === 9990
  // 닿음 2회뿐이면 진입 없음
  const two = [...base, touch('090200'), dip('090300'), touch('090400'), dip('090500'), dip('090600'), bar('090700', 10100, 10110, 10040, 10060)]
  const ok3 = tradeOf(two) === null && tradeOf(two, 0)?.entryT === '090700'
  console.log(`selftest ${ok1 && ok2 && ok3 ? 'OK' : 'FAIL'}`, JSON.stringify({ r, r2, ok3 }))
  process.exit(ok1 && ok2 && ok3 ? 0 : 1)
}

async function main() {
  if (process.argv.includes('--selftest')) return selftest()
  const { BT_MINUTE } = await import('./bt-paths.mjs')
  if (!existsSync(BT_MINUTE)) throw new Error(`분봉 폴더 없음: ${BT_MINUTE}`)
  const out = { main: [], ref: [] }
  let days = 0, skipped = 0
  for (const tk of readdirSync(BT_MINUTE)) {
    for (const f of readdirSync(join(BT_MINUTE, tk))) {
      const day = f.slice(0, 8)
      const raw = JSON.parse(readFileSync(join(BT_MINUTE, tk, f), 'utf8')).bars ?? []
      const bars = raw.map(([t, o, h, l, c]) => ({ t, o, h, l, c })).filter((b) => b.t >= '090000' && b.t <= '152000').sort((a, b) => (a.t < b.t ? -1 : 1))
      if (bars.length < 300 || bars[0].t !== '090000') {
        skipped++
        continue
      }
      days++
      for (const [k, need] of [['main', TOUCHES], ['ref', 0]]) {
        const r = tradeOf(bars, need)
        if (r) out[k].push({ tk, day, ...r, gross: r.exit / r.fill - 1, net: r.exit / r.fill - 1 - costOf(day) })
      }
    }
  }
  const pct = (x) => (x === null ? null : +(x * 100).toFixed(3))
  const show = (name, xs) => {
    const s = stat(xs.map((x) => x.net)), g = stat(xs.map((x) => x.gross))
    const by = (p) => stat(xs.filter(p).map((x) => x.net))
    const y25 = by((x) => x.day < '20260101'), y26 = by((x) => x.day >= '20260101')
    const why = Object.fromEntries(['STOP', 'TARGET', 'TIME'].map((w) => [w, xs.filter((x) => x.why === w).length]))
    console.log(`${name}: n ${s.n} · 순 평균 ${pct(s.mean)}% · t ${s.t?.toFixed(2)} · 승률 ${pct(s.win)}% · 총(비용 전) 평균 ${pct(g.mean)}% | 2025 n ${y25.n} 순 ${pct(y25.mean)}% | 2026 n ${y26.n} 순 ${pct(y26.mean)}% | 청산 ${JSON.stringify(why)}`)
  }
  console.log(`분봉 종목·일 ${days} (건너뜀 ${skipped})`)
  show('본 규칙(3회 저항)', out.main)
  show('참고(저항 생략)', out.ref)
  console.log('면책: 분석 도구이며 투자 자문이 아니다. 과거 재현은 미래 성과를 보장하지 않는다.')
}

main().catch((e) => {
  console.error(`❌ ${e.message}`)
  process.exit(1)
})
