#!/usr/bin/env node
/**
 * 종가매매(종가배팅) 2단계 — 1분봉 백테스트: 장 막판 분할 매수 × 익일 장초반 매도 (분석 전용 · 2026-11-30 사용자 요청)
 *
 *   ① 대상 뽑기 (호출 0): 1단계(`close-bet.mjs`)와 같은 판정으로 변형 하나의 일별 포트폴리오 종목을 뽑는다
 *     node scripts/analysis/close-bet-minute.mjs --targets [--variant D] [--top 5] [--from 20251201] [--load-from 20231101] [--to …]
 *       → <BT_DIR>/close-bet-minute-targets.json · 예상 KIS 호출 수를 찍는다(대상 1건 = 2호출)
 *       --from 기본 = 오늘 − 360일 (KIS 일별분봉 조회 깊이 ≈ 1년 · kis-minute.mjs 실측)
 *   ② 분봉 받기 (KIS 호출 · 데몬이 꺼져 있을 때만 · 0.8건/초 → 2,500호출 ≈ 52분):
 *     node --env-file=.env scripts/analysis/close-bet-minute.mjs --fetch [--limit N]
 *       대상마다 t 일 15:30 이전 120봉(13:31~15:30) + t+1 일 10:00 이전 봉(09:00~10:00) — 2호출. 이미 받은 파일은 건너뛴다(이어 받기).
 *   ③ 집계 (호출 0):
 *     node scripts/analysis/close-bet-minute.mjs --run [--tag x]   → <BT_DIR>/close-bet-minute[-tag].json
 *
 * 진입(t 일 · 분봉은 1단계와 같은 KRX 일봉 축에 맞춘다):
 *   E0 종가         KRX 종가 1회 매수(1단계와 같은 기준선)
 *   E1 분할15:00    15:00~15:19 매 분 종가로 균등 분할(20회) 평균가
 *   E2 분할14:30    14:30~15:19 매 분 종가로 균등 분할(50회) 평균가
 *   E3 수급분할     14:30~15:19 중 "분 거래량 ≥ 13:31~14:29 분당 평균 × 1.5 이고 양봉" 인 분에서만 분할 · 그런 분이 0 이면 진입 안 함
 *   E4 수급확인종가 14:30~15:19 분당 거래량 ≥ 13:31~14:29 분당 평균 × 1.5 이고 그 구간 종가 > 시작가일 때만 KRX 종가 매수
 *   E5 15:19재판정  대상 변형의 조건을 **15:19 가격으로 다시 판정**해 통과하면 15:19 분 종가에 매수(2026-12-01 추가 · 미래 참조 축소)
 *                   다시 계산하는 것: 등락률(15:19 가격 ÷ 전일 종가) · 종가 위치 · 윗꼬리 · 20일 신고가 · 상한가 여부 — 시가 = KRX 시가
 *                   15:19 까지 고가·저가 = KRX 일 고가(저가)가 분봉 13:31~15:30 범위 밖이면 그 값(13:31 전에 나왔다) · 아니면 분봉 13:31~15:19 최고(최저)
 *                     (13:31 전 고점이 동시호가 고점보다 낮았던 날은 고가를 낮게 잡는다 — 윗꼬리가 작아져 덜 통과하는 쪽 · 지어내지 않는다)
 *                   그대로 두는 것(일봉 확정값): 거래대금 상위 여부 · 거래량 배수 · 20일 변동성 · 대형주 · 20일선 · 코스피 20일선(가벼운 미래 참조 잔존)
 *                   ⚠️ 종가 판정으로 뽑힌 대상 안에서만 재판정한다 — 15:19 에는 통과했지만 종가에서 빠진 종목은 못 본다(전 종목 분봉 필요)
 *   E6 상한가풀림   상한가 마감 대상(L1·L2 등 isLimit)만 · 15:19 분 종가 < 그날 고가(= 상한가) × (1 − 0.05%) 일 때 15:19 가격 매수
 *                   (2026-12-01 추가 · 사전 고정) — 상한가로 잠겨 매수 잔량만 쌓인 날은 실제로 체결되기 어렵다(역선택).
 *                   15:19 에 풀려 있어 매도 물량이 있던 날만 사서, L1·L2 의 수익이 체결 가능한 거래에서도 남는지 본다.
 *                   상한가 아닌 대상은 해당 없음(null).
 * 청산(t+1 일):
 *   X0 시가 · X1 09:05 · X2 09:15 · X3 09:30 · X4 10:00 (그 시각까지 마지막 분 종가)
 *   X5 트레일링1%   시가부터 최고가 대비 −1% 이탈 시 매도(분 시가가 이미 아래면 그 시가) · 10:00 강제
 *   X6 갭손절+트레일 시가 < 진입가면 시가 즉시 매도 · 아니면 X5
 *   ⛔ 임계(1.5배·1%·시각)는 사전 고정이다 — 결과를 보고 고치지 마라. 바꾸려면 새 변형을 추가하고 둘 다 남긴다.
 *
 * 알려진 한계:
 *   - 분봉 축 정합: t 일 = KRX 종가 / 마지막 분 종가, t+1 = KRX 시가 / 첫 분 시가 비율로 맞춘다 · 2% 넘게 어긋나면 그 건은 버린다(지어내지 않는다).
 *   - 대상 선정은 1단계와 같은 **확정 일봉** 판정(가벼운 미래 참조) — 분할 매수 진입도 그 판정 위에 얹혀 있다.
 *   - 분할 매수는 분 종가 체결 가정(호가·슬리피지 0) · 매도도 분 종가/시가 체결 가정.
 *   - 비용: 왕복 0.25%·0.35%(1단계와 같은 값). 분할 횟수만큼의 최소 수수료 등은 반영하지 않는다.
 *
 * ── 계약 (minute-fetch·close-bet 과 같은 결) ───────────────────────────────
 *  1. 매매 경로가 아니다(엔진은 KIS 인증·limiter·pid 판독만 import · --fetch 에서만) · 2. `test-gate` 미등록
 *  3. `state/` 쓰기 0 — 산출물은 백테스트 폴더의 JSON 과 `minute-cb/` 뿐
 *     (⛔ `minute/` 에 쓰지 마라 — 부분 하루 파일이라 minute-fetch 가 "이미 받음" 으로 오인하고 minuteSource 가 축 정합에서 버린다)
 *  4. **데몬이 살아 있으면 --fetch 는 돌지 않는다**(limiter 는 프로세스 단위 — 겹치면 손절 감시 시세가 EGW00201 로 밀린다)
 *  5. ⛔ 요청 URL·헤더를 로그에 싣지 않는다(앱키 · kis-minute.mjs 가 소유) · 6. ⛔ 원천·산출물 커밋 금지(백테스트 폴더는 gitignore)
 * ──────────────────────────────────────────────────────────────────────────
 * 면책: 분석 도구이며 투자 자문이 아니다. 과거 재현은 미래 성과를 보장하지 않는다.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { BT_DIR } from './bt-paths.mjs'
import { COSTS, LIMIT_UP, VARIANTS, loadPeerMaps, run as runDaily } from './close-bet.mjs'
const RE_EPS = 0.001 // 축 정합 반올림 여유(분봉은 KRX 축으로 비율 보정됨)
const UNLOCK_EPS = 0.0005 // 상한가 풀림 판정 여유(호가 1틱 미만 반올림)

export const CB_MINUTE = join(BT_DIR, 'minute-cb')
const TARGETS_FILE = join(BT_DIR, 'close-bet-minute-targets.json')
export const HOUR_T = '153000' // t 일: 15:30 이전 120봉 = 13:31~15:30
export const HOUR_N = '100000' // t+1 일: 10:00 이전 = 09:00~10:00
const SCALE_TOL = 0.02
const FLOW_X = 1.5
const TRAIL = 0.01
const log = (s) => process.stdout.write(`${s}\n`)
const fileOf = (ticker, day, hour) => join(CB_MINUTE, ticker, `${day}-${hour}.json`)
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length

// ── 판정 (순수 함수 · 분봉 [{t,o,h,l,c,v}] 은 일봉 축으로 맞춘 뒤) ──────────────
const inWin = (bars, from, to) => bars.filter((b) => b.t >= from && b.t <= to)

/** E5 — 대상 변형 조건을 15:19 가격으로 재판정 → 15:19 가격 | null. 대상에 특징량(f)이 없으면(옛 targets 파일) undefined. */
export function rejudge1519(mb, p, variant) {
  if (!p.f || !(p.prevClose > 0) || !(p.open > 0) || !VARIANTS[variant]) return undefined
  const upto = inWin(mb, '133100', '151959')
  if (!upto.length) return null
  const px = upto.at(-1).c
  const all = inWin(mb, '133100', '153000')
  const mHiAll = Math.max(...all.map((b) => b.h))
  const mLoAll = Math.min(...all.map((b) => b.l))
  const hi = p.high > mHiAll * (1 + RE_EPS) ? p.high : Math.max(...upto.map((b) => b.h))
  const lo = p.low < mLoAll * (1 - RE_EPS) ? p.low : Math.min(...upto.map((b) => b.l))
  const H = Math.max(hi, p.open, px)
  const L = Math.min(lo, p.open, px)
  const range = H - L
  const f = {
    ...p.f,
    chg: px / p.prevClose - 1,
    closeLoc: range > 0 ? (px - L) / range : null,
    upperWick: range > 0 ? (H - Math.max(p.open, px)) / range : null,
    newHigh20: Number.isFinite(p.f.hi20) ? px > p.f.hi20 : p.f.newHigh20,
    isLimit: px / p.prevClose - 1 >= LIMIT_UP && px >= H * (1 - RE_EPS), // 15:19 에 상한가였나(L 변형)
  }
  return VARIANTS[variant](f) ? px : null
}

/** E6 — 상한가 마감 대상이 15:19 에 상한가 아래(풀림)였으면 15:19 가격 · 잠겨 있었으면 null · 상한가 대상 아님 = null. */
export function unlocked1519(mb, p) {
  if (!p.f?.isLimit || !(p.high > 0)) return null
  const upto = inWin(mb, '133100', '151959')
  if (!upto.length) return null
  const px = upto.at(-1).c
  return px < p.high * (1 - UNLOCK_EPS) ? px : null
}

/** t 일 분봉 + KRX 종가 → 진입가 맵 { E0..E6: price | null } */
export function entries(mb, close, p = {}, variant = null) {
  const pre = inWin(mb, '133100', '142959')
  const late = inWin(mb, '143000', '151959')
  const last20 = inWin(mb, '150000', '151959')
  const preV = pre.length ? mean(pre.map((b) => b.v)) : null
  const flowBars = preV > 0 ? late.filter((b) => b.v >= preV * FLOW_X && b.c >= b.o) : []
  const lateV = late.length ? mean(late.map((b) => b.v)) : null
  const flowOk = preV > 0 && late.length > 0 && lateV >= preV * FLOW_X && late.at(-1).c > late[0].o
  return {
    E0: close,
    E1: last20.length ? mean(last20.map((b) => b.c)) : null,
    E2: late.length ? mean(late.map((b) => b.c)) : null,
    E3: flowBars.length ? mean(flowBars.map((b) => b.c)) : null,
    E4: flowOk ? close : null,
    E5: rejudge1519(mb, p, variant),
    E6: unlocked1519(mb, p),
  }
}

const closeAt = (mb, hhmmss) => {
  const xs = mb.filter((b) => b.t <= hhmmss)
  return xs.length ? xs.at(-1).c : null
}

/** 트레일링 — 시가부터 최고가 대비 TRAIL 이탈(같은 분 시가가 이미 아래 = 그 시가) · 10:00 강제. */
export function trailExit(mb) {
  const bars = inWin(mb, '090000', '100000')
  if (!bars.length) return null
  let peak = bars[0].o
  for (const b of bars) {
    const level = peak * (1 - TRAIL)
    if (b.o <= level) return b.o
    if (b.l <= level) return level
    peak = Math.max(peak, b.h)
  }
  return bars.at(-1).c
}

/** t+1 일 분봉 + KRX 시가 + 진입가 → 청산가 맵 { X0..X6 } */
export function exits(mb, open, entry) {
  const tr = trailExit(mb)
  return {
    X0: open,
    X1: closeAt(mb, '090500'),
    X2: closeAt(mb, '091500'),
    X3: closeAt(mb, '093000'),
    X4: closeAt(mb, '100000'),
    X5: tr,
    X6: open < entry ? open : tr,
  }
}

/** 파일 → 축 정합된 분봉 | null. ref = 맞출 KRX 가격, pick = 분봉에서 비교할 값. */
function loadScaled(file, ref, pick) {
  if (!existsSync(file)) return { err: 'missing' }
  const raw = JSON.parse(readFileSync(file, 'utf8')).bars ?? []
  if (!raw.length) return { err: 'empty' }
  const bars = raw.map(([t, o, h, l, c, v]) => ({ t, o, h, l, c, v: v ?? 0 })).sort((a, b) => a.t.localeCompare(b.t))
  const r = ref / pick(bars)
  if (!(r > 0) || Math.abs(r - 1) > SCALE_TOL) return { err: 'scale' }
  return { bars: bars.map((b) => ({ ...b, o: b.o * r, h: b.h * r, l: b.l * r, c: b.c * r })) }
}

function summarize(rets) {
  const n = rets.length
  if (!n) return { n: 0 }
  const m = mean(rets)
  const pct = (x) => Number((x * 100).toFixed(3))
  const out = { n, winRate: pct(rets.filter((r) => r > 0).length / n), meanGross: pct(m) }
  for (const c of COSTS) out[`meanNet${c * 1e4}bp`] = pct(m - c)
  return out
}

// ── 모드 ──────────────────────────────────────────────────────────────────────
async function makeTargets({ variant, top, from, loadFrom, to }) {
  if (!VARIANTS[variant]) throw new Error(`알 수 없는 변형: ${variant} (가능: ${Object.keys(VARIANTS).join(',')})`)
  const r = runDaily({ loadFrom, from, to, top, collect: variant, peers: await loadPeerMaps() })
  const out = { variant, top, from, to, createdAt: new Date().toISOString(), targets: r.picks }
  writeFileSync(TARGETS_FILE, `${JSON.stringify(out, null, 2)}\n`)
  const todo = r.picks.filter((p) => !existsSync(fileOf(p.ticker, p.day, HOUR_T)) || !existsSync(fileOf(p.ticker, p.next, HOUR_N))).length
  log(`[targets] 변형 ${variant} · 일 ${top}종목 · ${from}~ → ${r.picks.length}건 (아직 안 받은 것 ${todo}건)`)
  log(`  예상 KIS 호출 ≤ ${todo * 2} · 0.8건/초 기준 약 ${Math.ceil((todo * 2 * 1.25) / 60)}분 — 데몬이 꺼진 시간(장후·주말)에만 --fetch`)
  log(`→ ${TARGETS_FILE}`)
}

async function fetchAll({ limit }) {
  const { runningDaemonPid } = await import('../../engine/daemonPid.mjs')
  const pid = runningDaemonPid()
  if (pid) {
    process.stderr.write(`⛔ 데몬이 실행 중이다(pid ${pid}) — KIS 호출 한도를 나눠 쓰면 손절 감시가 밀린다. 데몬을 멈춘 뒤(장후·주말) 다시 돌려라.\n`)
    process.exit(1)
  }
  const { getToken, kisConfig } = await import('../../engine/kis/auth.mjs')
  const { TR_ID, fetchChunk } = await import('./kis-minute.mjs')
  const kis = kisConfig()
  const token = await getToken(kis)
  const { targets } = JSON.parse(readFileSync(TARGETS_FILE, 'utf8'))
  const jobs = []
  const seen = new Set()
  for (const p of targets) {
    for (const [day, hour] of [[p.day, HOUR_T], [p.next, HOUR_N]]) {
      const k = `${p.ticker}|${day}|${hour}`
      if (seen.has(k) || existsSync(fileOf(p.ticker, day, hour))) continue
      seen.add(k)
      jobs.push({ ticker: p.ticker, day, hour })
    }
  }
  const queue = Number.isInteger(limit) && limit > 0 ? jobs.slice(0, limit) : jobs
  log(`[fetch] 모드 ${process.env.TRADING_MODE ?? 'paper'} · 호출 대상 ${queue.length}/${jobs.length} · 출력 ${CB_MINUTE}`)
  let done = 0, empty = 0, failed = 0, consecutiveFail = 0
  for (const j of queue) {
    let r = await fetchChunk(kis, token, j.ticker, j.day, j.hour)
    for (let a = 1; !r.ok && /EGW00201/.test(r.err) && a <= 3; a++) {
      await new Promise((res) => setTimeout(res, 1000 * 2 ** a))
      r = await fetchChunk(kis, token, j.ticker, j.day, j.hour)
    }
    if (!r.ok) {
      failed++
      consecutiveFail++
      log(`  ✗ ${j.ticker} ${j.day} ${j.hour}: ${r.err}`)
      if (consecutiveFail >= 5) {
        log('⛔ 연속 5건 실패 — 중단한다(한도·인증 문제일 수 있다). 받은 파일은 남고 재실행 = 이어 받기.')
        break
      }
      continue
    }
    consecutiveFail = 0
    mkdirSync(join(CB_MINUTE, j.ticker), { recursive: true })
    // 0봉도 기록한다(조회 범위 밖 = 재시도 무의미)
    writeFileSync(fileOf(j.ticker, j.day, j.hour), JSON.stringify({ ticker: j.ticker, day: j.day, hour: j.hour, tr: TR_ID, fetchedAt: new Date().toISOString(), fields: ['hhmmss', 'open', 'high', 'low', 'close', 'volume'], bars: r.bars }))
    if (!r.bars.length) empty++
    done++
    if (done % 50 === 0) log(`  … ${done}/${queue.length} · 0봉 ${empty} · 실패 ${failed}`)
  }
  log(`[fetch] 완료 ${done} · 0봉 ${empty} · 실패 ${failed}`)
}

export const ENTRY_KEYS = ['E0', 'E1', 'E2', 'E3', 'E4', 'E5', 'E6']
export function analyze({ targets, variant }) {
  const E = ENTRY_KEYS
  const X = ['X0', 'X1', 'X2', 'X3', 'X4', 'X5', 'X6']
  const stats = { targets: targets.length, used: 0, missing: 0, empty: 0, scale: 0, noFeat: 0, limitTargets: 0 }
  const rets = Object.fromEntries(E.flatMap((e) => X.map((x) => [`${e}|${x}`, []])))
  const daily = Object.fromEntries(Object.keys(rets).map((k) => [k, new Map()]))
  const noEntry = Object.fromEntries(E.map((e) => [e, 0]))
  for (const p of targets) {
    const a = loadScaled(fileOf(p.ticker, p.day, HOUR_T), p.close, (bs) => bs.at(-1).c)
    const b = loadScaled(fileOf(p.ticker, p.next, HOUR_N), p.nextOpen, (bs) => bs[0].o)
    const err = a.err ?? b.err
    if (err) {
      stats[err]++
      continue
    }
    stats.used++
    const en = entries(a.bars, p.close, p, variant)
    if (en.E5 === undefined) stats.noFeat++
    if (p.f?.isLimit) stats.limitTargets++
    for (const e of E) {
      const px = en[e]
      if (!(px > 0)) {
        noEntry[e]++
        continue
      }
      const ex = exits(b.bars, p.nextOpen, px)
      for (const x of X) {
        if (!(ex[x] > 0)) continue
        const r = ex[x] / px - 1
        rets[`${e}|${x}`].push(r)
        const m = daily[`${e}|${x}`]
        m.set(p.day, [...(m.get(p.day) ?? []), r])
      }
    }
  }
  const matrix = {}
  for (const [k, rs] of Object.entries(rets)) {
    let eq = 1, peak = 1, mdd = 0
    for (const [, dayRets] of [...daily[k]].sort((x, y) => x[0].localeCompare(y[0]))) {
      eq *= 1 + mean(dayRets) - COSTS[0]
      peak = Math.max(peak, eq)
      mdd = Math.min(mdd, eq / peak - 1)
    }
    matrix[k] = { ...summarize(rs), curve25bp: { totalPct: Number(((eq - 1) * 100).toFixed(2)), mddPct: Number((mdd * 100).toFixed(2)) } }
  }
  return { stats, noEntry, matrix }
}

function print(res, meta) {
  const { stats, noEntry, matrix } = res
  log(`대상 ${stats.targets} (변형 ${meta.variant} · 일 ${meta.top}종목) · 사용 ${stats.used} · 파일 없음 ${stats.missing} · 0봉 ${stats.empty} · 축 불일치 ${stats.scale}`)
  log(`진입 안 함: ${Object.entries(noEntry).map(([e, n]) => `${e} ${n}`).join(' · ')}`)
  const limitN = stats.limitTargets ?? 0
  if (limitN) log(`상한가 마감 대상 ${limitN}건 중 15:19 풀림(E6 매수) ${limitN - (noEntry.E6 - (stats.used - limitN))}건 · 잠김 ${noEntry.E6 - (stats.used - limitN)}건`)
  if (stats.used) log(`15:19 재판정(E5) 통과 ${stats.used - noEntry.E5}/${stats.used} (${(((stats.used - noEntry.E5) / stats.used) * 100).toFixed(1)}%)${stats.noFeat ? ` · ⚠️ 특징량 없는 옛 대상 ${stats.noFeat}건 — --targets 를 다시 돌려라(받은 분봉은 그대로 쓴다)` : ''}`)
  log('평균 순수익률%(왕복 0.25%) / 승률%  — 행 = 진입, 열 = 청산')
  const X = ['X0', 'X1', 'X2', 'X3', 'X4', 'X5', 'X6']
  log(`        ${X.map((x) => x.padStart(14)).join('')}`)
  log(`        ${['시가', '09:05', '09:15', '09:30', '10:00', '트레일1%', '갭손절+트레일'].map((x) => x.padStart(14 - [...x].filter((ch) => ch > 'ᄀ').length)).join('')}`)
  for (const e of ENTRY_KEYS) {
    log(`  ${e}  ${X.map((x) => {
      const m = matrix[`${e}|${x}`]
      return (m.n ? `${m.meanNet25bp}/${m.winRate}` : '-').padStart(14)
    }).join('')}`)
  }
  log('  E0 종가 · E1 분할15:00 · E2 분할14:30 · E3 수급분할 · E4 수급확인종가 · E5 15:19재판정(15:19 가격 매수) · E6 상한가풀림(15:19 에 상한가 아래일 때만 15:19 매수)')
  log('※ 대상 선정은 확정 일봉 판정(미래 참조)·분 종가 체결 가정 — 실제보다 좋게 나올 수 있다. 투자 자문 아님.')
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2)
  const opt = (k) => (argv.includes(`--${k}`) ? argv[argv.indexOf(`--${k}`) + 1] : null)
  if (argv.includes('--targets')) {
    const d = new Date(Date.now() + 9 * 3600e3 - 360 * 86400e3).toISOString().slice(0, 10).replaceAll('-', '')
    await makeTargets({ variant: opt('variant') ?? 'D', top: Number(opt('top') ?? 5), from: opt('from') ?? d, loadFrom: opt('load-from'), to: opt('to') })
  } else if (argv.includes('--fetch')) {
    await fetchAll({ limit: Number(opt('limit')) })
  } else if (argv.includes('--run')) {
    const meta = JSON.parse(readFileSync(TARGETS_FILE, 'utf8'))
    const res = analyze(meta)
    print(res, meta)
    const out = join(BT_DIR, `close-bet-minute${opt('tag') ? `-${opt('tag')}` : ''}.json`)
    writeFileSync(out, `${JSON.stringify({ variant: meta.variant, top: meta.top, from: meta.from, ...res }, null, 2)}\n`)
    log(`→ ${out}`)
  } else {
    log('사용법: --targets | --fetch | --run (머리 주석 참조)')
  }
}
