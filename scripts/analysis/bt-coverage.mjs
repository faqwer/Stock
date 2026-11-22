/**
 * 후보 `DU` R5-1 — 백테스트 원천 결측 판정 1벌 (fs 읽기만 · 호출 0 · 쓰기 0) (2026-11-12)
 * 스펙: docs/archive/WORK-2026-11-12-du-gui-backtest-tab-spec.md
 *
 * 소비자: `ds-account-run.mjs --coverage`·`--single`(결측 사전 검사) · `l-backtest.mjs` 백필(같은 `[]` 판정).
 * ⛔ 판정 사본을 만들지 마라 — 러너의 "갭 원천 거부" 와 수집기의 "다시 받을 날" 이 갈라지면 버튼을 눌러도 결측이 안 줄거나(무한 BT_MISSING),
 *    러너가 갭 원천으로 돈다.
 * 날짜: 입력·출력 ISO(YYYY-MM-DD) · 파일명은 YYYYMMDD.
 * 면책: 분석 도구이며 투자 자문이 아니다. 과거 재현은 미래 성과를 보장하지 않는다.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { isTradingDay, kstParts, previousTradingDay } from '../../engine/calendar.mjs'

export const RAW_SVCS = ['KOSPI', 'KOSDAQ', 'IDX_KOSPI', 'IDX_KOSDAQ']
export const EXT_SVCS = ['KOSPI', 'KOSDAQ']
/** R1-2 — 지표 251봉·L1 316일 창의 선행 구간(평가 시작 달에서 17개월 전 달의 1일). */
export const LEAD_MONTHS = 17
export const RECENT_REFUSE_DAYS = 10 // 장후 수집기(`collect-backtest-data.mjs` KRX_DAYS)와 같은 창

const ISO_RE = /^\d{4}-\d{2}-\d{2}$/
export const isIso = (v) => typeof v === 'string' && ISO_RE.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v
export const compact = (iso) => iso.replaceAll('-', '')
export const isoOf = (d8) => `${d8.slice(0, 4)}-${d8.slice(4, 6)}-${d8.slice(6, 8)}`

/** `2024-01-02` → `2022-08-01`(현행 러너 상수 LOAD_FROM 과 같다). */
export function loadFromOf(from) {
  const d = new Date(Date.UTC(Number(from.slice(0, 4)), Number(from.slice(5, 7)) - 1 - LEAD_MONTHS, 1))
  return d.toISOString().slice(0, 10)
}

/** 마지막으로 게시됐을 수 있는 날 = 직전 거래일(KST · KRX 는 익일 게시). 그 뒤 평일은 "결측" 이 아니라 "아직 없음" 이다(RANGE_END 가 말한다). */
export function lastPublishedDay(now = new Date()) {
  return kstParts(previousTradingDay(now)).isoDate
}

/** 달력상 최근 N 거래일(오늘이 거래일이면 포함) — 그 안의 0행은 휴장이 아니라 미게시일 수 있다(R5-3). */
export function recentTradingDays(now = new Date(), n = RECENT_REFUSE_DAYS) {
  const out = []
  if (isTradingDay(now)) out.push(kstParts(now).isoDate)
  let d = now
  while (out.length < n) {
    d = previousTradingDay(d)
    out.push(kstParts(d).isoDate)
  }
  return new Set(out)
}

/**
 * R5-1 ③ — 이 날의 `[]` 파일은 휴장이 아니라 결측인가 = 달력상 최근 10거래일(R5-3 · 미게시를 휴장으로 캐시했을 수 있는 창).
 * ⚠️ 스펙 원안은 "달력 휴장일 표가 덮는 연도의 거래일 전부" 였으나, 표에 없는 실제 휴장(2026-06-03 지방선거 · 2026-07-17 제헌절 — 원천 `[]`)이
 *    영구 결측이 되어 그 기간의 `--single` 이 늘 BT_MISSING 이 된다(다시 받아도 0행) → 창으로 좁혔다(스펙 "구현 중 발견" 1).
 * ponytail: 창 밖의 묵은 `[]`(장후 수집기가 안 돈 날의 옛 미게시 캐시)는 휴장으로 본다 — 표가 완전해지면 연도 축으로 넓힐 수 있다.
 */
export function emptyIsGap(iso, recent) {
  return recent.has(iso)
}

/** `[]` 파일인가(크기로 먼저 거른다 — 종목 파일은 수백 KB 라 전부 읽지 않는다). 없음 = false. */
export function isEmptyFile(path) {
  try {
    if (statSync(path).size > 8) return false
    return readFileSync(path, 'utf8').trim() === '[]'
  } catch {
    return false
  }
}

const datesOf = (dir, svc) => {
  try {
    return readdirSync(dir).filter((f) => f.startsWith(`${svc}-`) && f.endsWith('.json')).map((f) => f.slice(svc.length + 1, svc.length + 9)).filter((d) => /^\d{8}$/.test(d)).sort()
  } catch {
    return []
  }
}

/** 원천 범위 — KOSPI 파일 중 `[]` 가 아닌 첫·마지막 날(ISO · 없으면 null). */
export function sourceRange({ rawDir, extDir }) {
  const ends = (dir) => {
    const ds = datesOf(dir, 'KOSPI')
    const first = ds.find((d) => !isEmptyFile(join(dir, `KOSPI-${d}.json`)))
    const last = ds.findLast((d) => !isEmptyFile(join(dir, `KOSPI-${d}.json`)))
    return [first ? isoOf(first) : null, last ? isoOf(last) : null]
  }
  return { raw: ends(rawDir), rawExt: ends(extDir) }
}

/**
 * R5-1 — `[loadFrom(from), min(to, 직전 거래일)]` 평일의 결측.
 *   ① raw/ 4서비스 중 파일 없음 = raw 결측 ③ 최근 10거래일인데 raw/KOSPI `[]` = raw 결측(`emptyIsGap`)
 *   ② raw/KOSPI 가 `[]` 가 아닌데 raw-ext KOSPI·KOSDAQ 중 파일 없음 = ext 결측 · 그 밖 `[]` = 휴장
 *   ④ EK-1(etfDir 를 줄 때만) raw/KOSPI 가 `[]` 가 아닌데 raw-etf `ETF-` 파일 없음 = etf 결측 — 표시·[KRX 에서 받기] 대상일 뿐
 *      러너의 갭 거부(BT_MISSING = raw+ext)에는 들어가지 않는다(주식 백테스트는 ETF 를 읽지 않는다). 파일 존재만 본다(행 판독 0).
 * 반환 ISO: { range:[loadFrom, to], checkedTo, raw:{count,first,last}, ext:{count,first,last}, etf?:{count,first,last}, sourceRange }
 */
export function coverage({ from, to, rawDir, extDir, etfDir = null, now = new Date() }) {
  if (!isIso(from) || !isIso(to) || from > to) throw new Error(`기간 형식 오류 (from=${from} · to=${to} · YYYY-MM-DD · from ≤ to)`)
  const start = loadFromOf(from)
  const lastPub = lastPublishedDay(now)
  const checkedTo = to < lastPub ? to : lastPub
  const recent = recentTradingDays(now)
  const has = (dir) => new Set(existsSync(dir) ? readdirSync(dir) : [])
  const rawHas = has(rawDir)
  const extHas = has(extDir)
  const etfHas = etfDir ? has(etfDir) : null
  const raw = { count: 0, first: null, last: null }
  const ext = { count: 0, first: null, last: null }
  const etf = { count: 0, first: null, last: null }
  const mark = (o, iso) => {
    o.count++
    o.first ??= iso
    o.last = iso
  }
  for (let d = new Date(`${start}T00:00:00Z`); d.toISOString().slice(0, 10) <= checkedTo; d.setUTCDate(d.getUTCDate() + 1)) {
    const w = d.getUTCDay()
    if (w === 0 || w === 6) continue
    const iso = d.toISOString().slice(0, 10)
    const d8 = compact(iso)
    if (RAW_SVCS.some((s) => !rawHas.has(`${s}-${d8}.json`))) {
      mark(raw, iso)
      continue
    }
    const kospiEmpty = isEmptyFile(join(rawDir, `KOSPI-${d8}.json`))
    if (kospiEmpty) {
      if (emptyIsGap(iso, recent)) mark(raw, iso)
      continue
    }
    if (EXT_SVCS.some((s) => !extHas.has(`${s}-${d8}.json`))) mark(ext, iso)
    if (etfHas && !etfHas.has(`ETF-${d8}.json`)) mark(etf, iso)
  }
  return { range: [start, to], checkedTo, raw, ext, ...(etfHas ? { etf } : {}), sourceRange: sourceRange({ rawDir, extDir }) }
}
