#!/usr/bin/env node
/**
 * NXT(넥스트레이드 · 대체거래소) 실측 — KIS 모의투자가 NXT 시세·주문을 받는가
 * (2026-12-08 사용자 요청 · "08시 장·밤 장 자동매매 가능한가" 의 1번 실측)
 *
 *     node --env-file=.env scripts/analysis/nxt-probe.mjs            # 시세만 · GET 6회
 *     node --env-file=.env scripts/analysis/nxt-probe.mjs --order    # + 주문·즉시 취소 · POST 최대 6회
 *     node scripts/analysis/nxt-probe.mjs --summary                  # KIS 호출 0건 · 마지막 덤프 재출력
 *
 * 묻는 것은 두 가지다.
 *  ① 시세: `inquire-price` 의 `FID_COND_MRKT_DIV_CODE` 를 J(KRX)·NX(NXT)·UN(통합)으로 바꿨을 때
 *     모의 도메인이 응답하는가, 값이 서로 다른가(NX 가 KRX 와 다른 가격·거래량을 주면 NXT 시세다).
 *  ② 주문: `order-cash` 에 `EXCG_ID_DVSN_CD` = KRX · NXT · SOR 을 실어 **체결될 수 없는 지정가**
 *     (전일 종가 −25% · 호가 내림) 1주 매수를 내고, 접수되면 **즉시 취소**한다.
 *     KRX 시간 밖(16:10~19:30 권장)에 돌리면 KRX 기준선은 거부되고 NXT 만 접수되는지가 판정이 된다.
 *
 * ── 이 파일의 계약 (sector-flow-probe.mjs 와 같다) ─────────────────────────
 *  1. **매매 경로가 아니다.** engine/·build-plan·daemon 어디서도 import 되지 않는다.
 *  2. **`test-gate` 에 등록하지 않는다** — 살아 있는 시장을 읽는 스크립트다.
 *  3. **`state/` 를 건드리지 않는다.** 산출물은 `cache/nxt-probe/` 뿐이다(gitignore 대상).
 *     ⚠️ 주문을 내도 `positions.json`·`trades.jsonl` 에 남지 않는다 — 원장 밖 주문이라 **반드시 취소한다.**
 *  4. **데몬·재배치·계획 편성이 떠 있으면 거부한다**(KIS limiter 가 프로세스 단위 · `BG-2`).
 *  5. **모의(VTS) 전용.** `TRADING_MODE=live` 거나 `KIS_BASE_URL` 이 실전이면 거부한다.
 *  6. 요청 URL·앱키·토큰을 출력·저장하지 않는다. 응답 본문의 `output` 만 남긴다.
 *  7. 유지보수 의무 없음 — 실측이 끝나면 지워도 된다.
 * ──────────────────────────────────────────────────────────────────────────
 *
 * ⛔ **관측된 값만 스펙에 쓴다.** 모의에서 거부됐다고 "불가" 로 적지 마라 — **"모의 미지원 · 실전 미측정"** 이다.
 * ⚠️ 이 실측은 KIS 공식 문서의 필드명(`EXCG_ID_DVSN_CD`·`NX`·`UN`)을 가정한다 — 거부 문구가 "필드 오류" 류면
 *    파라미터 가정이 틀린 것이지 미지원이 아니다(판정 규칙 참고).
 */

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { kstParts } from '../../engine/calendar.mjs'
import { runningBuildPlanPid, runningDaemonPid, runningRolloverPid } from '../../engine/daemonPid.mjs'
import { httpTimeoutMs, timeoutMessage } from '../../engine/httpTimeout.mjs'
import { commonHeaders, getToken, kisConfig } from '../../engine/kis/auth.mjs'
import { acquire } from '../../engine/kis/limiter.mjs'
import { tradingConfig } from '../../engine/kis/order.mjs'
import { cachePath } from '../../engine/paths.mjs'
import { floorToTick } from '../../engine/pricing.mjs'

const QUOTE_TIMEOUT_MS = httpTimeoutMs('KIS_QUOTE_TIMEOUT_MS', 5_000)
const ORDER_TIMEOUT_MS = httpTimeoutMs('KIS_ORDER_TIMEOUT_MS', 10_000)
const OUT_DIR = cachePath('nxt-probe')
const TICKERS = ['005930', '000660'] // NXT 거래 대상인 대형주 2종
const MARKETS = [['J', 'KRX'], ['NX', 'NXT'], ['UN', '통합']]
const EXCHANGES = ['KRX', 'NXT', 'SOR']
const ORDER_TICKER = '005930'
const ORDER_DISCOUNT = 0.75 // 전일 종가 −25% — 하한가(−30%) 안 · 체결 불가 거리
const QUOTE_KEYS = ['stck_prpr', 'stck_oprc', 'stck_hgpr', 'stck_lwpr', 'acml_vol', 'stck_sdpr', 'prdy_vrss']

const pad = (v) => String(v).padStart(2, '0')

async function call(kis, token, trId, { path, params, body, timeoutMs }) {
  await acquire()
  const url = new URL(`${kis.baseUrl}${path}`)
  for (const [k, v] of Object.entries(params ?? {})) url.searchParams.set(k, v)
  let res
  try {
    res = await fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: commonHeaders(kis, token, trId),
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (e) {
    return { error: timeoutMessage(e, timeoutMs) }
  }
  const text = await res.text()
  try {
    const j = text ? JSON.parse(text) : null
    return { httpStatus: res.status, rt_cd: j?.rt_cd ?? null, msg_cd: j?.msg_cd ?? null, msg1: j?.msg1 ?? null, output: j?.output ?? null }
  } catch {
    return { httpStatus: res.status, nonJson: text.slice(0, 300) }
  }
}

const okOf = (r) => r?.httpStatus === 200 && r?.rt_cd === '0'
const whyOf = (r) => r.error ?? r.nonJson ?? `HTTP ${r.httpStatus} · rt_cd ${r.rt_cd} · ${r.msg_cd ?? ''} ${r.msg1 ?? ''}`.trim()

function summarize(dump) {
  console.log(`\n📋 ${dump.stampKST} · ${dump.isVts ? '모의(VTS)' : '실전'} · KIS 호출 ${dump.calls}건(토큰 제외)\n`)
  console.log('── ① 시세 (inquire-price · FHKST01010100)')
  for (const r of dump.quotes) {
    const head = okOf(r) ? '✅' : '❌'
    const vals = okOf(r) ? QUOTE_KEYS.map((k) => `${k}=${r.output?.[k] ?? '∅'}`).join(' ') : whyOf(r)
    console.log(`${head} ${r.ticker} ${r.code}(${r.label})  ${vals}`)
  }
  if (!dump.orders) {
    console.log('\n── ② 주문: 생략(--order 없음)')
  } else {
    console.log(`\n── ② 주문 (order-cash · ${ORDER_TICKER} 1주 지정가 ${dump.orderPrice ?? '∅'}원 · 전일 종가 ${dump.prevClose ?? '∅'}원 ×${ORDER_DISCOUNT})`)
    for (const o of dump.orders) {
      console.log(`${okOf(o.order) ? '✅ 접수' : '❌ 거부'} EXCG_ID_DVSN_CD=${o.exchange}  ${okOf(o.order) ? `ODNO=${o.order.output?.ODNO ?? '∅'} · 주문시각 ${o.order.output?.ORD_TMD ?? '∅'}` : whyOf(o.order)}`)
      if (o.cancel) console.log(`     취소: ${okOf(o.cancel) ? '✅' : `❌ ${whyOf(o.cancel)}  ⚠️ HTS/MTS 에서 직접 취소하세요`}`)
    }
  }
  console.log('\n  판정 규칙:')
  console.log('  · NX 가 ✅ 이고 값(현재가·거래량)이 J 와 다르면 → 모의에서 NXT 시세 조회 가능.')
  console.log('  · NX 가 ✅ 인데 J 와 값이 완전히 같으면 → 모의가 NX 를 KRX 로 대체 응답했을 수 있다(장중 재측정으로 가른다).')
  console.log('  · NX·UN 이 ❌ → "모의 NXT 시세 미지원 · 실전 미측정".')
  console.log('  · KRX 시간 밖 실행에서 KRX ❌ · NXT ✅ → 모의에서 NXT 주문 가능. NXT 도 ❌ 면 거부 문구로 가른다:')
  console.log('      필드·코드 오류류 = 파라미터 가정이 틀림(미지원 아님) · 장운영시간·거래소 미지원류 = 모의 미지원.')
  console.log('  · 취소 ❌ 가 하나라도 있으면 그 주문은 아직 걸려 있다 — 데몬 기동 전에 반드시 직접 취소한다.\n')
}

function latestDump() {
  const files = readdirSync(OUT_DIR).filter((f) => f.endsWith('.json')).sort()
  if (!files.length) throw new Error(`덤프 없음: ${OUT_DIR}`)
  return JSON.parse(readFileSync(join(OUT_DIR, files.at(-1)), 'utf8'))
}

async function main() {
  if (process.argv.includes('--summary')) return summarize(latestDump())
  const withOrder = process.argv.includes('--order')

  const busy = [['데몬', runningDaemonPid()], ['재배치', runningRolloverPid()], ['계획 편성', runningBuildPlanPid()]].filter(([, p]) => p)
  if (busy.length) throw new Error(`${busy.map(([n, p]) => `${n}(pid ${p})`).join(' · ')} 가동 중 — 끝난 뒤 다시 실행하세요(KIS 호출 한도 공유 · BG-2).`)

  const kis = kisConfig()
  const trading = tradingConfig()
  if (!kis.isVts || !trading.isPaper) throw new Error('모의(VTS) 전용 — TRADING_MODE=paper · 모의 KIS_BASE_URL 에서만 돈다.')

  const token = await getToken(kis)
  const { y, m, d, hh, mm } = kstParts(new Date())
  const dump = { stampKST: `${y}-${pad(m)}-${pad(d)} ${pad(hh)}:${pad(mm)}`, isVts: kis.isVts, calls: 0, quotes: [], orders: null }

  for (const ticker of TICKERS) {
    for (const [code, label] of MARKETS) {
      const r = await call(kis, token, 'FHKST01010100', {
        path: '/uapi/domestic-stock/v1/quotations/inquire-price',
        params: { FID_COND_MRKT_DIV_CODE: code, FID_INPUT_ISCD: ticker },
        timeoutMs: QUOTE_TIMEOUT_MS,
      })
      dump.calls++
      const out = r.output ? Object.fromEntries(QUOTE_KEYS.map((k) => [k, r.output[k] ?? null])) : null
      dump.quotes.push({ ticker, code, label, ...r, output: out })
    }
  }

  if (withOrder) {
    dump.orders = []
    const base = dump.quotes.find((q) => q.ticker === ORDER_TICKER && q.code === 'J' && okOf(q))
    const prevClose = Number(base?.output?.stck_sdpr) // 기준가 = 전일 종가
    if (!(prevClose > 0)) {
      console.log('⚠️ KRX 기준가를 못 읽어 주문 실측을 건너뜁니다(가격 추측 금지).')
    } else {
      const price = floorToTick(prevClose * ORDER_DISCOUNT)
      Object.assign(dump, { prevClose, orderPrice: price })
      for (const exchange of EXCHANGES) {
        const order = await call(kis, token, 'VTTC0802U', {
          path: '/uapi/domestic-stock/v1/trading/order-cash',
          body: {
            CANO: trading.cano, ACNT_PRDT_CD: trading.acntPrdtCd, PDNO: ORDER_TICKER,
            ORD_DVSN: '00', ORD_QTY: '1', ORD_UNPR: String(price), EXCG_ID_DVSN_CD: exchange,
          },
          timeoutMs: ORDER_TIMEOUT_MS,
        })
        dump.calls++
        const row = { exchange, order }
        if (order.error) row.note = '타임아웃 — 접수 여부 불명. HTS/MTS 미체결 내역을 직접 확인하세요.'
        if (okOf(order) && order.output?.ODNO) {
          row.cancel = await call(kis, token, 'VTTC0803U', {
            path: '/uapi/domestic-stock/v1/trading/order-rvsecncl',
            body: {
              CANO: trading.cano, ACNT_PRDT_CD: trading.acntPrdtCd,
              KRX_FWDG_ORD_ORGNO: String(order.output.KRX_FWDG_ORD_ORGNO ?? ''), ORGN_ODNO: String(order.output.ODNO),
              ORD_DVSN: '00', RVSE_CNCL_DVSN_CD: '02', ORD_QTY: '0', ORD_UNPR: '0', QTY_ALL_ORD_YN: 'Y',
              EXCG_ID_DVSN_CD: exchange,
            },
            timeoutMs: ORDER_TIMEOUT_MS,
          })
          dump.calls++
        }
        dump.orders.push(row)
      }
    }
  }

  mkdirSync(OUT_DIR, { recursive: true })
  const file = join(OUT_DIR, `nxt-probe-${y}${pad(m)}${pad(d)}-${pad(hh)}${pad(mm)}.json`)
  writeFileSync(file, JSON.stringify(dump, null, 2))
  summarize(dump)
  console.log(`  덤프: ${file}\n  ⚠️ 투자 자문 아님 · 모의투자 실측 결과는 실거래를 보장하지 않습니다.\n`)
}

main().catch((e) => {
  console.error(`❌ ${e.message}`)
  process.exit(1)
})
