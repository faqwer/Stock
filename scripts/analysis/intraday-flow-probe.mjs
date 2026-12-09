#!/usr/bin/env node
/**
 * 후보 `ER` P0-b — 장중 외국인·기관 가집계(`FHPTJ04400000`) 탐침 (1거래일 · ≤ 90호출 · 2026-12-09)
 * 스펙: docs/WORK-2026-12-04-er-intraday-flow-logger-spec.md §8 P0-b
 *
 *     node --env-file=.env scripts/analysis/intraday-flow-probe.mjs            # 스케줄러 — 지금 ~ 15:45 (운영 PC · 데몬 가동 중)
 *     node scripts/analysis/intraday-flow-probe.mjs --summary [YYYYMMDD]       # 호출 0 · 갱신 시각·변형·크기 판독
 *     node --env-file=.env scripts/analysis/intraday-flow-probe.mjs --confirm YYYYMMDD   # 다음 날 장후 · 확정치 대조 ≤ 5건
 *
 * 구조:
 *   - **스케줄러(부모)는 KIS 를 부르지 않는다.** 슬롯마다 자식(`--once HHMM`)을 `KIS_LIMITER_ROLE=guest` 로 spawn 한다.
 *     자식은 2건(첫 슬롯은 +변형 5건)을 부르고 끝난다 → 임대는 그 수십 초만 잡히고(진행 기반 갱신 · TTL 30초)
 *     프로세스 종료로 풀린다. 한 자식의 sticky 임대 거부·hang 이 다음 슬롯을 오염시키지 않는다. 자식 상한 90초(R5 승계).
 *   - 슬롯: 09:10~15:30 10분 간격 + 15:45. 시작 시각이 지난 슬롯은 건너뛴다(소급 없음).
 *   - 정규 요청(슬롯당 2건): KOSPI · 금액 · 순매수 상위 × {외국인(ETC=1), 기관계(ETC=2)}.
 *   - 첫 슬롯 변형(5건): KOSDAQ 외국인 순매수 · KOSPI 외국인 순매도 · KOSPI ETC=0 · KOSPI 외국인 수량 기준 · KOSPI 기관 순매도.
 *
 * 안전(스펙 §8 · R3 · R9 · R10 · R11):
 *   - 부모: 거래일 · **로컬 데몬 생존** · **오늘 계획 파일 존재(2단계 종료 뒤)** 가 아니면 시작 거부.
 *     ⛔ 데몬을 멈추고 재지 마라(무감시) · ⛔ 다른 PC 에서 재지 마라(임대 파일이 안 보여 칸 침범).
 *   - 자식: guest 가 아니거나 데몬이 없으면 호출 0(15:45 슬롯만 예외 — 데몬은 15:40 에 스스로 끝난다 · 같은 PC 에서 시작했고
 *     장후 자동 패스(15:50~) 전이다). 오늘 누적 호출 + 이번 호출 > 90 이면 호출 0.
 *   - fetch 타임아웃 `KIS_QUOTE_TIMEOUT_MS` · 재시도 없음 · 로그·파일에 URL·앱키·토큰 0(오류는 e.name·msg_cd·HTTP 상태만).
 *   - 산출 `cache/intraday-flow-probe/YYYYMMDD/HHMM.json`(원자적 쓰기 · 행은 원문 그대로) · `state/` 쓰기 0.
 * 계약: 매매 경로 아님(engine/·daemon 이 import 하지 않는다) · test-gate 미등록 · 유지보수 의무 없음(P0 뒤 지워도 된다).
 * 면책: 분석용 실측이며 투자 자문이 아니다. 모의투자 결과는 실거래를 보장하지 않는다.
 */

import { spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { isTradingDay, kstParts } from '../../engine/calendar.mjs'
import { runningDaemonPid } from '../../engine/daemonPid.mjs'
import { httpTimeoutMs, timeoutMessage } from '../../engine/httpTimeout.mjs'
import { cachePath, statePath } from '../../engine/paths.mjs'
import { writeJSON } from '../../engine/state.mjs'

const SELF = fileURLToPath(import.meta.url)
const OUT_ROOT = cachePath('intraday-flow-probe')
export const MAX_CALLS = 90 // 스펙 §7 P0 승인 상한
const CHILD_TIMEOUT_MS = 90_000 // R5
const TIMEOUT_MS = httpTimeoutMs('KIS_QUOTE_TIMEOUT_MS', 5_000)
const LAST_SLOT = '1545'
const pad = (v) => String(v).padStart(2, '0')

/** 09:10~15:30 10분 간격 + 15:45 (40슬롯). */
export const SLOTS = (() => {
  const out = []
  for (let m = 9 * 60 + 10; m <= 15 * 60 + 30; m += 10) out.push(`${pad(Math.floor(m / 60))}${pad(m % 60)}`)
  out.push(LAST_SLOT)
  return out
})()

const BASE = { FID_COND_MRKT_DIV_CODE: 'V', FID_COND_SCR_DIV_CODE: '16449', FID_INPUT_ISCD: '0001', FID_DIV_CLS_CODE: '1', FID_RANK_SORT_CLS_CODE: '0', FID_ETC_CLS_CODE: '1' }
export const REGULAR = [
  { key: 'KOSPI-FRGN-BUY', params: { ...BASE, FID_ETC_CLS_CODE: '1' } },
  { key: 'KOSPI-ORGN-BUY', params: { ...BASE, FID_ETC_CLS_CODE: '2' } },
]
export const VARIANTS = [
  { key: 'KOSDAQ-FRGN-BUY', params: { ...BASE, FID_INPUT_ISCD: '1001' } },
  { key: 'KOSPI-FRGN-SELL', params: { ...BASE, FID_RANK_SORT_CLS_CODE: '1' } },
  { key: 'KOSPI-ALL-BUY(ETC=0)', params: { ...BASE, FID_ETC_CLS_CODE: '0' } },
  { key: 'KOSPI-FRGN-BUY(QTY)', params: { ...BASE, FID_DIV_CLS_CODE: '0' } },
  { key: 'KOSPI-ORGN-SELL', params: { ...BASE, FID_ETC_CLS_CODE: '2', FID_RANK_SORT_CLS_CODE: '1' } },
]

const ymdOf = (p = kstParts()) => `${p.y}${pad(p.m)}${pad(p.d)}`
const hhmmOf = (p = kstParts()) => `${pad(p.hh)}${pad(p.mm)}`
const dayDir = (ymd) => join(OUT_ROOT, ymd)
const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)))

function readSlots(ymd) {
  const dir = dayDir(ymd)
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter((f) => /^\d{4}\.json$/.test(f))
    .sort()
    .map((f) => {
      try {
        return { file: join(dir, f), bytes: statSync(join(dir, f)).size, ...JSON.parse(readFileSync(join(dir, f), 'utf8')) }
      } catch {
        return null
      }
    })
    .filter(Boolean)
}

const callsSoFar = (ymd) => readSlots(ymd).reduce((s, x) => s + (x.requests?.length ?? 0), 0)

// ── 자식: 한 슬롯 ─────────────────────────────────────────────────────────
async function once(slot, withVariants) {
  const ymd = ymdOf()
  const file = join(dayDir(ymd), `${slot}.json`)
  if (existsSync(file)) return console.log(`[${slot}] 이미 있음 — 호출 0`)
  if (process.env.KIS_LIMITER_ROLE !== 'guest') return console.log(`[${slot}] SKIPPED_NOT_GUEST — 호출 0`)
  if (slot !== LAST_SLOT && !(runningDaemonPid() > 0)) return console.log(`[${slot}] SKIPPED_NO_DAEMON — 호출 0`)
  const reqs = withVariants ? [...REGULAR, ...VARIANTS] : REGULAR
  if (callsSoFar(ymd) + reqs.length > MAX_CALLS) return console.log(`[${slot}] SKIPPED_DAILY_CAP — 호출 0`)

  // 동적 import — 위 판정이 호출 0 으로 끝나는 경로에서 토큰·limiter 를 건드리지 않는다.
  const { commonHeaders, getToken, kisConfig } = await import('../../engine/kis/auth.mjs')
  const { acquire } = await import('../../engine/kis/limiter.mjs')
  const kis = kisConfig()
  const out = { version: 1, date: ymd, slot, isVts: kis.isVts, requests: [] }
  let token = null
  try {
    token = await getToken(kis)
  } catch (e) {
    out.tokenError = e.name
  }
  for (const r of reqs) {
    const rec = { key: r.key, params: r.params, fetchedAt: new Date().toISOString() }
    out.requests.push(rec)
    if (!token) {
      rec.ok = false
      rec.error = 'NoToken'
      continue
    }
    try {
      await acquire()
      const url = new URL(`${kis.baseUrl}/uapi/domestic-stock/v1/quotations/foreign-institution-total`)
      for (const [k, v] of Object.entries(r.params)) url.searchParams.set(k, v)
      const res = await fetch(url, { headers: commonHeaders(kis, token, 'FHPTJ04400000'), signal: AbortSignal.timeout(TIMEOUT_MS) })
      const text = await res.text()
      let j = null
      try {
        j = text ? JSON.parse(text) : null
      } catch {
        /* non-JSON */
      }
      rec.httpStatus = res.status
      rec.rtCd = j?.rt_cd ?? null
      rec.msgCd = j?.msg_cd ?? null
      rec.msg1 = j?.msg1 ?? null
      rec.ok = res.ok && j?.rt_cd === '0'
      rec.rows = Array.isArray(j?.output) ? j.output : j?.output ? [j.output] : []
    } catch (e) {
      rec.ok = false
      rec.error = e.name // ⛔ e.message 금지 — 예외 문구에 URL 이 섞일 수 있다(R11)
      if (e.name === 'TimeoutError' || e.name === 'AbortError') rec.timeout = timeoutMessage(e, TIMEOUT_MS)
    }
  }
  writeJSON(file, out)
  const ok = out.requests.filter((x) => x.ok).length
  console.log(`[${slot}] ${ok}/${out.requests.length} 성공 · ${out.requests.map((x) => `${x.key}:${x.ok ? x.rows.length + '행' : x.msgCd ?? x.error}`).join(' · ')}`)
  process.exitCode = ok === out.requests.length ? 0 : 1
}

// ── 부모: 스케줄러 ────────────────────────────────────────────────────────
function runChild(slot, withVariants) {
  return new Promise((resolve) => {
    const args = [...process.execArgv, SELF, '--once', slot, ...(withVariants ? ['--variants'] : [])]
    const child = spawn(process.execPath, args, { env: { ...process.env, KIS_LIMITER_ROLE: 'guest' }, stdio: 'inherit', timeout: CHILD_TIMEOUT_MS })
    child.on('exit', (code, sig) => resolve(sig ? `kill(${sig})` : code))
    child.on('error', (e) => resolve(`spawn 실패 ${e.name}`))
  })
}

async function schedule() {
  const now = new Date()
  const ymd = ymdOf()
  const today = `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`
  if (!isTradingDay(now)) throw new Error('거래일이 아니다')
  if (!(runningDaemonPid() > 0)) throw new Error('이 PC 의 데몬이 떠 있지 않다 — 운영 PC(데몬 가동 중)에서만 돈다(스펙 R3). ⛔ 데몬을 멈추고 재지 마라')
  if (!existsSync(statePath(`plan-${today}.json`))) throw new Error('오늘 계획 파일이 아직 없다 — 2단계(09:03) 종료 뒤에 시작한다')
  const todo = SLOTS.filter((s) => s >= hhmmOf())
  if (!todo.length) throw new Error('남은 슬롯이 없다(15:45 이후)')
  const already = callsSoFar(ymd)
  console.log(`📡 ER P0-b 탐침 · ${today} · 남은 슬롯 ${todo.length}개(${todo[0]}~${todo.at(-1)}) · 오늘 누적 호출 ${already} · 상한 ${MAX_CALLS}`)
  console.log('   창을 닫거나 Ctrl+C 하면 멈춘다(다시 실행하면 남은 슬롯부터 이어 간다).')
  let first = !readSlots(ymd).some((x) => x.requests?.some((r) => VARIANTS.some((v) => v.key === r.key)))
  for (const slot of todo) {
    const target = new Date(`${today}T${slot.slice(0, 2)}:${slot.slice(2)}:00+09:00`).getTime()
    await sleep(target - Date.now())
    if (existsSync(join(dayDir(ymd), `${slot}.json`))) continue
    const code = await runChild(slot, first)
    // 변형은 실제로 기록된 경우에만 소진한다(자식이 호출 0 으로 건너뛰었으면 다음 슬롯이 다시 시도)
    first = !readSlots(ymd).some((x) => x.requests?.some((r) => VARIANTS.some((v) => v.key === r.key)))
    if (code !== 0) console.log(`[${slot}] 자식 종료 ${code}`)
  }
  console.log(`\n✅ 끝 · 오늘 호출 ${callsSoFar(ymd)}건 · 판독: node scripts/analysis/intraday-flow-probe.mjs --summary ${ymd}\n`)
}

// ── 판독(호출 0) ──────────────────────────────────────────────────────────
const sig = (rows) => JSON.stringify((rows ?? []).map((r) => [r.mksc_shrn_iscd, r.frgn_ntby_qty, r.orgn_ntby_qty, r.frgn_ntby_tr_pbmn, r.orgn_ntby_tr_pbmn]))

function summary(ymd) {
  const slots = readSlots(ymd)
  if (!slots.length) throw new Error(`기록 없음: ${dayDir(ymd)}`)
  const calls = slots.reduce((s, x) => s + x.requests.length, 0)
  console.log(`\n🔎 ER P0-b 판독 · ${ymd} · 슬롯 ${slots.length}개 · 호출 ${calls}건 · ${slots[0].isVts ? '모의' : '실전'}\n`)
  console.log(`① 응답: ${slots.flatMap((x) => x.requests).filter((r) => r.ok).length}/${calls} 성공 · 실패 코드: ${[...new Set(slots.flatMap((x) => x.requests).filter((r) => !r.ok).map((r) => r.msgCd ?? r.error))].join(', ') || '없음'}`)
  const anyRow = slots.flatMap((x) => x.requests).find((r) => r.ok && r.rows?.length)?.rows[0]
  console.log(`② 필드(${anyRow ? Object.keys(anyRow).length : 0}개): ${anyRow ? Object.keys(anyRow).join(',') : '—'}`)
  console.log(`③ 행 수: ${REGULAR.map((q) => `${q.key} ${[...new Set(slots.map((x) => x.requests.find((r) => r.key === q.key)?.rows?.length).filter((v) => v !== undefined))].join('/')}행`).join(' · ')}`)
  console.log('④ 갱신 시각(직전 슬롯 대비 순위·값이 바뀐 슬롯):')
  for (const q of REGULAR) {
    let prev = null
    const changed = []
    for (const x of slots) {
      const r = x.requests.find((y) => y.key === q.key)
      if (!r?.ok) continue
      const s = sig(r.rows)
      if (prev !== null && s !== prev) changed.push(x.slot)
      prev = s
    }
    console.log(`   ${q.key}: ${changed.join(' ') || '변화 없음'}`)
  }
  console.log('   1위 추이(슬롯 · 종목 · 외국인/기관 순매수 대금 백만):')
  for (const q of REGULAR) {
    const line = slots
      .map((x) => {
        const r = x.requests.find((y) => y.key === q.key)?.rows?.[0]
        return r ? `${x.slot} ${r.hts_kor_isnm} ${r.frgn_ntby_tr_pbmn}/${r.orgn_ntby_tr_pbmn}` : null
      })
      .filter(Boolean)
    console.log(`   ${q.key}: ${line.filter((_, i) => i % 6 === 0 || i === line.length - 1).join(' → ')}`)
  }
  const v = slots.flatMap((x) => x.requests).filter((r) => VARIANTS.some((w) => w.key === r.key))
  console.log('⑥ 변형(첫 슬롯):')
  for (const r of v) {
    const top = r.rows?.[0]
    console.log(`   ${r.key}: ${r.ok ? `${r.rows.length}행 · 1위 ${top?.hts_kor_isnm ?? '—'} 외국인 ${top?.frgn_ntby_tr_pbmn ?? '—'} · 기관 ${top?.orgn_ntby_tr_pbmn ?? '—'} · 순매수수량 ${top?.ntby_qty ?? '—'}` : r.msgCd ?? r.error}`)
  }
  const bytes = slots.map((x) => x.bytes)
  console.log(`⑦ 파일 크기: 슬롯당 평균 ${Math.round(bytes.reduce((a, b) => a + b, 0) / bytes.length)}B · 최대 ${Math.max(...bytes)}B · 합 ${bytes.reduce((a, b) => a + b, 0)}B`)
  const last = slots.find((x) => x.slot === LAST_SLOT)
  if (last) console.log(`⑤ 15:45 KOSPI 외국인 상위 5: ${last.requests[0]?.rows?.slice(0, 5).map((r) => `${r.mksc_shrn_iscd} ${r.hts_kor_isnm} ${r.frgn_ntby_qty}주`).join(' · ') ?? '—'}  → 다음 날 --confirm ${ymd}`)
  console.log('\n  ⚠️ 분석용 실측이며 투자 자문이 아닙니다.\n')
}

// ── 확정치 대조(다음 날 장후 · ≤ 5건 · exclusive) ─────────────────────────
async function confirm(ymd) {
  if (runningDaemonPid() > 0) throw new Error('데몬 가동 중 — 장후(데몬 종료 뒤)에 실행한다')
  const last = readSlots(ymd).find((x) => x.slot === LAST_SLOT) ?? readSlots(ymd).at(-1)
  const rows = last?.requests?.[0]?.rows?.slice(0, 5) ?? []
  if (!rows.length) throw new Error(`${ymd} 마지막 슬롯 기록이 없다`)
  const { commonHeaders, getToken, kisConfig } = await import('../../engine/kis/auth.mjs')
  const { acquire } = await import('../../engine/kis/limiter.mjs')
  const kis = kisConfig()
  const token = await getToken(kis)
  console.log(`\n🔎 확정치 대조 · ${ymd} 슬롯 ${last.slot} 의 KOSPI 외국인 상위 5 vs FHPTJ04160001\n`)
  const out = []
  for (const p of rows) {
    await acquire()
    const url = new URL(`${kis.baseUrl}/uapi/domestic-stock/v1/quotations/investor-trade-by-stock-daily`)
    for (const [k, v] of Object.entries({ FID_COND_MRKT_DIV_CODE: 'J', FID_INPUT_ISCD: p.mksc_shrn_iscd, FID_INPUT_DATE_1: ymd, FID_ORG_ADJ_PRC: '', FID_ETC_CLS_CODE: '' })) url.searchParams.set(k, v)
    let rec
    try {
      const res = await fetch(url, { headers: commonHeaders(kis, token, 'FHPTJ04160001'), signal: AbortSignal.timeout(TIMEOUT_MS) })
      const j = await res.json().catch(() => null)
      const day = (Array.isArray(j?.output2) ? j.output2 : []).find((r) => r.stck_bsop_date === ymd)
      rec = { ticker: p.mksc_shrn_iscd, ok: res.ok && j?.rt_cd === '0', msgCd: j?.msg_cd ?? null, day: day ? Object.fromEntries(Object.entries(day).filter(([k]) => /ntby|bsop_date/.test(k))) : null }
    } catch (e) {
      rec = { ticker: p.mksc_shrn_iscd, ok: false, error: e.name }
    }
    out.push({ probe: { name: p.hts_kor_isnm, frgn_ntby_qty: p.frgn_ntby_qty, orgn_ntby_qty: p.orgn_ntby_qty }, confirmed: rec })
    console.log(`${p.mksc_shrn_iscd} ${p.hts_kor_isnm}: 가집계 외국인 ${p.frgn_ntby_qty} · 기관 ${p.orgn_ntby_qty}  |  확정 ${rec.day ? `외국인 ${rec.day.frgn_ntby_qty ?? '?'} · 기관 ${rec.day.orgn_ntby_qty ?? '?'}` : rec.msgCd ?? rec.error ?? '해당일 행 없음'}`)
  }
  writeJSON(join(dayDir(ymd), 'confirm.json'), out)
  console.log(`\n  저장: ${join(dayDir(ymd), 'confirm.json')} (확정 행의 ntby 필드 원문 포함)\n`)
}

const argv = process.argv
const at = (n) => (argv.indexOf(n) >= 0 ? argv[argv.indexOf(n) + 1] : null)
const main = argv.includes('--once')
  ? () => once(at('--once'), argv.includes('--variants'))
  : argv.includes('--summary')
    ? () => summary(/^\d{8}$/.test(at('--summary') ?? '') ? at('--summary') : ymdOf())
    : argv.includes('--confirm')
      ? () => {
          if (!/^\d{8}$/.test(at('--confirm') ?? '')) throw new Error('--confirm YYYYMMDD')
          return confirm(at('--confirm'))
        }
      : schedule
Promise.resolve()
  .then(main)
  .catch((e) => {
    console.error(`❌ ${e.message}`)
    process.exit(1)
  })
