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
 *   - **스케줄러(부모)는 KIS 를 부르지 않는다.** 슬롯마다 자식(`--once HHMM`)을 임대 역할 guest(`LIMITER_ROLE_ENV`) 로 spawn 한다.
 *     자식은 2건(첫 슬롯은 +변형 5건)을 부르고 끝난다 → 임대는 그 수십 초만 잡히고(진행 기반 갱신 · TTL 30초)
 *     프로세스 종료로 풀린다. 한 자식의 sticky 임대 거부·hang 이 다음 슬롯을 오염시키지 않는다. 자식 상한 90초(R5 승계).
 *   - 슬롯: 09:10~15:30 10분 간격 + 15:45. 시작 시각이 지난 슬롯은 건너뛴다(소급 없음).
 *   - 정규 요청(슬롯당 2건): KOSPI · 금액 · 순매수 상위 × {외국인(ETC=1), 기관계(ETC=2)}.
 *   - 첫 슬롯 변형(2건 · 2차): 1차에서 타임아웃으로 미확인인 KOSDAQ 외국인 순매수 · KOSPI 외국인 순매도만(나머지 3건은 1차 확인 끝).
 *   - `--summary` ⑧ — 외국인(ETC=1)·기관(ETC=2) 응답의 행 전체 대조(같은 슬롯 · 종목 순서·값) · 호출 0.
 *
 * 안전(스펙 §8 · R3 · R9 · R10 · R11):
 *   - 부모: 거래일 · **로컬 데몬 생존** · **오늘 계획 파일 존재(2단계 종료 뒤)** 가 아니면 시작 거부.
 *     ⛔ 데몬을 멈추고 재지 마라(무감시) · ⛔ 다른 PC 에서 재지 마라(임대 파일이 안 보여 칸 침범).
 *   - 자식: guest 가 아니거나 데몬이 없으면 호출 0(15:45 슬롯만 예외 — 데몬은 15:40 에 스스로 끝난다 · 같은 PC 에서 시작했고
 *     장후 자동 패스(15:50~) 전이다). 오늘 누적 호출 + 이번 호출 > 90 이면 호출 0.
 *   - fetch 타임아웃 **15초**(`INTRADAY_FLOW_TIMEOUT_MS` · 1차 실측 5초에서 10/27 타임아웃) · **타임아웃일 때만 같은 슬롯 안에서 1회 재시도**
 *     (재시도도 호출 1건으로 센다 · 남은 슬롯의 정규 2건을 90건 상한 안에 남길 때만 · 자식 상한 90초 안에 끝날 때만 — 2차 · 2026-12-10).
 *     로그·파일에 URL·앱키·토큰 0(오류는 e.name·msg_cd·HTTP 상태만).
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
import { LIMITER_ROLE_ENV, limiterRole } from '../../engine/kis/limiter.mjs' // 정적 import 는 env 판독뿐(호출 0 경로에서 토큰·임대 무접촉)
import { cachePath, statePath } from '../../engine/paths.mjs'
import { writeJSON } from '../../engine/state.mjs'

const SELF = fileURLToPath(import.meta.url)
const OUT_ROOT = cachePath('intraday-flow-probe')
export const MAX_CALLS = 90 // 스펙 §7 P0 승인 상한
const CHILD_TIMEOUT_MS = 90_000 // R5
const TIMEOUT_MS = httpTimeoutMs('INTRADAY_FLOW_TIMEOUT_MS', 15_000) // 2차 — 모의 서버가 이 순위 TR 에 5초를 자주 넘긴다(1차 10/27)
const SLOT_DEADLINE_MS = CHILD_TIMEOUT_MS - 10_000 // 자식이 kill 되기 전에 기록을 남긴다(이 시각을 넘길 요청·재시도는 보내지 않는다)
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
// 2차(2026-12-10) — 1차에서 확인이 끝난 ETC=0 · 수량 기준 · 기관 순매도는 뺐다(1차 기록의 판독은 키로 그대로 된다)
export const VARIANTS = [
  { key: 'KOSDAQ-FRGN-BUY', params: { ...BASE, FID_INPUT_ISCD: '1001' } },
  { key: 'KOSPI-FRGN-SELL', params: { ...BASE, FID_RANK_SORT_CLS_CODE: '1' } },
]
const VARIANT_KEYS_ALL = ['KOSDAQ-FRGN-BUY', 'KOSPI-FRGN-SELL', 'KOSPI-ALL-BUY(ETC=0)', 'KOSPI-FRGN-BUY(QTY)', 'KOSPI-ORGN-SELL']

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

/** 실제로 나간 호출 수 — 재시도까지 센다(`attempts` 없는 1차 기록은 요청당 1건 · 토큰 없음으로 안 나간 요청은 0). */
const attemptsOf = (r) => (Number.isInteger(r.attempts) ? r.attempts : 1)
const callsSoFar = (ymd) => readSlots(ymd).reduce((s, x) => s + (x.requests ?? []).reduce((a, r) => a + attemptsOf(r), 0), 0)
/** 이 슬롯 뒤에 남은 슬롯의 정규 요청 수 — 재시도가 뒤 슬롯(특히 15:45)의 몫을 먹지 않게 남겨 둔다. */
export const reserveAfter = (slot) => SLOTS.filter((s) => s > slot).length * REGULAR.length

// ── 자식: 한 슬롯 ─────────────────────────────────────────────────────────
/** 순위 조회 1건 — 결과 필드만 돌려준다(⛔ e.message 금지 — 예외 문구에 URL 이 섞일 수 있다 · R11). */
async function fetchRank(kis, token, params) {
  const { commonHeaders } = await import('../../engine/kis/auth.mjs')
  const { acquire } = await import('../../engine/kis/limiter.mjs')
  const out = { fetchedAt: new Date().toISOString() }
  try {
    await acquire()
    const url = new URL(`${kis.baseUrl}/uapi/domestic-stock/v1/quotations/foreign-institution-total`)
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)
    const res = await fetch(url, { headers: commonHeaders(kis, token, 'FHPTJ04400000'), signal: AbortSignal.timeout(TIMEOUT_MS) })
    const text = await res.text()
    let j = null
    try {
      j = text ? JSON.parse(text) : null
    } catch {
      /* non-JSON */
    }
    Object.assign(out, { httpStatus: res.status, rtCd: j?.rt_cd ?? null, msgCd: j?.msg_cd ?? null, msg1: j?.msg1 ?? null, ok: res.ok && j?.rt_cd === '0', error: undefined, timeout: undefined })
    out.rows = Array.isArray(j?.output) ? j.output : j?.output ? [j.output] : []
  } catch (e) {
    Object.assign(out, { ok: false, error: e.name, timeout: e.name === 'TimeoutError' || e.name === 'AbortError' ? timeoutMessage(e, TIMEOUT_MS) : undefined })
  }
  return out
}

async function once(slot, withVariants) {
  const ymd = ymdOf()
  const file = join(dayDir(ymd), `${slot}.json`)
  if (existsSync(file)) return console.log(`[${slot}] 이미 있음 — 호출 0`)
  if (limiterRole() !== 'guest') return console.log(`[${slot}] SKIPPED_NOT_GUEST — 호출 0`)
  if (slot !== LAST_SLOT && !(runningDaemonPid() > 0)) return console.log(`[${slot}] SKIPPED_NO_DAEMON — 호출 0`)
  const reqs = withVariants ? [...REGULAR, ...VARIANTS] : REGULAR
  const base = callsSoFar(ymd)
  if (base + reqs.length > MAX_CALLS) return console.log(`[${slot}] SKIPPED_DAILY_CAP — 호출 0`)
  const startedAt = Date.now()
  let spent = 0 // 이 슬롯에서 실제로 나간 호출

  // 동적 import — 위 판정이 호출 0 으로 끝나는 경로에서 토큰·limiter 를 건드리지 않는다.
  const { getToken, kisConfig } = await import('../../engine/kis/auth.mjs')
  const kis = kisConfig()
  const out = { version: 2, timeoutMs: TIMEOUT_MS, date: ymd, slot, isVts: kis.isVts, requests: [] }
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
      rec.attempts = 0 // 나가지 않았다
      continue
    }
    rec.attempts = 0
    const left = reqs.length - out.requests.length // 이 요청 뒤에 남은 이 슬롯의 요청
    for (;;) {
      // 마감 — 이 시도가 타임아웃까지 가도 자식 상한 전에 기록이 남아야 한다
      if (Date.now() - startedAt + TIMEOUT_MS > SLOT_DEADLINE_MS) {
        if (rec.attempts === 0) {
          rec.ok = false
          rec.error = 'SlotDeadline'
        }
        break
      }
      rec.attempts += 1
      spent += 1
      const r1 = await fetchRank(kis, token, r.params)
      Object.assign(rec, r1)
      if (rec.ok || !rec.timeout || rec.attempts >= 2) break
      // 재시도 조건 — 오늘 누적 + 이 슬롯 지출 + 재시도 1 + 이 슬롯 남은 요청 + 뒤 슬롯 정규 몫 ≤ 상한
      if (base + spent + 1 + left + reserveAfter(slot) > MAX_CALLS) {
        rec.retrySkipped = 'DailyCapReserve'
        break
      }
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
    const child = spawn(process.execPath, args, { env: { ...process.env, [LIMITER_ROLE_ENV]: 'guest' }, stdio: 'inherit', timeout: CHILD_TIMEOUT_MS })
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
  let first = !readSlots(ymd).some((x) => x.requests?.some((r) => VARIANTS.some((v) => v.key === r.key) && attemptsOf(r) > 0))
  for (const slot of todo) {
    const target = new Date(`${today}T${slot.slice(0, 2)}:${slot.slice(2)}:00+09:00`).getTime()
    await sleep(target - Date.now())
    if (existsSync(join(dayDir(ymd), `${slot}.json`))) continue
    const code = await runChild(slot, first)
    // 변형은 실제로 나간 경우에만 소진한다(자식이 호출 0 으로 건너뛰었거나 SlotDeadline 으로 못 보냈으면 다음 슬롯이 다시 시도)
    first = !readSlots(ymd).some((x) => x.requests?.some((r) => VARIANTS.some((v) => v.key === r.key) && attemptsOf(r) > 0))
    if (code !== 0) console.log(`[${slot}] 자식 종료 ${code}`)
  }
  console.log(`\n✅ 끝 · 오늘 호출 ${callsSoFar(ymd)}건 · 판독: node scripts/analysis/intraday-flow-probe.mjs --summary ${ymd}\n`)
}

// ── 판독(호출 0) ──────────────────────────────────────────────────────────
const sig = (rows) => JSON.stringify((rows ?? []).map((r) => [r.mksc_shrn_iscd, r.frgn_ntby_qty, r.orgn_ntby_qty, r.frgn_ntby_tr_pbmn, r.orgn_ntby_tr_pbmn]))

function summary(ymd) {
  const slots = readSlots(ymd)
  if (!slots.length) throw new Error(`기록 없음: ${dayDir(ymd)}`)
  const calls = slots.reduce((s, x) => s + x.requests.reduce((a, r) => a + attemptsOf(r), 0), 0)
  const reqCount = slots.reduce((s, x) => s + x.requests.length, 0)
  console.log(`\n🔎 ER P0-b 판독 · ${ymd} · 슬롯 ${slots.length}개 · 호출 ${calls}건 · ${slots[0].isVts ? '모의' : '실전'}\n`)
  const all = slots.flatMap((x) => x.requests)
  console.log(`① 응답: 요청 ${all.filter((r) => r.ok).length}/${reqCount} 성공(호출 ${calls}건) · 실패 코드: ${[...new Set(all.filter((r) => !r.ok).map((r) => r.msgCd ?? r.error))].join(', ') || '없음'}`)
  const retried = all.filter((r) => r.attempts === 2)
  if (retried.length || all.some((r) => r.retrySkipped)) {
    console.log(`   재시도: ${retried.length}건 → 성공 ${retried.filter((r) => r.ok).length} · 상한 몫 때문에 생략 ${all.filter((r) => r.retrySkipped).length}건 · 타임아웃 ${slots.find((x) => x.timeoutMs)?.timeoutMs ?? '5000(1차)'}ms`)
  }
  console.log(`   정규 결측(슬롯 기준): ${REGULAR.map((q) => `${q.key} ${slots.filter((x) => !x.requests.find((r) => r.key === q.key)?.ok).length}/${slots.length}`).join(' · ')}`)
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
  const v = slots.flatMap((x) => x.requests).filter((r) => VARIANT_KEYS_ALL.includes(r.key))
  console.log('⑥ 변형(첫 슬롯):')
  for (const r of v) {
    const top = r.rows?.[0]
    console.log(`   ${r.key}: ${r.ok ? `${r.rows.length}행 · 1위 ${top?.hts_kor_isnm ?? '—'} 외국인 ${top?.frgn_ntby_tr_pbmn ?? '—'} · 기관 ${top?.orgn_ntby_tr_pbmn ?? '—'} · 순매수수량 ${top?.ntby_qty ?? '—'}` : r.msgCd ?? r.error}`)
  }
  // ⑧ ETC 행 대조 — 외국인(ETC=1)·기관(ETC=2) 이 같은 슬롯에 둘 다 성공한 경우 순위 목록 전체가 같은가
  const etc = slots
    .map((x) => {
      const f = x.requests.find((r) => r.key === 'KOSPI-FRGN-BUY')
      const o = x.requests.find((r) => r.key === 'KOSPI-ORGN-BUY')
      if (!f?.ok || !o?.ok) return null
      const codes = (rows) => rows.map((r) => r.mksc_shrn_iscd)
      const fc = codes(f.rows)
      const oc = codes(o.rows)
      const overlap = fc.filter((c) => oc.includes(c)).length
      const sortedBy = (rows, k) => rows.every((r, i) => i === 0 || Number(rows[i - 1][k]) >= Number(r[k]))
      return { slot: x.slot, sameOrder: JSON.stringify(fc) === JSON.stringify(oc), sameRows: sig(f.rows) === sig(o.rows), overlap, n: fc.length, fSorted: sortedBy(f.rows, 'frgn_ntby_tr_pbmn'), oSorted: sortedBy(o.rows, 'orgn_ntby_tr_pbmn') }
    })
    .filter(Boolean)
  console.log(`⑧ ETC 행 대조(외국인 vs 기관 · 두 조회 다 성공한 슬롯 ${etc.length}개):`)
  for (const e of etc) console.log(`   ${e.slot}: 순서 ${e.sameOrder ? '같음' : '다름'} · 행 값 ${e.sameRows ? '같음' : '다름'} · 겹친 종목 ${e.overlap}/${e.n} · 외국인 조회가 외국인 대금 내림차순 ${e.fSorted ? '예' : '아니오'} · 기관 조회가 기관 대금 내림차순 ${e.oSorted ? '예' : '아니오'}`)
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
