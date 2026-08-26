#!/usr/bin/env node
/**
 * Market Pulse 수집 — KOSPI · KOSDAQ · QQQ 최근 20영업일 종가
 *   docs/WORK-2026-08-24-t-x-market-pulse.md §3.1
 *
 * 흐름:
 *   KIS 3회(국내지수 2 + 해외 1) → state/market-pulse.json → Supabase market_pulse / _meta
 *                                          ↓                            ↓
 *                                      GUI 가 읽음                  웹이 읽음
 *
 * 사용:
 *   node --env-file=.env scripts/fetch-market-pulse.mjs [--dry-run] [--no-push]
 *
 * **장후 정산(15:40) 뒤 · 캔들 수집 앞에** 돈다(스펙 §3.1 · settle-day.mjs 훅).
 * 데몬은 이미 내려가 있는 시점이므로 KIS rate limiter 와 경합하지 않는다.
 *
 * **호출량**: 하루 3회 (KOSPI 1 + KOSDAQ 1 + QQQ 1). 20일 종가는 각 응답에 포함되므로
 * 추가 호출 없음. rate limiter (0.8건/초) 에서 약 4초.
 *
 * **드라이런**: `--dry-run` 이면 KIS 실호출 없이 픽스처로 처리, `state/market-pulse.dryrun.json`
 * 에만 쓰고 미러 push 도 건너뛴다. Supabase 파티션 축은 없다(§3.3 — 시장 사실).
 *
 * **트id — 2026-08-24 확인 (착수 첫 단계 · 스펙 §8)**
 *   국내: `FHPUP02120000` (inquire-index-daily-price) — market-indicators.mjs 가 이미 씀.
 *   해외: `HHDFS76240000` (dailyprice) — KIS 공식 예시(open-trading-api 저장소 dailyprice.py)로
 *         모의/실전 공통이며 QQQ(ETF, EXCD=NAS) 조회 가능함을 확인. 응답 필드는 `xymd`(YYYYMMDD)·
 *         `clos`(종가). 국내 응답의 `stck_bsop_date`·`bstp_nmix_prpr` 과는 다르다 — 소스별
 *         파서를 분리해 둔다.
 */

import { pathToFileURL } from 'node:url'

import { runningDaemonPid } from '../engine/daemonPid.mjs'
import { kstParts } from '../engine/calendar.mjs'
import { marketPulseFromFile } from '../engine/mirror/map.mjs'
import { statePath, writeJSON } from '../engine/state.mjs'

// ---------------------------------------------------------------------------
// 소스 정의
// ---------------------------------------------------------------------------
//
// 이름·시장·통화는 로컬 파일과 미러의 화면 표시용 원천이다. 여기서 한 번 정하고, 미러 매핑
// (map.mjs marketPulseMetaRow) 이 이 값을 그대로 옮긴다 — 두 벌로 갈라지면 화면 라벨과 DB 가
// 어긋난다.
const SOURCES = [
  {
    key: 'KOSPI',
    name: 'KOSPI',
    market: 'KOSPI',
    currency: 'KRW',
    fetch: (kis, token) => fetchDomesticIndex('0001', kis, token),
  },
  {
    key: 'KOSDAQ',
    name: 'KOSDAQ',
    market: 'KOSDAQ',
    currency: 'KRW',
    fetch: (kis, token) => fetchDomesticIndex('1001', kis, token),
  },
  {
    key: 'QQQ',
    // 스펙 §3.6 — 지수 자체가 아니라 ETF 임을 화면이 밝힌다. QQQ 카드 각주가 이 값을 쓴다.
    name: 'QQQ · NASDAQ-100 ETF',
    market: 'NASDAQ',
    currency: 'USD',
    fetch: (kis, token) => fetchOverseasDaily('NAS', 'QQQ', kis, token),
  },
]

const KEEP_DAYS = 20 // 스파크라인은 20영업일 종가만 쓴다(§3.1 사용자 확정 3)

// ---------------------------------------------------------------------------
// 유틸
// ---------------------------------------------------------------------------

function num(v) {
  if (v === null || v === undefined || v === '') return null
  const n = typeof v === 'string' ? Number(v) : v
  return Number.isFinite(n) ? n : null
}

function yyyymmdd(d) {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}${m}${day}`
}

/** 'YYYYMMDD' → 'YYYY-MM-DD'. 형식이 어긋나면 null (스키마 CHECK 가 거부할 값을 앞에서 막는다). */
function isoDateFrom(ymd) {
  const s = String(ymd ?? '')
  if (!/^\d{8}$/.test(s)) return null
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`
}

// ---------------------------------------------------------------------------
// KIS 호출 — 국내 지수 (KOSPI/KOSDAQ)
// ---------------------------------------------------------------------------

/**
 * `inquire-index-daily-price` 100건 응답의 앞 20건을 [date, close] 튜플로 돌려준다.
 *
 * 응답 필드: `output2[].stck_bsop_date` · `bstp_nmix_prpr` (market-indicators.mjs 실측).
 * `FID_INPUT_DATE_1` 은 기준일이라 오늘로 고정한다 — 과거 날짜를 넣으면 옛 데이터가 온다
 * (market-indicators.mjs §getIndexCandles 경고 참조).
 */
async function fetchDomesticIndex(code, kis, token) {
  const { acquire } = await import('../engine/kis/limiter.mjs')
  const { commonHeaders } = await import('../engine/kis/auth.mjs')
  await acquire()
  const today = new Date()
  const url = new URL(`${kis.baseUrl}/uapi/domestic-stock/v1/quotations/inquire-index-daily-price`)
  url.searchParams.set('FID_COND_MRKT_DIV_CODE', 'U')
  url.searchParams.set('FID_INPUT_ISCD', code)
  url.searchParams.set('FID_INPUT_DATE_1', yyyymmdd(today))
  url.searchParams.set('FID_INPUT_DATE_2', yyyymmdd(today))
  url.searchParams.set('FID_PERIOD_DIV_CODE', 'D')

  let res
  try {
    res = await fetch(url, {
      headers: commonHeaders(kis, token, 'FHPUP02120000'),
      // 응답하지 않는 서버가 정산을 멈추지 못하게 한다(fetch-candles.mjs 같은 이유).
      signal: AbortSignal.timeout(15_000),
    })
  } catch (e) {
    const msg = e?.name === 'TimeoutError' ? '타임아웃 15000ms' : (e?.message ?? String(e))
    throw new Error(`지수 일봉 조회 실패 (${code}): ${msg}`)
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`지수 일봉 조회 실패 (${code}, HTTP ${res.status}): ${text.slice(0, 200)}`)
  }
  const j = await res.json()
  if (j.rt_cd !== '0') throw new Error(`지수 일봉 응답 오류 (${code}): ${j.msg1 ?? '알 수 없음'}`)

  const rows = Array.isArray(j.output2) ? j.output2 : []
  // KIS 는 최신이 앞. `closes` 는 오래된 것부터 정렬한다 — 스파크라인 좌표계가 왼쪽이 과거다
  // (candles 저장 순서와 같은 규약).
  return normalizeCloses(
    rows.map((r) => [String(r.stck_bsop_date ?? ''), num(r.bstp_nmix_prpr)]),
  )
}

// ---------------------------------------------------------------------------
// KIS 호출 — 해외 개별종목 일봉 (QQQ)
// ---------------------------------------------------------------------------

/**
 * `dailyprice` 응답을 [date, close] 튜플 배열로 돌려준다. QQQ 는 나스닥(EXCD=NAS)의 ETF.
 *
 * KIS 공식 예시(open-trading-api/examples_llm/overseas_stock/dailyprice) 로 확인한 응답 필드:
 *   `output2[].xymd` (YYYYMMDD) · `output2[].clos` (종가)
 * 국내 응답의 `stck_bsop_date`·`bstp_nmix_prpr` 과 이름이 다르다.
 *
 * 파라미터:
 *   AUTH=""      · EXCD="NAS"     · SYMB="QQQ"
 *   GUBN="0"(일) · BYMD=오늘      · MODP="1"(수정주가 반영)
 *
 * tr_id `HHDFS76240000` 은 모의/실전 공통(공식 예시 라인 91 확인). 우리 모의계좌에서 열려
 * 있음을 착수 첫 단계에서 실호출로 확인했다.
 */
async function fetchOverseasDaily(excd, symb, kis, token) {
  const { acquire } = await import('../engine/kis/limiter.mjs')
  const { commonHeaders } = await import('../engine/kis/auth.mjs')
  await acquire()
  const today = new Date()
  const url = new URL(`${kis.baseUrl}/uapi/overseas-price/v1/quotations/dailyprice`)
  url.searchParams.set('AUTH', '')
  url.searchParams.set('EXCD', excd)
  url.searchParams.set('SYMB', symb)
  url.searchParams.set('GUBN', '0')
  url.searchParams.set('BYMD', yyyymmdd(today))
  url.searchParams.set('MODP', '1')

  let res
  try {
    res = await fetch(url, {
      headers: commonHeaders(kis, token, 'HHDFS76240000'),
      signal: AbortSignal.timeout(15_000),
    })
  } catch (e) {
    const msg = e?.name === 'TimeoutError' ? '타임아웃 15000ms' : (e?.message ?? String(e))
    throw new Error(`해외 일봉 조회 실패 (${excd}/${symb}): ${msg}`)
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`해외 일봉 조회 실패 (${excd}/${symb}, HTTP ${res.status}): ${text.slice(0, 200)}`)
  }
  const j = await res.json()
  if (j.rt_cd !== '0') {
    throw new Error(`해외 일봉 응답 오류 (${excd}/${symb}): ${j.msg1 ?? '알 수 없음'}`)
  }

  const rows = Array.isArray(j.output2) ? j.output2 : []
  return normalizeCloses(rows.map((r) => [String(r.xymd ?? ''), num(r.clos)]))
}

// ---------------------------------------------------------------------------
// 정규화 — 종가 튜플 배열을 유효한 것만 골라 오래된 것부터 정렬
// ---------------------------------------------------------------------------

export function normalizeCloses(pairs) {
  const byDate = new Map()
  for (const [date, close] of pairs ?? []) {
    if (!/^\d{8}$/.test(String(date))) continue
    if (close === null || !Number.isFinite(close)) continue
    byDate.set(String(date), close)
  }
  return [...byDate.keys()]
    .sort()
    .map((d) => [d, byDate.get(d)])
}

// ---------------------------------------------------------------------------
// 소스 하나 요약 — 20일치 자르고 changePct 계산
// ---------------------------------------------------------------------------

/**
 * `closes` 는 오래된 것부터 정렬된 [date, close] 배열이라고 가정한다.
 * `changePct` 는 마지막 종가와 그 직전 종가로 계산 — KIS 응답의 등락률을 다시 부르지 않는다
 * (호출량 절감 + 이미 있는 데이터로 계산 가능).
 */
export function summarizeSource(meta, closes) {
  const kept = closes.slice(-KEEP_DAYS)
  const lastRow = kept.length ? kept[kept.length - 1] : null
  const prevRow = kept.length >= 2 ? kept[kept.length - 2] : null
  const lastClose = lastRow ? Number(lastRow[1]) : null
  const prevClose = prevRow ? Number(prevRow[1]) : null
  const changePct =
    lastClose != null && prevClose != null && prevClose !== 0
      ? Number((((lastClose - prevClose) / prevClose) * 100).toFixed(2))
      : null
  return {
    name: meta.name,
    market: meta.market,
    currency: meta.currency,
    closes: kept,
    changePct,
    prevClose,
    lastClose,
    // `YYYYMMDD` → `YYYY-MM-DD`. 형식이 어긋나면 그 소스를 통째로 버린다(§3.5 부분 실패).
    lastCloseAt: lastRow ? isoDateFrom(lastRow[0]) : null,
  }
}

// ---------------------------------------------------------------------------
// 드라이런 픽스처 — KIS 실호출 없이 소스별 20일 종가를 생성
//
// 실호출 응답 shape 를 흉내 낸다. 스파크라인 렌더가 20점 폴리라인을 그리는지, changePct 색이
// 오르내림에 맞는지 화면 확인용이다. 실제 시장 데이터가 아니라는 것이 명백하게 KOSPI 3000·
// KOSDAQ 800·QQQ 400 근처에서 소폭 진동한다.
// ---------------------------------------------------------------------------

function fixtureCloses(baseYmd, base) {
  const out = []
  // 20개를 만들되 주말은 건너뛴다 — 화면이 요일을 표시하지 않아도, 미러 CHECK 가 8자리
  // 형식만 검사하므로 사실적인 영업일 배치를 준다.
  const start = new Date(
    Number(baseYmd.slice(0, 4)),
    Number(baseYmd.slice(4, 6)) - 1,
    Number(baseYmd.slice(6, 8)),
  )
  let cursor = new Date(start)
  const dates = []
  while (dates.length < KEEP_DAYS) {
    const wd = cursor.getDay()
    if (wd !== 0 && wd !== 6) dates.push(new Date(cursor))
    cursor.setDate(cursor.getDate() - 1)
  }
  dates.reverse()
  for (let i = 0; i < dates.length; i++) {
    const d = dates[i]
    const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`
    // 사인파 진동 — 마지막이 살짝 오른 상태로 끝나 up 색을 검증하도록.
    const close = Number((base * (1 + Math.sin(i / 3) * 0.02 + i * 0.0005)).toFixed(2))
    out.push([ymd, close])
  }
  return out
}

async function fetchDryRun() {
  const today = yyyymmdd(new Date())
  const bases = { KOSPI: 3000, KOSDAQ: 800, QQQ: 400 }
  const sources = {}
  for (const src of SOURCES) {
    const closes = fixtureCloses(today, bases[src.key] ?? 100)
    sources[src.key] = summarizeSource(src, closes)
  }
  return sources
}

// ---------------------------------------------------------------------------
// 본체
// ---------------------------------------------------------------------------

export function marketPulsePath(dryRun) {
  if (typeof dryRun !== 'boolean') {
    throw new TypeError(`marketPulsePath(dryRun): boolean 이 필요하다 (받은 값: ${dryRun})`)
  }
  return statePath(dryRun ? 'market-pulse.dryrun.json' : 'market-pulse.json')
}

/**
 * 로컬 파일 병합 — 전 소스가 실패하면 옛 파일을 남긴다(§3.5-3).
 *
 * "이번 실행에서 하나라도 성공한 소스" 는 새 값으로 덮되, 이번에 실패한 소스는 옛 값을
 * 그대로 두지 않는다. 이유: 스펙 §3.5-1·2 는 "실패한 소스는 로컬·미러에서 생략" 이라 명시한다
 * — 옛 값이 남아 있으면 `updatedAt` 은 지금인데 값은 낡은 상태가 되어 화면이 "지금 값" 이라고
 * 거짓말한다. 전 소스 실패일 때만(§3.5-3) 옛 파일이 통째로 살아 있다.
 *
 * 실런/드라이런은 병합 규칙이 같다(§3.5) — 경로 분기는 `marketPulsePath(dryRun)` 만 담당한다.
 */
function mergeFile(fresh) {
  const hasAny = Object.keys(fresh).length > 0
  if (!hasAny) {
    // 전 소스 실패 — 옛 파일을 덮지 않는다. 호출부가 이 신호를 보고 write 자체를 건너뛴다.
    return null
  }
  const now = new Date()
  return {
    updatedAt: now.toISOString(),
    asOfDateKst: kstParts(now).isoDate,
    sources: fresh,
  }
}

export async function fetchMarketPulse({ dryRun = false, push = true, log = console.log } = {}) {
  const sources = {}
  const failed = []

  if (dryRun) {
    // 픽스처. 미러 push 는 건너뛴다(§3.3 — 지수는 시장 사실이라 파티션 축이 없으나, 드라이런
    // 실행이 Supabase 를 오염시키지 않도록 push 자체를 막는다).
    // 드라이런은 KIS 호출이 0 이라 데몬 가드가 필요 없다(fetch-candles.mjs 와 다른 점).
    log('  드라이런 — KIS 실호출 없이 픽스처로 채운다.')
    Object.assign(sources, await fetchDryRun())
  } else {
    // ★ 데몬이 살아 있으면 수집하지 않는다 — `fetch-candles.mjs`·`track-signals.mjs` 와 같은 규약.
    //   KIS rate limiter 는 프로세스 단위라, 겹치면 넘친 호출이 데몬의 시세 조회일 수 있고
    //   그것은 손절 감시에 구멍이 난다는 뜻이다(CLAUDE.md "밟기 쉬운 함정" 명시). Market Pulse
    //   는 KIS 3회짜리라 짧지만 국내 지수 2회가 데몬과 같은 limiter 를 나눠 쓴다. 워크플로우 C
    //   대로 데몬 종료 뒤 정산하면 이 분기는 타지 않는다.
    const pid = runningDaemonPid()
    if (pid) {
      log(`⚠️ 데몬(pid ${pid}) 실행 중 — Market Pulse 수집을 건너뛴다. KIS 호출이 겹치면 손절 감시 시세가 밀린다.`)
      return {
        targets: SOURCES.length,
        ok: 0,
        failed: [],
        saved: false,
        pushed: 0,
        skipped: `데몬 실행 중 (pid ${pid})`,
      }
    }

    const { kisConfig, getToken } = await import('../engine/kis/auth.mjs')
    const kis = kisConfig()
    const token = await getToken(kis)

    for (const src of SOURCES) {
      try {
        const closes = await src.fetch(kis, token)
        const summary = summarizeSource(src, closes)
        if (!summary.lastCloseAt) {
          throw new Error('종가 응답이 비어 있거나 날짜 형식이 어긋남')
        }
        sources[src.key] = summary
        log(`  ✓ ${src.key} — ${summary.lastClose} (${summary.lastCloseAt}, ${summary.closes.length}일)`)
      } catch (e) {
        failed.push(src.key)
        log(`  ✗ ${src.key} — ${e instanceof Error ? e.message : String(e)}`)
      }
    }
  }

  const file = mergeFile(sources)
  const target = marketPulsePath(dryRun)

  if (!file) {
    log(`  ⚠️ 전 소스 실패 — 로컬 파일을 덮지 않는다(옛 값 유지): ${target}`)
    return { targets: SOURCES.length, ok: 0, failed, saved: false, pushed: 0 }
  }

  writeJSON(target, file)
  const ok = Object.keys(sources).length
  log(`  로컬 저장: ${target} (${ok}/${SOURCES.length} 소스)`)

  if (dryRun) {
    log('  드라이런 — 미러 push 건너뜀 (Supabase 오염 금지).')
    return { targets: SOURCES.length, ok, failed, saved: true, pushed: 0, skipped: '드라이런' }
  }
  if (!push) {
    log('  --no-push — 미러 push 건너뜀.')
    return { targets: SOURCES.length, ok, failed, saved: true, pushed: 0, skipped: '--no-push' }
  }

  const { pushMarketPulse } = await import('../engine/mirror/market-pulse.mjs')
  const rows = marketPulseFromFile(file)
  const res = await pushMarketPulse(rows, { log: (m) => log(`  [mirror] ${m}`) })
  return { targets: SOURCES.length, ok, failed, saved: true, ...res }
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

export function parseArgs(argv) {
  return {
    dryRun: argv.includes('--dry-run'),
    push: !argv.includes('--no-push'),
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  console.log(
    `Market Pulse 수집 — ${opts.dryRun ? '드라이런(픽스처)' : '실호출'}${opts.push ? '' : ' · push 안 함'}`,
  )
  const r = await fetchMarketPulse(opts)
  console.log(
    `\n대상 ${r.targets}소스 · 성공 ${r.ok} · 실패 ${r.failed.length}` +
      (r.failed.length ? ` (${r.failed.join(', ')})` : ''),
  )
  if (r.skipped) console.log(`   미러 push 생략: ${r.skipped}`)
  else if (r.error) console.log(`   ⚠️ 미러 push 실패(${r.pushed}행까지 저장됨): ${r.error}`)
  else console.log(`   미러 push: ${r.pushed}행`)
  // 전 소스 실패해도 exit 0. 이 스크립트는 정산 뒤에 붙는데, 표시용 참고 지표 실패가
  // 파이프라인을 멈추면 캔들 수집·rollover-lines 가 안 돈다(fetch-candles.mjs 같은 규약).
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(`[fetch-market-pulse] ${e instanceof Error ? e.message : String(e)}`)
    process.exit(1)
  })
}

