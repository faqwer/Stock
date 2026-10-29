/**
 * 후보 K — OpenDART 공시검색으로 2단계 신규 진입 후보를 **빼기만** 한다 (스펙 `WORK-2026-10-29-k-dart-disclosure-exclusion.md`).
 *
 * 소비자는 `build-plan.mjs` 2단계 후보 루프 하나다(§2 (b)). ⛔ 1단계·`apply-plan`·`engine/` 에서 부르지 마라(`G-K7`).
 *
 * ★ **인증키가 쿼리스트링(`crtfc_key`)에 있다 → 요청 URL 자체가 비밀이다**(§1.2 D2 · CLAUDE.md `AK` 텔레그램 URL 과 같은 결).
 *   URL·키·`e.message`·`e.cause`(undici 오류가 요청 정보를 품을 수 있다)를 어디에도 출력하지 않는다 —
 *   모든 실패는 상태 코드(`DART_STATUS`)로만 바뀐다(`G-K4`).
 * ★ **던지지 않는다.** 실패는 fail-open(Q7) — 배제 생략 + 텔레그램 경고. 부분 결과로 배제하지 않는다(R3-7).
 * ★ **페이지는 직렬로만 부른다** — FAQ: 분당 1,000회 이상이면 IP 1시간 차단(D17). ⛔ 병렬 발사 금지.
 * ★ 키 미설정은 실패가 아니다(`AJ`·`AK` 미설정 규약) — 호출 0 · 배제 0 · exit code 불변.
 *
 * 실측 CLI(R6): node --env-file=.env scripts/dart-disclosures.mjs --probe [--days N]
 */

import { pathToFileURL } from 'node:url'
import { kstParts } from '../engine/calendar.mjs'
import { httpTimeoutMs } from '../engine/httpTimeout.mjs'

const DART_LIST_URL = 'https://opendart.fss.or.kr/api/list.json'
/** Q6 — B 주요사항보고 · I 거래소공시 */
export const DART_TYPES = Object.freeze(['B', 'I'])
/** Q5 — 조회 창 `today` − 7 달력일 ~ `today` */
export const DART_WINDOW_DAYS = 7
/** R3-4 — 유형별 `total_page` 합계 상한. S-2 실측으로 조정한다(권고 60). */
export const DART_MAX_PAGES = 60
/** R3-3 — 조회 전체 예산. 2단계 소요 상한(10분)에 비해 작다. */
export const DART_TOTAL_BUDGET_MS = 60_000
const DART_PAGE_COUNT = 100 // D8 최대

/**
 * §4 P1~P14 + 2회차(S-3 실측 2026-10-29) — **정규화된** 보고서명 부분 문자열. 여기 1곳만 고친다.
 * ⛔ P16 `최대주주변경`·P17 `전환가액의조정` 은 보류(사용자 판정 Q6) — 넣지 마라. P15 는 제목으로 못 잡는다.
 */
export const EXCLUDE_PATTERNS = Object.freeze([
  '유상증자결정', // P1
  '전환사채권발행결정', // P2
  '신주인수권부사채권발행결정', // P3
  '교환사채권발행결정', // P4
  '감자결정', // P5
  '회생절차개시', '파산신청', // P6 — 2회차: 신청·결정 모두(실측 `회생절차개시결정`)
  '부도발생', '채권은행등의관리절차개시', // P7
  '해산사유발생', // P8
  '영업정지', // P9
  '횡령배임', // P10 — 2회차: 발생·사실확인·진행사항 모두(실측 `횡령ㆍ배임혐의진행사항`)
  '상장폐지', '상장적격성실질심사', '정리매매', // P11 — 2회차: 실질심사·정리매매(제목에 `상장폐지` 가 없다)
  '관리종목지정', // P12
  '매매거래정지', // P13
  '불성실공시법인지정', // P14
  '회계처리기준위반', // P18(2회차) — 증선위 검찰고발·조회공시 요구
])

/**
 * 2회차 — 판정 전에 지우는 **해제·기각·해소** 문구. 지운 뒤 남은 글자에 다른 패턴이 있으면 그대로 배제한다
 * (예: `주권매매거래정지해제(상장폐지에따른정리매매개시)` → `상장폐지`·`정리매매` 로 배제 유지).
 */
export const NEUTRAL_PHRASES = Object.freeze(['매매거래정지해제', '파산신청기각', '파산신청사유해소'])
/** 2회차 — 상장사 본인이 아니라 자회사·종속회사 사건이면 배제하지 않는다. */
export const SUBSIDIARY_MARKERS = Object.freeze(['자회사의주요경영사항', '종속회사의주요경영사항'])

/** R3 상태 — 원천 1곳. `FAILURE` 는 배제를 비우고 경고 줄을 낸다. */
export const DART_STATUS = Object.freeze({
  OK: 'OK',
  UNCONFIGURED: 'UNCONFIGURED',
  KEY_INVALID: 'KEY_INVALID',
  LIMIT: 'LIMIT',
  TIMEOUT: 'TIMEOUT',
  TRUNCATED: 'TRUNCATED',
  FAILED: 'FAILED',
})
const FAILURE_KO = Object.freeze({
  KEY_INVALID: 'OpenDART 키 확인 — 재동의·휴면 복구 5일',
  LIMIT: '일일 한도 초과',
  TIMEOUT: '시간 초과',
  TRUNCATED: '페이지 상한 초과',
  FAILED: '조회 실패',
})
export const isDartFailure = (status) => Object.hasOwn(FAILURE_KO, status)
const KEY_CODES = new Set(['010', '011', '012', '901'])

/** build-plan stdout → premarket 2단계 알림 줄 전달 마커(계획 파일에 보고서명을 싣지 않기 위해 · R4-4). */
export const DART_LINE_MARKER = '[dart-line] '

// 외부 문자열(DART 보고서명) 표시용 — 제어·제로폭·bidi 제거(텔레그램·로그 위장 방지 · M `shadowExcerpt` 와 같은 결).
const clean = (v, n) =>
  [...String(v).replace(/[\u0000-\u001F\u007F-\u009F​-‏‪-‮⁠-⁩﻿]/g, '')].slice(0, n).join('')

/** R2-5 — D12 머리표 `[...]` 제거 · 공백 제거 · 가운뎃점(`ㆍ`·`·`)·마침표 제거. */
export function normalizeReportName(s) {
  return String(s).replace(/^(\s*\[[^\]]*\])+/, '').replace(/[\sㆍ·.]/g, '')
}

/** 배제 판정 1곳(`flagRows`·`--probe` 공용) — 걸린 패턴 또는 `null`. */
export function excludedBy(reportName) {
  let norm = normalizeReportName(reportName)
  if (SUBSIDIARY_MARKERS.some((m) => norm.includes(m))) return null
  for (const n of NEUTRAL_PHRASES) norm = norm.split(n).join('')
  return EXCLUDE_PATTERNS.find((p) => norm.includes(p)) ?? null
}

/**
 * R2-4·5 순수 판정 — 후보 티커의 행만 · `rcept_no` 중복 제거 · 패턴 포함 시 배제.
 * 같은 티커 여러 건은 가장 최근(`rcept_dt` 큰 · 동률 `rcept_no` 큰) 1건을 사유로. 철회(`rm` 철)도 배제(Q8).
 */
export function flagRows(rows, tickers) {
  const set = new Set([...tickers].map(String))
  const seen = new Set()
  const best = new Map()
  for (const r of rows) {
    if (r === null || typeof r !== 'object') continue
    const { stock_code: tk, report_nm: nm, rcept_no: no, rcept_dt: dt } = r
    if (typeof tk !== 'string' || tk === '' || !set.has(tk) || typeof nm !== 'string' || typeof no !== 'string') continue
    if (seen.has(no)) continue
    seen.add(no)
    if (!excludedBy(nm)) continue
    const d = typeof dt === 'string' ? dt : ''
    const prev = best.get(tk)
    if (!prev || d > prev.rceptDt || (d === prev.rceptDt && no > prev.no)) best.set(tk, { reportName: clean(nm, 100), rceptDt: d, no })
  }
  return new Map([...best].map(([tk, { reportName, rceptDt }]) => [tk, { reportName, rceptDt }]))
}

function windowOf(today, days) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(today))) return null
  const end = Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1, +today.slice(8, 10))
  const fmt = (t) => new Date(t).toISOString().slice(0, 10).replaceAll('-', '')
  return { bgn: fmt(end - days * 86_400_000), end: fmt(end) }
}

/**
 * 창 안 B·I 전 페이지를 **직렬로** 읽는다. 반환 `{ status, rows, pages, perType }` — 던지지 않는다.
 * `perType` 은 probe 표시용(첫 페이지 기준 `total_count`·`total_page`·소요).
 */
async function scanWindow({ key, today, days, fetchImpl, now }) {
  const rows = []
  const perType = []
  let pages = 0
  const out = (status) => ({ status, rows: status === DART_STATUS.OK ? rows : [], pages, perType })
  try {
    const win = windowOf(today, days)
    if (!win) return out(DART_STATUS.FAILED)
    const deadline = now() + DART_TOTAL_BUDGET_MS
    const perReq = httpTimeoutMs('DART_TIMEOUT_MS', 8000)
    const totals = {}
    for (const ty of DART_TYPES) {
      const t0 = now()
      let totalPage = 1 // 첫 응답 전에는 1쪽만 안다
      for (let p = 1; p <= totalPage; p++) {
        const remaining = deadline - now()
        if (remaining <= 0) return out(DART_STATUS.TIMEOUT)
        const url = new URL(DART_LIST_URL)
        // D10 — `desc` 고정: 조회 중 새 공시가 붙으면 항목이 뒤로 밀려 중복은 생겨도 누락은 없다(⛔ asc 금지).
        for (const [k, v] of Object.entries({
          crtfc_key: key, bgn_de: win.bgn, end_de: win.end, pblntf_ty: ty,
          page_no: String(p), page_count: String(DART_PAGE_COUNT), sort: 'date', sort_mth: 'desc',
        })) url.searchParams.set(k, v)
        pages++
        const res = await fetchImpl(url, { signal: AbortSignal.timeout(Math.min(perReq, remaining)) })
        if (!res || !res.ok) return out(DART_STATUS.FAILED)
        const j = await res.json()
        const st = j?.status
        if (KEY_CODES.has(st)) return out(DART_STATUS.KEY_INVALID)
        if (st === '020') return out(DART_STATUS.LIMIT)
        if (st === '013') break // D13 — 0건이지 실패가 아니다
        if (st !== '000' || !Array.isArray(j.list) || !Number.isInteger(j.total_page) || j.total_page < 0) return out(DART_STATUS.FAILED)
        // 조회 중 늘어난 쪽수도 따라간다(desc 밀림) — 합계가 상한을 넘으면 더 부르지 않는다(부분 결과 = 미지).
        totalPage = Math.max(totalPage, j.total_page)
        totals[ty] = totalPage
        if (p === 1) perType.push({ type: ty, totalCount: j.total_count, totalPage })
        if (Object.values(totals).reduce((s, n) => s + n, 0) > DART_MAX_PAGES) return out(DART_STATUS.TRUNCATED)
        rows.push(...j.list)
      }
      if (perType.at(-1)?.type === ty) perType.at(-1).ms = now() - t0
      else perType.push({ type: ty, totalCount: 0, totalPage: 0, ms: now() - t0 })
    }
    return out(DART_STATUS.OK)
  } catch (e) {
    // ⛔ e.message·e.cause 를 쓰지 마라 — 요청 URL(키)이 섞일 수 있다. 이름으로만 가른다.
    return out(e?.name === 'TimeoutError' || e?.name === 'AbortError' ? DART_STATUS.TIMEOUT : DART_STATUS.FAILED)
  }
}

/**
 * R2 — `{ status, flagged: Map<ticker, { reportName, rceptDt }>, pages }`. ⛔ 던지지 않는다.
 * 실패 상태에서는 `flagged` 가 비어 있다(앞 페이지에서 찾은 배제도 버린다 · R3-7).
 */
export async function fetchDisclosureFlags({ tickers, today, env = process.env, fetchImpl = globalThis.fetch, now = Date.now }) {
  const empty = (status, pages = 0) => ({ status, flagged: new Map(), pages })
  try {
    const key = typeof env?.DART_API_KEY === 'string' ? env.DART_API_KEY.trim() : ''
    if (key === '') return empty(DART_STATUS.UNCONFIGURED)
    const list = [...new Set([...tickers].map(String).filter((t) => t !== ''))]
    if (list.length === 0) return empty(DART_STATUS.OK)
    const s = await scanWindow({ key, today, days: DART_WINDOW_DAYS, fetchImpl, now })
    if (s.status !== DART_STATUS.OK) return empty(s.status, s.pages)
    return { status: DART_STATUS.OK, flagged: flagRows(s.rows, list), pages: s.pages }
  } catch {
    return empty(DART_STATUS.FAILED)
  }
}

/** R1·R5-1 로그 마커 — URL·키 없음. */
export function statusMarker(r) {
  return r?.status === DART_STATUS.UNCONFIGURED ? '[dart] status=UNCONFIGURED' : `[dart] status=${r?.status} pages=${r?.pages}`
}

/**
 * R5 — 2단계 완료 알림 1줄 · **순수 · 던지지 않는다 · `string | null`**. 미설정 → null.
 * `excluded` 는 build-plan 이 실제로 뺀 후보 `[{ ticker, name, reportName }]`(판정 전 정원 마감으로 안 본 종목은 없다).
 */
export function disclosureLine(r, excluded) {
  try {
    if (r?.status === DART_STATUS.OK) {
      const ex = Array.isArray(excluded) ? excluded : []
      if (ex.length === 0) return '📑 공시 점검 0건'
      const items = ex.slice(0, 5).map((e) => `${clean(e.name || e.ticker, 30)}(${clean(e.reportName, 20)})`)
      return `📑 공시 배제 ${ex.length}종목: ${items.join(' · ')}${ex.length > 5 ? ` 외 ${ex.length - 5}` : ''}`
    }
    if (isDartFailure(r?.status)) return `⚠️ 공시 점검 실패(${FAILURE_KO[r.status]}) — 배제 없이 진행`
    return null
  } catch {
    return null
  }
}

/** premarket — build-plan stdout 에서 마지막 알림 줄. 없으면 null · 던지지 않는다. */
export function lineFromStdout(stdout) {
  try {
    const ls = String(stdout ?? '').split(/\r?\n/).filter((l) => l.startsWith(DART_LINE_MARKER))
    return ls.length > 0 ? ls.at(-1).slice(DART_LINE_MARKER.length) : null
  } catch {
    return null
  }
}

/** R6 — 사용자 PC 실측(S-1~S-5). ⛔ URL·키·전체 응답 출력 금지. exit: 키 없음 0(마커) · 실패 1 · 정상 0. */
async function probe(argv) {
  const di = argv.indexOf('--days')
  const days = di >= 0 ? Number(argv[di + 1]) : DART_WINDOW_DAYS
  if (!Number.isInteger(days) || days < 0) {
    process.stderr.write(`--days 는 0 이상 정수여야 한다 (받은 값: ${clean(argv[di + 1], 20)})\n`)
    return 2
  }
  const key = typeof process.env.DART_API_KEY === 'string' ? process.env.DART_API_KEY.trim() : ''
  if (key === '') {
    console.log(statusMarker({ status: DART_STATUS.UNCONFIGURED }))
    return 0
  }
  const p = kstParts()
  const today = `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`
  const t0 = Date.now()
  const s = await scanWindow({ key, today, days, fetchImpl: globalThis.fetch, now: Date.now })
  console.log(`조회 창 ${days}일 (끝 ${today}) · 상태 ${s.status} · 페이지 ${s.pages} · 총 ${Date.now() - t0}ms`)
  for (const t of s.perType) console.log(`  유형 ${t.type}: total_count=${t.totalCount} total_page=${t.totalPage}${t.ms === undefined ? '' : ` ${t.ms}ms`}`)
  if (s.status !== DART_STATUS.OK) return 1
  const names = [...new Set(s.rows.map((r) => (typeof r?.report_nm === 'string' ? clean(r.report_nm, 200) : null)).filter((v) => v !== null))].sort()
  const hit = s.rows.filter((r) => typeof r?.report_nm === 'string' && excludedBy(r.report_nm))
  console.log(`보고서명 고유값 ${names.length}개 (원문):`)
  for (const n of names) console.log(`  ${n}`)
  console.log(`패턴 일치 ${hit.length}건 (전 종목 · 중복 포함)`)
  return 0
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  if (!process.argv.includes('--probe')) {
    process.stderr.write('사용: node --env-file=.env scripts/dart-disclosures.mjs --probe [--days N]\n')
    process.exit(2)
  }
  probe(process.argv.slice(2)).then(
    (code) => process.exit(code),
    () => {
      // ⛔ 원본 예외를 출력하지 마라(URL·키 비유출).
      process.stderr.write('[dart] probe 내부 오류\n')
      process.exit(1)
    },
  )
}
