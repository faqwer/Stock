#!/usr/bin/env node
/**
 * T0 — 장전 동시호가 구간 KIS 원시 응답 실측
 * (docs/WORK-2026-08-12-premarket-two-stage-trigger.md §T0 · 후보 AG 착수 선행 조건)
 *
 *   거래일 아침 08:35~08:45 에 1회, 09:03 에 1회 돌린다. 그 다음 --compare 로 대조표를 본다.
 *
 *     node --env-file=.env scripts/analysis/t0-premarket-probe.mjs
 *     node --env-file=.env scripts/analysis/t0-premarket-probe.mjs --tickers 005930,000660,035420
 *     node scripts/analysis/t0-premarket-probe.mjs --compare        # KIS 호출 0건
 *
 * ── 이 파일의 계약 (entry-fill-study.mjs 와 같다) ──────────────────────────
 *  1. **매매 경로가 아니다.** engine/·build-plan·daemon 어디서도 import 되지 않는다.
 *  2. **`test-gate` 에 등록하지 않는다** — 살아 있는 시장을 읽는 스크립트다.
 *  3. **`state/` 를 건드리지 않는다.** 산출물은 `cache/t0/` 뿐이다(gitignore 대상).
 *  4. **주문을 내지 않는다.** 조회 3종(inquire-price · volume-rank · inquire-index-price)뿐이다.
 *  5. 유지보수 의무 없음 — T0 가 끝나면 지워도 된다.
 * ──────────────────────────────────────────────────────────────────────────
 *
 * ⛔ **여기서 나온 수치로 코드를 쓰기 전에 두 시각 덤프가 다 있어야 한다.** 08:35 한 번만
 *    보고 "전일 종가다" 라고 판정하면 09:00 이후와 구별되지 않는다 — 그게 §T0 가 두 시각을
 *    요구하는 이유다.
 * ⛔ **관측된 값만 화이트리스트로 쓴다** (문서 추정 금지 — `iscd_stat_cls_code` 사건 재발 방지:
 *    "정상값 00" 이라는 서술과 달리 실제 삼성전자는 '55' 였다).
 */

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { kstParts } from '../../engine/calendar.mjs'
import { runningDaemonPid } from '../../engine/daemonPid.mjs'
import { httpTimeoutMs, timeoutMessage } from '../../engine/httpTimeout.mjs'
import { commonHeaders, getToken, kisConfig } from '../../engine/kis/auth.mjs'
import { acquire } from '../../engine/kis/limiter.mjs'
import { cachePath } from '../../engine/paths.mjs'

const TIMEOUT_MS = httpTimeoutMs('KIS_QUOTE_TIMEOUT_MS', 5_000)
const OUT_DIR = cachePath('t0')

/** 지수 코드 — market-indicators.mjs 와 같은 값. */
const INDEX_ISCD = { KOSPI: '0001', KOSDAQ: '1001' }

const arg = (name) => {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : null
}
const has = (name) => process.argv.includes(name)

/**
 * ⚠️ `kstParts` 는 **숫자**를 돌려준다(`{y:2026, m:9, d:14, hh:9, mm:5}`).
 * 패딩 없이 문자열을 만들면 파일명이 `t0-2026914-95` 가 돼 **정렬이 시각 순서와 어긋나고**
 * `stampKST.slice(11)` 이 엉뚱한 자리를 자른다. 두 시각 대조가 통째로 무의미해진다.
 */
const pad = (v) => String(v).padStart(2, '0')

/**
 * 전일 종가 — ⚠️ **`stck_prdy_clpr` 는 이 응답에 없다** (2026-09-14 23:39 실호출 · output 80키).
 * 실제로 실리는 것은 **`stck_sdpr`(기준가)** 다. 검산: 248500 − (−11000) = 259500 = `stck_sdpr`,
 * 등락률 −11000/259500 = −4.24% = `prdy_ctrt`. `engine/kis/quote.mjs::getPrice` 의
 * `stck_prdy_clpr ?? stck_sdpr` 폴백이 바로 이 경로다 — 같은 순서를 쓴다.
 *
 * ⛔ 이 폴백을 지우지 마라: 지우면 "현재가 = 전일 종가" 판정이 항상 거짓이 되어
 *    **전일 종가를 예상체결가로 오판한다**(정확히 AG 가 막으려는 결함을 실측이 통과시킨다).
 */
const prevCloseOf = (o) => o?.stck_prdy_clpr ?? o?.stck_sdpr ?? null
const kstStamp = () => {
  const { y, m, d, hh, mm } = kstParts(new Date())
  return { date: `${y}${pad(m)}${pad(d)}`, time: `${pad(hh)}${pad(mm)}`, human: `${y}-${pad(m)}-${pad(d)} ${pad(hh)}:${pad(mm)}` }
}

/** 공통 GET — 원문을 그대로 돌려준다. 파싱·정규화를 하지 않는 것이 이 스크립트의 목적이다. */
async function raw(path, params, trId, kis, token) {
  await acquire()
  const url = new URL(`${kis.baseUrl}${path}`)
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)
  let res
  try {
    res = await fetch(url, { headers: commonHeaders(kis, token, trId), signal: AbortSignal.timeout(TIMEOUT_MS) })
  } catch (e) {
    return { error: timeoutMessage(e, TIMEOUT_MS) }
  }
  const text = await res.text()
  let body = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    return { httpStatus: res.status, nonJson: text.slice(0, 300) }
  }
  return {
    httpStatus: res.status,
    rt_cd: body?.rt_cd ?? null,
    msg_cd: body?.msg_cd ?? null,
    msg1: body?.msg1 ?? null,
    body,
  }
}

const priceOf = (kis, token, ticker) =>
  raw(
    '/uapi/domestic-stock/v1/quotations/inquire-price',
    { fid_cond_mrkt_div_code: 'J', fid_input_iscd: ticker },
    'FHKST01010100',
    kis,
    token,
  )

const indexPriceOf = (kis, token, iscd) =>
  raw(
    '/uapi/domestic-stock/v1/quotations/inquire-index-price',
    { FID_COND_MRKT_DIV_CODE: 'U', FID_INPUT_ISCD: iscd },
    'FHPUP02100000',
    kis,
    token,
  )

/** screen-candidates.mjs 의 파라미터를 그대로 쓴다 — 다른 파라미터로 재면 그 실측은 무효다. */
const volumeRankOf = (kis, token, iscd) =>
  raw(
    '/uapi/domestic-stock/v1/quotations/volume-rank',
    {
      FID_COND_MRKT_DIV_CODE: 'J',
      FID_COND_SCR_DIV_CODE: '20171',
      FID_INPUT_ISCD: iscd,
      FID_DIV_CLS_CODE: '1',
      FID_BLNG_CLS_CODE: '0',
      FID_TRGT_CLS_CODE: '111111111',
      FID_TRGT_EXLS_CLS_CODE: '0000000000',
      FID_INPUT_PRICE_1: '1000',
      FID_INPUT_PRICE_2: '500000',
      FID_VOL_CNT: '',
      FID_INPUT_DATE_1: '',
    },
    'FHPST01710000',
    kis,
    token,
  )

/**
 * 덤프 1회.
 *
 * 호출 수 = volume-rank 2 + 티커 수(기본 3) + 지수 2 = **7회** (0.8건/초 → 약 9초).
 */
async function probe() {
  // ── 인자 검증을 **KIS 호출보다 앞에** 둔다 ─────────────────────────────────
  // 뒤에 두면 잘못된 인자로 토큰 1회 + volume-rank 2회를 이미 태운 뒤에 멈춘다(예산 낭비이고,
  // 08:35 회차는 그 3회가 limiter 간격만큼 시각을 밀기도 한다).
  const tickersArg = arg('--tickers')
  const fromArg = (tickersArg ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^\d{6}$/.test(s))
  // ⛔ **조용한 폴백 금지** — `--tickers` 를 줬는데 유효 코드가 0건이면 **여기서 멈춘다.**
  // 폴백하면 volume-rank 자동 선택이 돌아 **회차마다 종목이 갈리고 쌍 비교(⑥)가 오염된다.**
  // 2026-09-16 2차 실측에서 실제로 밟았다 — PowerShell 이 맨 토큰 `005930` 을 숫자로 파싱해
  // 선행 0 을 지운 `5930` 을 보냈고, 정규식이 전부 걸러 `fromArg` 가 빈 배열이 됐다.
  // **로그에는 아무 이상이 없어 판정이 끝난 뒤에야 알았다** — 그 대가가 재측정 하루다.
  // ⚠️ 인자 **부재**(`null`)는 정상 경로다(자동 선택). 막는 것은 **"줬는데 못 읽은"** 경우뿐이다.
  if (tickersArg !== null && fromArg.length === 0) {
    console.error(`❌ --tickers 에 6자리 종목코드가 하나도 없다: "${tickersArg}"`)
    console.error('   PowerShell 이면 따옴표로 감싸라 — 맨 토큰은 선행 0 이 사라진다.')
    console.error("   예: -Tickers '005930,002990,001390'")
    process.exit(1)
  }

  const daemon = runningDaemonPid()
  if (daemon) {
    process.stderr.write(
      `⚠️ 데몬이 가동 중이다 (pid ${daemon}). limiter 는 프로세스 스코프라 호출이 겹치면 양쪽 다 EGW00201 을 맞는다.\n` +
        '   08:30~09:00 은 PRE_AUCTION 이라 보유 감시가 돌지 않지만(daemon.mjs:910), 09:03 회차는 데몬을 내리고 재라.\n',
    )
  }

  const kis = kisConfig()
  const token = await getToken(kis)
  const now = kstStamp()

  // 티커: --tickers 우선, 없으면 volume-rank 로 **데이터에서 고른다**(종목을 추측하지 않는다).
  // 중간=중형 · 꼬리=상대적 저유동 · 005930 은 대형 고정축. volume-rank 가 비면(=경계 B 신호)
  // 005930 만 남는데, 그것만으로도 ①~③ 판정은 성립한다.
  const vrKospi = await volumeRankOf(kis, token, INDEX_ISCD.KOSPI)
  const vrKosdaq = await volumeRankOf(kis, token, INDEX_ISCD.KOSDAQ)
  const rows = (vrKospi.body?.output ?? []).filter((r) => /^\d{6}$/.test(r.mksc_shrn_iscd ?? ''))
  const picked = fromArg.length
    ? fromArg
    : [
        ...new Set(
          ['005930', rows[Math.floor(rows.length / 2)]?.mksc_shrn_iscd, rows.at(-1)?.mksc_shrn_iscd].filter(Boolean),
        ),
      ]

  const quotes = {}
  for (const t of picked) quotes[t] = await priceOf(kis, token, t)

  const indices = {}
  for (const [name, iscd] of Object.entries(INDEX_ISCD)) indices[name] = await indexPriceOf(kis, token, iscd)

  const dump = {
    stampKST: now.human,
    tradingMode: process.env.TRADING_MODE ?? 'paper',
    baseUrl: kis.baseUrl,
    daemonPidAtProbe: daemon ?? null,
    tickers: picked,
    quotes,
    volumeRank: {
      KOSPI: {
        rt_cd: vrKospi.rt_cd,
        msg1: vrKospi.msg1,
        count: (vrKospi.body?.output ?? []).length,
        sample: (vrKospi.body?.output ?? []).slice(0, 3),
      },
      KOSDAQ: {
        rt_cd: vrKosdaq.rt_cd,
        msg1: vrKosdaq.msg1,
        count: (vrKosdaq.body?.output ?? []).length,
        sample: (vrKosdaq.body?.output ?? []).slice(0, 3),
      },
    },
    indices,
  }

  mkdirSync(OUT_DIR, { recursive: true })
  const file = join(OUT_DIR, `t0-${now.date}-${now.time}.json`)
  writeFileSync(file, JSON.stringify(dump, null, 2))

  console.log(`\n■ T0 덤프 ${dump.stampKST} KST · ${kis.baseUrl}`)
  console.log(`  저장: ${file}\n`)
  for (const t of picked) {
    const o = quotes[t]?.body?.output ?? {}
    console.log(
      `  ${t} ${String(o.rprs_mrkt_kor_name ?? '').padEnd(9)} ` +
        `현재가=${o.stck_prpr ?? '-'} 시가=${o.stck_oprc ?? '-'} 전일종가=${prevCloseOf(o) ?? '-'} ` +
        `누적거래량=${o.acml_vol ?? '-'} 등락률=${o.prdy_ctrt ?? '-'} ` +
        `new_mkop_cls_code=${'new_mkop_cls_code' in o ? JSON.stringify(o.new_mkop_cls_code) : '❌없음'}`,
    )
  }
  console.log(
    `\n  volume-rank  KOSPI ${dump.volumeRank.KOSPI.count}건(rt_cd=${dump.volumeRank.KOSPI.rt_cd}) · ` +
      `KOSDAQ ${dump.volumeRank.KOSDAQ.count}건(rt_cd=${dump.volumeRank.KOSDAQ.rt_cd})`,
  )
  for (const [name, r] of Object.entries(indices)) {
    console.log(`  지수 ${name.padEnd(6)} bstp_nmix_prpr=${r.body?.output?.bstp_nmix_prpr ?? '-'} (rt_cd=${r.rt_cd})`)
  }
  console.log('\n  → 두 시각(08:35~08:45 · 09:03)을 다 뜬 뒤 --compare 로 판정한다.\n')
}

/** 오늘 덤프들을 대조해 §T0 결정 규칙을 판정한다. KIS 호출 0건. */
function compare() {
  const today = `t0-${kstStamp().date}-`
  let files = []
  try {
    files = readdirSync(OUT_DIR)
      .filter((f) => f.startsWith(today))
      .sort()
  } catch {
    console.log(`덤프가 없다: ${OUT_DIR}`)
    return
  }
  if (files.length < 2) {
    console.log(`덤프가 ${files.length}건이다 — 08:35~08:45 와 09:03 **두 시각**이 있어야 판정할 수 있다.`)
    if (files.length === 0) return
  }
  const dumps = files.map((f) => JSON.parse(readFileSync(join(OUT_DIR, f), 'utf8')))
  const early = dumps[0]
  const late = dumps.at(-1)

  console.log(`\n■ T0 대조 — ${files.length}건 (${dumps.map((x) => x.stampKST.slice(11)).join(' → ')})\n`)

  // ⚠️ **시각 위생 검사.** 판정 ①~④ 는 "early = 장전 동시호가 · late = 정규장" 을 전제한다.
  //    같은 날 아무 때나 한 번 더 돌린 덤프가 섞이면 그 전제가 조용히 깨지고 — 예를 들어
  //    자정 덤프가 early 가 되면 `stck_prpr` 이 전일 종가라 **"08:30 은 전일 종가다" 라는
  //    틀린 결론**이 나온다. 판정을 막지는 않되(사용자가 사정을 안다) 크게 경고한다.
  const hhmm = (d) => Number(String(d.stampKST).slice(11, 13)) * 100 + Number(String(d.stampKST).slice(14, 16))
  const earlyAt = hhmm(early)
  const lateAt = hhmm(late)
  if (!(earlyAt >= 800 && earlyAt < 900) || !(lateAt >= 900)) {
    console.log('  🚨 시각 전제가 깨졌다 — 아래 판정을 그대로 믿지 마라.')
    console.log(`     early=${early.stampKST.slice(11)} (기대 08:00~08:59) · late=${late.stampKST.slice(11)} (기대 09:00 이후)`)
    console.log(`     오늘 덤프 중 그 시각대가 아닌 파일을 ${OUT_DIR} 에서 치우고 다시 판정한다.\n`)
  }

  const tickers = [...new Set(dumps.flatMap((x) => x.tickers))]
  console.log('  종목      시각    현재가      전일종가    시가      누적거래량   new_mkop_cls_code')
  for (const t of tickers) {
    for (const dmp of dumps) {
      const o = dmp.quotes?.[t]?.body?.output
      if (!o) continue
      console.log(
        `  ${t}  ${dmp.stampKST.slice(11)}  ${String(o.stck_prpr ?? '-').padStart(9)}` +
          ` ${String(prevCloseOf(o) ?? '-').padStart(11)} ${String(o.stck_oprc ?? '-').padStart(9)}` +
          ` ${String(o.acml_vol ?? '-').padStart(12)}   ` +
          ('new_mkop_cls_code' in o ? JSON.stringify(o.new_mkop_cls_code) : '❌없음'),
      )
    }
  }

  const n = (v) => (v === null || v === undefined || v === '' ? null : Number(v))
  const out = (dmp, t) => dmp.quotes?.[t]?.body?.output ?? {}
  console.log('\n  ── 결정 규칙 판정 ──')

  // ① 후보 AG 의 머리 질문 — 이른 시각 `stck_prpr` 의 정체.
  const kinds = tickers.map((t) => {
    const o = out(early, t)
    const p = n(o.stck_prpr)
    const pc = n(prevCloseOf(o))
    if (p === null) return 'missing'
    if (p === 0) return 'zero'
    if (pc !== null && p === pc) return 'prevClose'
    return 'live'
  })
  const uniq = [...new Set(kinds)]
  console.log(`  ① ${early.stampKST.slice(11)} stck_prpr = ${uniq.join(' / ')}`)
  if (uniq.includes('zero')) {
    console.log('     🚨 0 이다 — priceIsSane 입력이 0 이라 **모든 경로에서 후보가 전멸**한다(build-plan:1301).')
    console.log('        그 산출물은 정상적인 빈 계획과 구별되지 않는다. 이 시각 자동 실행은 불가.')
  } else if (uniq.includes('prevClose')) {
    console.log('     ⚠️ 전일 종가다 — priceIsSane 이 변동률 0% 로 무조건 통과한다.')
    console.log('        영향 범위는 LIMIT_ON_DIP 2전략(bollinger-lower-reversion·rsi2-pullback) +')
    console.log('        규칙 없는 사용자 정의 키뿐이다(BREAKOUT 6전략·코어는 전일 데이터 · ⑤ S4 resolveEntryRef).')
    console.log('        → 2단계 분리(08:30 판단 / 09:03 가격)가 필요하다.')
  } else if (uniq.length === 1 && uniq[0] === 'live') {
    console.log('     ✅ 전일 종가도 0도 아니다(예상체결가로 보인다) — 1회 트리거 구성이 성립할 수 있다.')
    console.log('        ⚠️ 단, 하루 표본이다. 며칠 반복해 같은 결과인지 본다.')
  }

  // ② new_mkop_cls_code 존재·구간 변화 → 1차 가드 승격 가능 여부
  const codes = tickers.map((t) => ({
    t,
    early: 'new_mkop_cls_code' in out(early, t) ? out(early, t).new_mkop_cls_code : undefined,
    late: 'new_mkop_cls_code' in out(late, t) ? out(late, t).new_mkop_cls_code : undefined,
  }))
  const present = codes.filter((c) => c.early !== undefined || c.late !== undefined)
  if (present.length === 0) {
    console.log('  ② new_mkop_cls_code — ❌ 응답에 없다. 1차 가드로 승격할 수 없다(volume 축으로 간다).')
  } else {
    const changed = present.filter((c) => c.early !== c.late)
    console.log(
      `  ② new_mkop_cls_code — 존재 ${present.length}/${tickers.length} · 두 시각 값이 다른 종목 ${changed.length}건` +
        (changed.length
          ? ` → ✅ 관측값 화이트리스트로 가드 가능: ${JSON.stringify(present.map((c) => [c.early, c.late]))}`
          : ' → ⚠️ 값이 같다. 구간 판별에 쓸 수 없다.'),
    )
  }

  // ③ acml_vol 0 → >0 이면 quoteIsLive = volume > 0 && open > 0 이 성립
  const volPairs = tickers.map((t) => [n(out(early, t).acml_vol), n(out(late, t).acml_vol)])
  const volRule = volPairs.every(([a, b]) => a === 0 && b !== null && b > 0)
  console.log(
    `  ③ acml_vol 0→>0 : ${volRule ? '✅ 전 종목 성립 → quoteIsLive = volume > 0 && open > 0' : '❌ 불성립 ' + JSON.stringify(volPairs)}`,
  )

  // ④ volume-rank 유효성 → 분리 경계 A/B
  const vrEarly = early.volumeRank ?? {}
  const vrOk = (vrEarly.KOSPI?.count ?? 0) > 0 && (vrEarly.KOSDAQ?.count ?? 0) > 0
  console.log(
    `  ④ ${early.stampKST.slice(11)} volume-rank : KOSPI ${vrEarly.KOSPI?.count ?? '-'}건 · KOSDAQ ${vrEarly.KOSDAQ?.count ?? '-'}건` +
      ` → ${vrOk ? '분리 경계 **A**(선발까지 1단계)' : '분리 경계 **B**(선발을 2단계로)'}`,
  )

  // ⑥ **장전 시간외 종가매매 가설** (2026-09-15 등록 · 2026-09-16 실측 대상).
  //    08:35 의 `acml_vol` 이 0이 아니었다(27·209·40주). 동시호가는 09:00 에 일괄 체결하므로
  //    그 경로가 아니고, 남는 설명이 **장전 시간외 종가매매(08:30~08:40 · 전일 종가로만 체결)** 다.
  //    ⚠️ 정황(세 종목 전부 현재가 = 전일 종가)은 맞지만 **배제 증거가 아니다** — 09:00 이전
  //    두 시점의 거래량이 **멈췄는지**가 유일한 판별이다. 08:40 에 멈췄으면 그 창에서 온 것이다.
  const preOpen = dumps.filter((d) => hhmm(d) < 900)
  console.log('  ── 시간외 종가매매 가설 (09:00 이전 2시점 필요) ──')
  if (preOpen.length < 2) {
    console.log(`  ⑥ 09:00 이전 덤프가 ${preOpen.length}건이라 판정 불가 — 08:3x 와 08:5x 두 번이 필요하다.`)
  } else {
    const a = preOpen[0]
    const b = preOpen.at(-1)
    const common = a.tickers.filter((t) => b.tickers.includes(t))
    if (common.length === 0) {
      console.log('  ⑥ 두 시점의 공통 종목이 0건이라 판정 불가 — `--tickers` 로 고정해서 다시 잰다.')
    } else {
      const rows = common.map((t) => [t, n(out(a, t).acml_vol), n(out(b, t).acml_vol)])
      const frozen = rows.every(([, x, y]) => x !== null && y !== null && x === y)
      const grew = rows.some(([, x, y]) => x !== null && y !== null && y > x)
      console.log(`  ⑥ ${a.stampKST.slice(11)} → ${b.stampKST.slice(11)} 누적거래량: ${JSON.stringify(rows)}`)
      if (frozen) {
        console.log('     ✅ **멈췄다** — 그 거래량은 08:40 에 끝난 창에서 왔다 = 장전 시간외 종가매매로 확정.')
      } else if (grew) {
        console.log('     ❌ **늘었다** — 08:30~09:00 내내 체결이 있다. 시간외 종가매매로 설명되지 않는다.')
        console.log('        ⛔ 여기서 원인을 추정해 스펙에 적지 마라 — 다음 질문을 정하고 다시 잰다.')
      } else {
        console.log('     ⚠️ 줄었다 — 예상 밖이다(누적값이 감소할 수 없다). 덤프 시각·종목을 먼저 의심한다.')
      }
    }
  }

  // ⑤ 지수 0 이면 스펙 중단
  const idxZero = Object.entries(early.indices ?? {}).filter(([, r]) => n(r.body?.output?.bstp_nmix_prpr) === 0)
  console.log(
    `  ⑤ 지수 bstp_nmix_prpr : ${idxZero.length ? '🚨 0 인 지수 ' + idxZero.map(([k]) => k).join(',') + ' → §1 에 따라 스펙 중단' : '✅ 0 아님'}`,
  )

  console.log('\n  ⛔ ①~⑤ 중 하나라도 미달이면 T2 를 착수하지 않고 사용자에게 되돌린다(§T0 결정 규칙).\n')
}

if (has('--compare')) compare()
else await probe()
