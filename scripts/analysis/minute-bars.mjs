/**
 * KIS 과거 1분봉(백테스트 폴더 `minute/`) → 시뮬레이터용 장중 판정 (분석 전용 · 2026-11-09)
 *
 * 가격 축 정합: 분봉은 KIS 수정주가일 수 있고 KRX 일봉은 비수정이다 — 일봉 고가/분봉 고가 비율로
 * 분봉을 일봉 축에 맞춘다(저가 비율이 1% 넘게 어긋나면 그 날은 버리고 일봉 근사로 간다 · 지어내지 않는다).
 * 체결·청산 규칙은 dn-account-sim 일봉 규칙과 같다 — 차이는 **순서를 분 단위로 안다**는 것뿐.
 * 진입은 09:03 봉부터(2단계 계획이 실리는 시각 · 운영 09:03 트리거).
 * 면책: 분석 도구이며 투자 자문이 아니다.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const ENTRY_FROM = '090300'

/** dir → (ticker, day, dailyBar) => [{t,o,h,l,c}] | null (메모) */
export function minuteSource(dir) {
  const memo = new Map()
  const stats = { used: 0, scaled: 0, rejected: 0, missing: 0, empty: 0 }
  const get = (ticker, day, d) => {
    const key = `${ticker}|${day}`
    if (memo.has(key)) return memo.get(key)
    let out = null
    const f = join(dir, ticker, `${day}.json`)
    if (!existsSync(f)) stats.missing++
    else {
      const bars = JSON.parse(readFileSync(f, 'utf8')).bars ?? []
      if (!bars.length) stats.empty++
      else {
        const mh = Math.max(...bars.map((x) => x[2]))
        const ml = Math.min(...bars.map((x) => x[3]))
        const r = d.high / mh
        if (!(r > 0) || Math.abs(d.low / ml - r) > 0.01 * r) stats.rejected++
        else {
          if (Math.abs(r - 1) > 0.002) stats.scaled++
          stats.used++
          // v = 원 거래량(GL 진입 필터의 VWAP 전용 · 가격 비율 판정이라 축 보정 r 과 무관)
          out = bars.map(([t, o, h, l, c, v]) => ({ t, o: o * r, h: h * r, l: l * r, c: c * r, v }))
        }
      }
    }
    memo.set(key, out)
    return out
  }
  get.stats = stats
  return get
}

/** 분봉 진입 — fillOf(일봉)와 같은 조건을 09:03 이후 첫 분봉에서 찾는다 → { fill, k } | null */
export function minuteFill(c, mb, trig) {
  const e = c.entry
  const ref = e.splits[0].price
  const t = Number.isFinite(trig) ? trig : e.triggerPrice
  let touched = false
  for (let k = 0; k < mb.length; k++) {
    const b = mb[k]
    if (b.t < ENTRY_FROM) continue
    if (e.mode === 'LIMIT_ON_DIP') {
      if (b.l <= ref && b.h >= e.minPrice) return { fill: ref, k }
    } else {
      if (b.h >= t) touched = true
      if (touched && b.l <= ref) return { fill: ref, k }
    }
  }
  return null
}

/** 분봉 장중 판정 — 손절 우선(같은 분 = 손절) · 1차 익절 절반 → 트레일링(전 분까지 최고가) · 2차 익절 나머지. */
export function walkMinutes(p, mb, from, sell) {
  for (let k = from; k < mb.length && p.qty > 0; k++) {
    const b = mb[k]
    const level = p.active ? Math.max(p.stop, p.peak * (1 - p.trail)) : p.stop
    if (b.o <= level) {
      sell(p.qty, b.o)
      break
    }
    if (b.l <= level) {
      sell(p.qty, level)
      break
    }
    if (!p.tp1Filled && b.h >= p.T1) {
      sell(p.qty > 1 ? Math.floor(p.qty / 2) : p.qty, Math.max(b.o, p.T1))
      p.tp1Filled = true
      if (!p.active) (p.active = true), (p.peak = p.T1)
    }
    if (p.qty > 0 && p.tp1Filled && b.h >= p.T2) {
      sell(p.qty, Math.max(b.o, p.T2))
      break
    }
    if (p.active) p.peak = Math.max(p.peak, b.h)
  }
}
