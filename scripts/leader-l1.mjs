#!/usr/bin/env node
/**
 * DN-8 주도주 L1 — 장후 KRX 스냅샷 수집 · 주간 판정 · 판정 파일 · 중단 기준 감시 (스펙 docs/WORK-2026-11-09-dn8-leader-paper-spec.md R2·R3·R4·R11).
 *
 *     node --env-file=.env scripts/leader-l1.mjs        # 인자 없음 · 드라이런 축 없음(판정은 시장 사실 · core-monthly 와 같다)
 *
 * GUI 장후 패스가 정산 다음 · 재배치 앞에서 부른다(R5 · 재배치가 판정 파일을 읽는다).
 * **KIS 0건** — KRX Open API(무료 · 하루 2호출 · 첫 백필 ≈632호출)와 로컬 파일만 본다. limiter 무관.
 *
 * 결과 줄은 stdout `LEADER_L1_LINE <본문>` 으로만 낸다 — GUI 요약 텔레그램이 `· 주도주 L1: <본문>` 으로 싣는다(발송 +0).
 * exit: 0 = 처리 끝(판정 생략 포함 · 줄이 사유를 말한다) · 1 = 예외(파일 쓰기 실패 등).
 *
 * 불변식:
 *  - 부분 원천 판정 금지(불변식 5) — 316일 중 하루라도 없으면 그 주 판정 파일을 쓰지 않는다(보유 유지 · 신규 0).
 *  - ⛔ 오늘(KST) 자료는 요청하지 않는다(미게시 · KRX 익일 게시).
 *  - ⛔ KRX 키·URL·응답 본문을 로그·예외·파일에 싣지 않는다(`krxGet` 소유 · 여기서는 사유 코드·HTTP 상태까지만).
 *    원천은 `cache/`(gitignore · 미러 대상 아님 · 원격 업로드 금지 — KRX 약관).
 *  - `KRX_API_KEY` 미설정·KRX 장애·마스터 부재는 **신규 편입만** 멈춘다 — 기동·손절·교체 매도를 막지 않는다(불변식 8).
 *  - 중단 기준(R11)은 알림만 — ⛔ 자동 중단·매도·설정 변경 금지(요구사항 §5).
 * 면책: 정보 제공 목적이며 투자 자문이 아니다. 모의 성과는 실거래를 보장하지 않는다.
 */

import { existsSync, readdirSync, readFileSync, unlinkSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

import { kstParts, previousTradingDay } from '../engine/calendar.mjs'
import { KRX_KEY_ENV, KRX_KOSDAQ_STOCK_PATH, KRX_KOSPI_STOCK_PATH, krxGet, krxNum } from '../engine/krx.mjs'
import {
  isLeaderL1Position,
  JUDGMENT_RULE,
  JUDGMENT_VERSION,
  judgeL1,
  judgmentSchedule,
  KRX_MIN_ROWS_KOSDAQ,
  LEADER_L1_KEY,
  SNAPSHOT_DAYS,
} from '../engine/leaderL1.mjs'
import { cachePath } from '../engine/paths.mjs'
import { loadStrategies, positionsPath, readJSON, readJSONL, statePath, strategyCapacity, writeJSON } from '../engine/state.mjs'
import { KRX_MIN_ROWS, MASTER_PART2_LEN, masterZipPath, unzipFirstEntry } from './core-monthly.mjs'
import { masterSectorMap } from './sectorCode.mjs'

export const LEADER_LINE_MARKER = 'LEADER_L1_LINE '
const MARKETS = ['KOSPI', 'KOSDAQ']
const PATH_OF = { KOSPI: KRX_KOSPI_STOCK_PATH, KOSDAQ: KRX_KOSDAQ_STOCK_PATH }
const MIN_ROWS_OF = { KOSPI: KRX_MIN_ROWS, KOSDAQ: KRX_MIN_ROWS_KOSDAQ }
/** R2-7 예산 — 한 실행 최대 호출 · 연속 실패 · 수집 경과(GUI kill 30분보다 짧게). */
export const MAX_CALLS = 700
export const MAX_CONSEC_FAIL = 5
export const MAX_COLLECT_MS = 25 * 60_000
/** R2-3 — `FETCH_FAILED` 1회 재시도 간격. */
export const RETRY_DELAY_MS = 60_000
/** R2-8 — 창보다 이만큼(거래일) 넘게 오래된 스냅샷은 지운다. */
export const PRUNE_SLACK_DAYS = 20
/** R11-5 ① — 배정 자금 대비 누적 손실 한도(%) · 비교는 `손익 × 100 ≤ 한도 × A`(부동소수 경계 오차 없이 −15.00% 를 잡는다). */
export const CUM_LOSS_LIMIT_PCT = -15

const fin = (v) => typeof v === 'number' && Number.isFinite(v)
const ymdOf = (date) => kstParts(date).isoDate.replaceAll('-', '')
const isoOf = (ymd) => `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`
const snapPath = (market, ymd) => cachePath('krx-daily', `${market}-${ymd}.json`)
export const judgmentPath = (effectiveIso) => cachePath('leader-l1', `judgment-${effectiveIso}.json`)
export const alertsPath = () => statePath('leader-l1-alerts.json')

// ---------------------------------------------------------------------------
// R2 스냅샷 수집
// ---------------------------------------------------------------------------

/** 저장된 스냅샷(외부 입력) — 부재 `undefined` · 손상 `null`(다시 받는다) · 정상 = 행 배열(빈 배열 = KRX 휴장). */
function readSnapshot(market, ymd) {
  const p = snapPath(market, ymd)
  if (!existsSync(p)) return undefined
  try {
    const v = JSON.parse(readFileSync(p, 'utf8'))
    return Array.isArray(v) && v.every((r) => Array.isArray(r) && r.length === 12) ? v : null
  } catch {
    return null
  }
}

/**
 * KRX 응답 행 → 저장 행(12필드 · 백테스트 `raw-ext` 와 같은 순서) · R2-4 검증. 순수.
 * @returns `{ ok: true, rows }` | `{ ok: false, reason }` — reason ∈ EMPTY · BAD_RESPONSE · PARTIAL
 */
export function snapshotRows(rows, ymd, market) {
  if (!Array.isArray(rows)) return { ok: false, reason: 'BAD_RESPONSE' }
  if (rows.length === 0) return { ok: false, reason: 'EMPTY' }
  if (rows.some((r) => r?.BAS_DD !== ymd)) return { ok: false, reason: 'BAD_RESPONSE' }
  if (rows.length < MIN_ROWS_OF[market]) return { ok: false, reason: 'PARTIAL' }
  const seen = new Set()
  const out = []
  for (const r of rows) {
    const t = typeof r.ISU_CD === 'string' ? r.ISU_CD : ''
    if (seen.has(t)) return { ok: false, reason: 'BAD_RESPONSE' }
    seen.add(t)
    out.push([
      t,
      typeof r.ISU_NM === 'string' ? r.ISU_NM : '',
      krxNum(r.TDD_OPNPRC),
      krxNum(r.TDD_HGPRC),
      krxNum(r.TDD_LWPRC),
      krxNum(r.TDD_CLSPRC),
      krxNum(r.ACC_TRDVOL),
      krxNum(r.ACC_TRDVAL),
      krxNum(r.MKTCAP),
      krxNum(r.LIST_SHRS),
      krxNum(r.FLUC_RT),
      krxNum(r.CMPPREVDD_PRC),
    ])
  }
  return { ok: true, rows: out }
}

/**
 * 직전 거래일부터 거꾸로 비어 있지 않은 스냅샷 `SNAPSHOT_DAYS` 일을 모은다(없는 날만 받는다 · 갭 채우기).
 * 한 날 = 두 시장 모두 행이 있어야 한다 · 두 시장 모두 0행 = KRX 휴장(`[]` 저장 · 달력이 모르는 임시공휴일 · 직전 거래일은 제외 = 미게시).
 * @returns `{ days(오래된→최근), complete, have, calls, stopReason }`
 */
export async function collectSnapshots({ key, fetchImpl, now, sleep, clock }) {
  const started = clock()
  const latest = ymdOf(previousTradingDay(now))
  const newestFirst = []
  let unknown = 0
  let calls = 0
  let consecFail = 0
  let stopReason = null
  const tryFetch = async (market, ymd) => {
    calls++
    let r = await krxGet(fetchImpl, key, PATH_OF[market], ymd)
    if (!r.ok && r.reason === 'FETCH_FAILED' && calls < MAX_CALLS && clock() - started < MAX_COLLECT_MS) {
      await sleep(RETRY_DELAY_MS)
      calls++
      r = await krxGet(fetchImpl, key, PATH_OF[market], ymd)
    }
    return r
  }
  let cursor = previousTradingDay(now)
  while (newestFirst.length + unknown < SNAPSHOT_DAYS) {
    const ymd = ymdOf(cursor)
    cursor = previousTradingDay(cursor)
    const got = {}
    const fetched = {}
    for (const m of MARKETS) {
      const have = readSnapshot(m, ymd)
      if (have !== undefined && have !== null) {
        got[m] = have
        continue
      }
      if (stopReason === null && calls >= MAX_CALLS) stopReason = `호출 상한 ${MAX_CALLS}`
      if (stopReason === null && clock() - started >= MAX_COLLECT_MS) stopReason = '수집 시간 상한 25분'
      if (stopReason !== null) continue
      const r = await tryFetch(m, ymd)
      if (!r.ok) {
        if (r.reason === 'KEY_REJECTED') stopReason = `KRX 키 거부(${r.detail})`
        else if (++consecFail >= MAX_CONSEC_FAIL) stopReason = `연속 실패 ${MAX_CONSEC_FAIL}회(${r.reason} · ${r.detail})`
        process.stderr.write(`[leader-l1] ${m} ${ymd} 조회 실패 — ${r.reason} · ${r.detail}\n`)
        continue
      }
      consecFail = 0
      const v = snapshotRows(r.rows, ymd, m)
      if (v.ok) fetched[m] = v.rows
      else if (v.reason === 'EMPTY') fetched[m] = []
      else process.stderr.write(`[leader-l1] ${m} ${ymd} 응답 거부 — ${v.reason}(${r.rows.length}행) · 저장하지 않는다\n`)
    }
    // 두 시장을 함께 판정한다 — 0행은 두 시장 모두 0행이고 직전 거래일이 아닐 때만 휴장으로 저장한다.
    const all = { ...got, ...fetched }
    const empty = (m) => Array.isArray(all[m]) && all[m].length === 0
    const holiday = MARKETS.every(empty) && ymd !== latest
    for (const m of MARKETS) {
      if (!(m in fetched)) continue
      if (fetched[m].length > 0 || holiday) writeJSON(snapPath(m, ymd), fetched[m])
    }
    if (holiday) continue
    if (MARKETS.every((m) => Array.isArray(all[m]) && all[m].length > 0)) newestFirst.push({ date: ymd, KOSPI: all.KOSPI, KOSDAQ: all.KOSDAQ })
    else unknown++
  }
  const days = newestFirst.reverse()
  return { days, complete: unknown === 0 && days.length === SNAPSHOT_DAYS && days.at(-1)?.date === latest, have: days.length, calls, stopReason }
}

/**
 * 후보 EI §12.3 — 하루치(J) 두 시장 스냅샷을 캐시에 채운다. 캐시에 없는(또는 손상된) 시장만 `krxGet` 1회씩
 * (⛔ `RETRY_DELAY_MS` 대기 없음 — 2단계 시간 예산 · 재시도·폴백 없음). 검증(`snapshotRows`) 통과분만 저장한다.
 * ⛔ 0행을 휴장 `[]` 로 저장하지 않는다(J 는 직전 거래일 = 0행은 미게시). 캐시 쓰기 주체는 이 모듈 하나다.
 * @returns {Promise<{ ok: boolean, reason: string|null, calls: number }>} reason ∈ EMPTY(미게시) · KEY_MISSING · FETCH_FAILED · KEY_REJECTED · PARTIAL · BAD_RESPONSE
 */
export async function fetchSnapshotDay({ key, fetchImpl, ymd }) {
  let calls = 0
  let reason = null
  for (const m of MARKETS) {
    const have = readSnapshot(m, ymd)
    if (Array.isArray(have) && have.length > 0) continue
    if (Array.isArray(have)) {
      reason ??= 'EMPTY' // 휴장 표기 `[]` — 직전 거래일에는 판정할 행이 없다(덮어쓰지 않는다)
      continue
    }
    const k = typeof key === 'string' ? key.trim() : ''
    if (!k) {
      reason ??= 'KEY_MISSING'
      continue
    }
    calls++
    const r = await krxGet(fetchImpl, k, PATH_OF[m], ymd)
    if (!r.ok) {
      process.stderr.write(`[leader-l1] ${m} ${ymd} 조회 실패 — ${r.reason} · ${r.detail}\n`)
      reason ??= r.reason
      continue
    }
    const v = snapshotRows(r.rows, ymd, m)
    if (!v.ok) {
      process.stderr.write(`[leader-l1] ${m} ${ymd} 응답 거부 — ${v.reason}(${r.rows.length}행) · 저장하지 않는다\n`)
      reason ??= v.reason
      continue
    }
    writeJSON(snapPath(m, ymd), v.rows)
  }
  return { ok: reason === null, reason, calls }
}

/**
 * 후보 EI §12.3 — `endYmd` 부터 거꾸로 비어 있지 않은 날 `n` 개(오래된 → 최근). 휴장 `[]`(두 시장 모두)는 건너뛴다.
 * 하나라도 부재·손상·한 시장만 빈 날 = `null`(부분 원천 판정 금지 · 받지 않는다 — 읽기 전용).
 */
export function readSnapshotWindow(endYmd, n) {
  const out = []
  let cursor = new Date(`${isoOf(endYmd)}T00:00:00Z`)
  let ymd = endYmd
  while (out.length < n) {
    const rows = {}
    for (const m of MARKETS) {
      const v = readSnapshot(m, ymd)
      if (!Array.isArray(v)) return null
      rows[m] = v
    }
    const empties = MARKETS.filter((m) => rows[m].length === 0).length
    if (empties === 0) out.push({ date: ymd, KOSPI: rows.KOSPI, KOSDAQ: rows.KOSDAQ })
    else if (empties !== MARKETS.length) return null
    cursor = previousTradingDay(cursor)
    ymd = ymdOf(cursor)
  }
  return out.reverse()
}

/** R2-8 — 창 첫날보다 `PRUNE_SLACK_DAYS` 거래일 넘게 오래된 스냅샷 파일을 지운다(원천이 완전할 때만 부른다). */
function pruneSnapshots(oldestYmd) {
  let cut = new Date(`${isoOf(oldestYmd)}T00:00:00Z`)
  for (let i = 0; i < PRUNE_SLACK_DAYS; i++) cut = previousTradingDay(cut)
  const cutYmd = ymdOf(cut)
  const dir = cachePath('krx-daily')
  let n = 0
  for (const f of existsSync(dir) ? readdirSync(dir) : []) {
    const m = /^(KOSPI|KOSDAQ)-(\d{8})\.json$/.exec(f)
    if (m && m[2] < cutYmd) {
      unlinkSync(cachePath('krx-daily', f))
      n++
    }
  }
  if (n) process.stderr.write(`[leader-l1] 오래된 스냅샷 ${n}개 정리(${cutYmd} 이전)\n`)
}

/** KOSPI 마스터 → 업종 맵 · 없거나 판독 실패 = null(→ `LEAD_ON=false` · 신규 0 · 보수 방향 · D3). */
function loadSectorMap() {
  try {
    const text = new TextDecoder('euc-kr').decode(unzipFirstEntry(readFileSync(masterZipPath())))
    const m = masterSectorMap(text, MASTER_PART2_LEN)
    return m.size > 0 ? m : null
  } catch (e) {
    process.stderr.write(`[leader-l1] 업종 마스터 판독 실패 (${e.code ?? e.name}) — LEAD_ON=false\n`)
    return null
  }
}

// ---------------------------------------------------------------------------
// R11 중단 기준 감시 (순수)
// ---------------------------------------------------------------------------

const monthShift = (ym, k) => {
  const d = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7) - 1 + k, 1))
  return d.toISOString().slice(0, 7)
}

/**
 * 중단 기준 판정 — 알림 목록 + 다음 래치. ⛔ 자동 중단 없음(알림만).
 * ① 누적(실현 + 평가) ≤ −15% × 배정 자금 A → 1회(`cumLossAlertedOn`) · 평가가 없는 L1 보유·B 미확정이면 ① 생략.
 * ② 직전 완료 3개월(KST 체결월) L1 실현 합이 세 달 모두 < 0 → 1회(`monthlyAlertedFor` = 마지막 달) · 실현 0건 달은 손실이 아니다.
 * @param rows trades.jsonl 행(실거래 파티션만 쓴다 · `!dryRun`)
 */
export function leaderStopCheck({ rows, positions, strategy, dailyRisk, today, latch }) {
  const orders = new Map()
  for (const r of rows) if (r && !r.event && !r.dryRun && r.orderId != null) orders.set(`${r.orderId}|${r.ticker}`, r)
  let realized = 0
  let unpriced = 0
  const byMonth = new Map()
  for (const r of rows) {
    if (r?.event !== 'FILL_CONFIRMED' || r.side !== 'sell' || r.dryRun || !(Number.isInteger(r.filledQty) && r.filledQty > 0)) continue
    if (orders.get(`${r.orderId}|${r.ticker}`)?.strategyKey !== LEADER_L1_KEY) continue
    if (!fin(r.realizedPnl)) {
      unpriced++
      continue
    }
    realized += r.realizedPnl
    const t = Date.parse(r.ts)
    if (Number.isNaN(t)) continue
    const ym = kstParts(new Date(t)).isoDate.slice(0, 7)
    byMonth.set(ym, (byMonth.get(ym) ?? 0) + r.realizedPnl)
  }
  const next = { ...(latch && typeof latch === 'object' ? latch : {}) }
  const alerts = []
  const notes = []
  // ①
  const l1 = (Array.isArray(positions) ? positions : []).filter(isLeaderL1Position)
  const priced = Array.isArray(positions) && l1.every((p) => fin(p.lastPrice) && p.lastPrice > 0 && fin(p.avgPrice) && Number.isInteger(p.qty))
  const cap = strategyCapacity(strategy)
  const pct = strategy?.position_size_pct
  const B = dailyRisk?.date === today && dailyRisk?.dryRun === false && fin(dailyRisk?.baseEquityKRW) && dailyRisk.baseEquityKRW > 0 ? dailyRisk.baseEquityKRW : null
  if (!priced) notes.push(Array.isArray(positions) ? '평가가 없는 L1 보유 — 누적 손실 감시 생략' : '포지션 판독 실패 — 누적 손실 감시 생략')
  else if (cap === null || !(fin(pct) && pct > 0)) notes.push('L1 전략 행(정원·비중) 판독 불가 — 누적 손실 감시 생략')
  else if (B === null) notes.push('오늘 기준자산 미확정 — 누적 손실 감시 생략')
  else {
    const A = (cap * pct * B) / 100
    const cum = realized + l1.reduce((a, p) => a + (p.lastPrice - p.avgPrice) * p.qty, 0)
    if (A > 0 && cum * 100 <= CUM_LOSS_LIMIT_PCT * A && !next.cumLossAlertedOn) {
      next.cumLossAlertedOn = today
      alerts.push(`누적 손익 ${Math.round(cum).toLocaleString('ko-KR')}원 ≤ 배정 자금 ${Math.round(A).toLocaleString('ko-KR')}원의 −15%`)
    }
  }
  // ②
  const cur = today.slice(0, 7)
  const months = [3, 2, 1].map((k) => monthShift(cur, -k))
  if (months.every((m) => (byMonth.get(m) ?? 0) < 0) && next.monthlyAlertedFor !== months[2]) {
    next.monthlyAlertedFor = months[2]
    alerts.push(`3개월 연속 월간 손실(${months.join('·')})`)
  }
  if (unpriced) notes.push(`실현손익 미상 L1 매도 ${unpriced}건 — 합계에서 뺐다`)
  return { alerts, notes, latch: next, realized }
}

// ---------------------------------------------------------------------------
// 실행
// ---------------------------------------------------------------------------

const STOP_GUIDE = '자동 중단 없음 · 사용자 판정(GUI 매핑에서 L1 을 빼면 신규 편입 중단 · 보유는 고정 손절·주간 교체로 정리)'

/** 판정 파일 쓰기 — 같은 값이면 `generatedAt` 까지 그대로 둔다(재실행 동일 바이트 · 결정론). 원자적 쓰기. */
export function writeJudgment(path, doc) {
  let prev = null
  try {
    prev = readJSON(path)
  } catch {
    prev = null
  }
  if (prev && typeof prev === 'object') {
    const { generatedAt: _a, ...p } = prev
    const { generatedAt: _b, ...d } = doc
    if (JSON.stringify(p) === JSON.stringify(d)) return false
  }
  writeJSON(path, doc)
  return true
}

/**
 * 한 실행 — 수집 → (판정일이면) 판정 → 감시. 반환 `lines` 는 마커 없는 본문(호출부가 `LEADER_LINE_MARKER` 를 붙인다).
 * 의존성 주입은 게이트용이다(시각·fetch·대기). 운영 경로는 CLI 기본값.
 */
export async function runLeaderL1({ now = new Date(), fetchImpl = fetch, key = process.env[KRX_KEY_ENV], sleep = (ms) => new Promise((r) => setTimeout(r, ms)), clock = Date.now } = {}) {
  const lines = []
  const sched = judgmentSchedule(now)
  const k = typeof key === 'string' ? key.trim() : ''
  if (!k) {
    lines.push('⚪ 주도주 L1 — KRX_API_KEY 미설정 · 이번 판정 생략')
  } else {
    const col = await collectSnapshots({ key: k, fetchImpl, now, sleep, clock })
    process.stderr.write(`[leader-l1] 원천 ${col.have}/${SNAPSHOT_DAYS}일 · 이번 호출 ${col.calls}건${col.stopReason ? ` · 중단: ${col.stopReason}` : ''}\n`)
    if (col.complete) pruneSnapshots(col.days[0].date)
    if (sched.judgeDay) {
      if (!col.complete) {
        lines.push(`⏳ 주도주 L1 — 원천 수집 중 ${col.have}/${SNAPSHOT_DAYS}${col.stopReason ? ` (${col.stopReason})` : ''} · 이번 판정 생략`)
      } else if (col.days.at(-1).date !== sched.J.replaceAll('-', '')) {
        lines.push(`⏳ 주도주 L1 — 원천 마지막 날 ${col.days.at(-1).date} ≠ 기준일 ${sched.J} · 이번 판정 생략`)
      } else {
        const r = judgeL1({ days: col.days, sectors: loadSectorMap() })
        if (!r.ok) {
          lines.push(`⚠️ 주도주 L1 — 판정 불가(${r.reason}) · 이번 주 신규 편입 없음`)
        } else {
          const doc = {
            version: JUDGMENT_VERSION,
            rule: JUDGMENT_RULE,
            judgedOn: sched.F,
            basisDate: isoOf(r.basisDate),
            effectiveDate: sched.E,
            leadOn: r.leadOn,
            lead: r.lead,
            top: r.top,
            universeSize: r.universeSize,
            missingBase: r.missingBase,
            generatedAt: new Date().toISOString(),
          }
          writeJudgment(judgmentPath(sched.E), doc)
          lines.push(
            `🔵 주도주 L1 판정 — 기준 ${doc.basisDate.slice(5)} 종가 · ${sched.E.slice(5)} 체결 · ` +
              `LEAD_ON ${r.leadOn ? '켜짐(신규 편입)' : `꺼짐(${r.lead.reason} · 교체 매도만)`} · ` +
              `상위 5: ${r.top.map((x) => x.name).join('·')}`,
          )
        }
      }
    }
  }

  // R11 — 매 실행(키와 무관 · KRX 0).
  let rows = null
  try {
    rows = readJSONL(statePath('trades.jsonl'))
  } catch (e) {
    lines.push(`⚠️ 주도주 L1 — 체결 기록 판독 실패(${e.name}) · 중단 기준 감시 생략`)
  }
  if (rows) {
    let positions = null
    try {
      positions = readJSON(positionsPath(false))?.positions ?? []
    } catch (e) {
      process.stderr.write(`[leader-l1] 포지션 판독 실패 (${e.name}) — 누적 손실 감시 생략\n`)
    }
    let dailyRisk = null
    try {
      dailyRisk = readJSON(statePath('daily-risk.json'))
    } catch {
      dailyRisk = null
    }
    let latch = {}
    try {
      latch = readJSON(alertsPath()) ?? {}
    } catch {
      latch = {}
    }
    const chk = leaderStopCheck({
      rows,
      positions, // null = 판독 실패(① 생략)
      strategy: loadStrategies()?.[LEADER_L1_KEY] ?? null,
      dailyRisk,
      today: kstParts(now).isoDate,
      latch,
    })
    for (const n of chk.notes) process.stderr.write(`[leader-l1] ${n}\n`)
    if (chk.alerts.length > 0) {
      // 래치를 먼저 남긴다 — 실패해도 알림은 낸다(조용한 누락이 더 나쁘다 · 다음 실행이 한 번 더 알릴 수 있다).
      try {
        writeJSON(alertsPath(), chk.latch)
      } catch (e) {
        process.stderr.write(`[leader-l1] 중단 기준 래치 기록 실패 (${e.code ?? e.name}) — 다음 실행에 다시 알릴 수 있다\n`)
      }
      for (const a of chk.alerts) lines.push(`⚠️ 주도주 L1 중단 기준 도달 — ${a} · ${STOP_GUIDE}`)
    }
  }
  return { lines, schedule: sched }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const extra = process.argv.slice(2)
  if (extra.length) {
    process.stderr.write(`알 수 없는 인자: ${extra.join(' ')} — 인자 없이 실행한다\n`)
    process.exit(1)
  }
  try {
    const { lines } = await runLeaderL1()
    for (const l of lines) process.stdout.write(`${LEADER_LINE_MARKER}${l}\n`)
  } catch (e) {
    process.stderr.write(`[leader-l1] 실패 — ${e.message}\n`)
    process.exitCode = 1
  }
}
