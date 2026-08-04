import type { VercelRequest, VercelResponse } from '@vercel/node'

/**
 * 한국투자증권(KIS) Open API 시세/차트 프록시 (Vercel 서버리스 함수) + 코어 로직.
 *
 * 정적 프론트엔드에서 KIS를 직접 부르면 CORS·키 노출 문제가 있으므로,
 * 이 함수가 서버측에서 OAuth 토큰 발급·캐시·시세 조회까지 처리한다.
 *
 * 주의:
 *  - 이 파일은 **상대 import를 두지 않는다**. Vercel ESM 런타임에서 같은 폴더의
 *    모듈을 import하면 로드 시점에 해석 실패(FUNCTION_INVOCATION_FAILED)할 수 있어
 *    KIS 어댑터 로직을 이 파일 안에 함께 둔다.
 *  - Vite 개발 미들웨어(vite.config.ts)는 여기서 getQuote/QuoteError를 가져와 공유한다
 *    (`import type`로 들어오는 @vercel/node는 런타임에서 erase되므로 dev에 영향 없음).
 *
 * 환경변수(Vercel 대시보드 또는 로컬 `.env`에 설정):
 *  - KIS_APP_KEY        : KIS 앱키
 *  - KIS_APP_SECRET     : KIS 앱시크릿
 *  - KIS_BASE_URL       : 실전 https://openapi.koreainvestment.com:9443
 *                         모의 https://openapivts.koreainvestment.com:29443
 *
 * 쿼리: ?ticker=005490&market=KOSPI&interval=1wk&range=2y
 *       ?ticker=AAPL&market=NASDAQ&interval=1mo&range=10y
 * 응답: { symbol, price, previousClose, marketTime, currency, candles: [{time,open,high,low,close}] }
 */

const ALLOWED_INTERVALS = new Set(['1d', '1wk', '1mo'])
const ALLOWED_RANGES = new Set(['1mo', '3mo', '6mo', '1y', '2y', '5y', '10y', 'max'])

// 국내 시장(코스피/코스닥). KIS는 종목코드만 받고 시장 구분이 필요 없음(fid_cond_mrkt_div_code=J).
const DOMESTIC_MARKETS = new Set(['KOSPI', 'KOSDAQ'])
// 해외 시장 코드 → KIS EXCD 매핑 (대표 거래소만; 추후 확장 가능)
const OVERSEAS_EXCD: Record<string, string> = {
  NASDAQ: 'NAS',
  NYSE: 'NYS',
  AMEX: 'AMS',
  US: 'NAS', // 모호한 'US'는 NASDAQ로 추정
}

export interface Candle {
  time: number // unix seconds
  open: number
  high: number
  low: number
  close: number
}

export interface QuoteResult {
  symbol: string
  price: number | null
  previousClose: number | null
  marketTime: number | null // unix seconds
  currency: string
  candles: Candle[]
  /**
   * 이 응답을 KIS에서 실제로 만든 시각(unix seconds). CDN이 캐시된 본문을 그대로 주므로
   * 클라이언트의 fetch 시각을 "현재 시각"으로 표기하면 낡음이 숨는다. marketTime은
   * 마지막 **봉**의 시각(국내 일봉이면 15:30 KST)이라 현재가의 시각이 아니다 — 혼동 금지.
   */
  fetchedAt: number
}

export class QuoteError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
    this.name = 'QuoteError'
  }
}

export interface QuoteParams {
  ticker: string
  market: string
  interval: string
  range: string
}

// ---------------------------------------------------------------------------
// 토큰 캐시 (모듈 스코프)
// ---------------------------------------------------------------------------
// KIS access token은 24h 유효 + 발급 rate-limit 1회/분이라 캐시 필수.
// Vercel serverless 인스턴스가 살아 있는 동안만 유효 — cold start 시 재발급.
// 트래픽이 늘어 cold-start 빈도가 잦아지면 Upstash Redis 등 외부 캐시로 승급.
interface CachedToken {
  accessToken: string
  expiresAt: number // unix seconds
}
const tokenCache: Map<string, CachedToken> = new Map()

function readEnv(): { baseUrl: string; appKey: string; appSecret: string } {
  const baseUrl = process.env.KIS_BASE_URL?.trim()
  const appKey = process.env.KIS_APP_KEY?.trim()
  const appSecret = process.env.KIS_APP_SECRET?.trim()
  if (!baseUrl || !appKey || !appSecret) {
    throw new QuoteError(
      500,
      'KIS 환경변수가 설정되지 않았습니다(KIS_BASE_URL/KIS_APP_KEY/KIS_APP_SECRET). Vercel 대시보드 또는 .env에 등록하세요.',
    )
  }
  return { baseUrl: baseUrl.replace(/\/$/, ''), appKey, appSecret }
}

async function getAccessToken(): Promise<string> {
  const { baseUrl, appKey, appSecret } = readEnv()
  const cacheKey = baseUrl
  const now = Math.floor(Date.now() / 1000)
  const cached = tokenCache.get(cacheKey)
  // 만료 60초 전부터는 갱신
  if (cached && cached.expiresAt - 60 > now) {
    return cached.accessToken
  }

  const res = await fetch(`${baseUrl}/oauth2/tokenP`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'client_credentials',
      appkey: appKey,
      appsecret: appSecret,
    }),
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    // EGW00133 = 토큰 발급 1분당 1회 제한. 429로 분류해 클라이언트가 재시도하도록 한다.
    const isRateLimit = text.includes('EGW00133')
    throw new QuoteError(
      isRateLimit ? 429 : 502,
      isRateLimit
        ? 'KIS 토큰 발급 한도(1분당 1회)에 걸렸습니다. 잠시 후 다시 시도해 주세요.'
        : `KIS 토큰 발급 실패 (${res.status}): ${text.slice(0, 200)}`,
    )
  }
  const json: any = await res.json()
  const accessToken = json?.access_token
  const expiresIn = Number(json?.expires_in ?? 0)
  if (!accessToken || !expiresIn) {
    throw new QuoteError(502, `KIS 토큰 응답이 비어 있습니다: ${JSON.stringify(json).slice(0, 200)}`)
  }
  const entry: CachedToken = { accessToken, expiresAt: now + expiresIn }
  tokenCache.set(cacheKey, entry)
  return accessToken
}

// ---------------------------------------------------------------------------
// 공통 헬퍼
// ---------------------------------------------------------------------------
function buildAuthHeaders(accessToken: string, trId: string): Record<string, string> {
  const { appKey, appSecret } = readEnv()
  return {
    authorization: `Bearer ${accessToken}`,
    appkey: appKey,
    appsecret: appSecret,
    tr_id: trId,
    custtype: 'P', // 개인
    'content-type': 'application/json; charset=utf-8',
  }
}

function rangeToStartDate(range: string, today: Date): string {
  const d = new Date(today)
  switch (range) {
    case '1mo': d.setMonth(d.getMonth() - 1); break
    case '3mo': d.setMonth(d.getMonth() - 3); break
    case '6mo': d.setMonth(d.getMonth() - 6); break
    case '1y':  d.setFullYear(d.getFullYear() - 1); break
    case '2y':  d.setFullYear(d.getFullYear() - 2); break
    case '5y':  d.setFullYear(d.getFullYear() - 5); break
    case '10y': d.setFullYear(d.getFullYear() - 10); break
    case 'max': d.setFullYear(d.getFullYear() - 30); break
    default:    d.setFullYear(d.getFullYear() - 2)
  }
  return ymd(d)
}

function ymd(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}${m}${day}`
}

function intervalToPeriodCode(interval: string): 'D' | 'W' | 'M' {
  if (interval === '1mo') return 'M'
  if (interval === '1wk') return 'W'
  return 'D'
}

/** YYYYMMDD를 해당일 15:30 KST(=06:30 UTC) unix seconds로 — 국내 종가 시각 근사 */
function ymdToDomesticCloseUnix(yyyymmdd: string): number {
  const y = Number(yyyymmdd.slice(0, 4))
  const m = Number(yyyymmdd.slice(4, 6)) - 1
  const d = Number(yyyymmdd.slice(6, 8))
  // 15:30 KST = 06:30 UTC
  return Math.floor(Date.UTC(y, m, d, 6, 30) / 1000)
}

/** YYYYMMDD를 해당일 미국 동부 16:00 종가 UTC unix seconds로 근사 (DST 무시한 21:00 UTC) */
function ymdToOverseasCloseUnix(yyyymmdd: string): number {
  const y = Number(yyyymmdd.slice(0, 4))
  const m = Number(yyyymmdd.slice(4, 6)) - 1
  const d = Number(yyyymmdd.slice(6, 8))
  // 미국 동부 16:00 = UTC 21:00(표준시)/20:00(서머타임). 단순화로 21:00 사용.
  return Math.floor(Date.UTC(y, m, d, 21, 0) / 1000)
}

/**
 * KIS 초당 거래건수 한도 회피용 간격.
 *
 * 모의계좌 실효 한도는 **초당 1건**이다. 현재가와 기간시세를 간격 없이 연속 호출하면
 * 데몬이 꺼져 있어도 **두 번째 호출이 자기 자신과 겹쳐** EGW00201로 실패한다
 * (2026-08-04 실측: 3회 시도 전부 실패, 100% 재현). 재시도가 아니라 간격으로 푼다 —
 * 재시도는 실패한 호출까지 한도를 태워 데몬의 손절 감시 예산을 두 배로 잠식한다.
 */
const KIS_CALL_GAP_MS = 1100
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function toNumberOrNull(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null
  const n = typeof v === 'string' ? Number(v) : (v as number)
  return Number.isFinite(n) ? n : null
}

// ---------------------------------------------------------------------------
// 국내(KOSPI/KOSDAQ)
// ---------------------------------------------------------------------------
/** 시장별 조회 함수의 반환. fetchedAt은 디스패처가 한 곳에서 붙인다. */
type QuoteBase = Omit<QuoteResult, 'fetchedAt'>

async function getDomestic(params: QuoteParams): Promise<QuoteBase> {
  const ticker = params.ticker
  if (!/^\d{6}$/.test(ticker)) throw new QuoteError(400, '국내 ticker는 6자리 숫자여야 합니다.')

  const { baseUrl } = readEnv()
  const accessToken = await getAccessToken()

  // 1) 현재가
  const priceUrl = new URL(`${baseUrl}/uapi/domestic-stock/v1/quotations/inquire-price`)
  priceUrl.searchParams.set('fid_cond_mrkt_div_code', 'J') // J=주식
  priceUrl.searchParams.set('fid_input_iscd', ticker)
  const priceRes = await fetch(priceUrl, {
    headers: buildAuthHeaders(accessToken, 'FHKST01010100'),
  })
  if (!priceRes.ok) {
    const text = await priceRes.text().catch(() => '')
    throw new QuoteError(502, `KIS 국내 현재가 조회 실패 (${priceRes.status}): ${text.slice(0, 200)}`)
  }
  const priceJson: any = await priceRes.json()
  if (priceJson?.rt_cd && priceJson.rt_cd !== '0') {
    throw new QuoteError(404, `KIS 응답 오류: ${priceJson.msg1 ?? priceJson.msg_cd ?? '시세 없음'}`)
  }
  const priceOut = priceJson?.output ?? {}
  const price = toNumberOrNull(priceOut.stck_prpr)
  const previousClose = toNumberOrNull(priceOut.stck_prdy_clpr ?? priceOut.stck_sdpr)

  // 2) 기간별 시세(주봉/월봉 등)
  const interval = params.interval
  const today = new Date()
  const periodCode = intervalToPeriodCode(interval)
  const startDate = rangeToStartDate(params.range, today)
  const endDate = ymd(today)

  const chartUrl = new URL(
    `${baseUrl}/uapi/domestic-stock/v1/quotations/inquire-daily-itemchartprice`,
  )
  chartUrl.searchParams.set('fid_cond_mrkt_div_code', 'J')
  chartUrl.searchParams.set('fid_input_iscd', ticker)
  chartUrl.searchParams.set('fid_input_date_1', startDate)
  chartUrl.searchParams.set('fid_input_date_2', endDate)
  chartUrl.searchParams.set('fid_period_div_code', periodCode)
  chartUrl.searchParams.set('fid_org_adj_prc', '0') // 0=수정주가, 1=원주가

  await sleep(KIS_CALL_GAP_MS) // 현재가 호출과 같은 1초 창에 들어가지 않게 한다
  const chartRes = await fetch(chartUrl, {
    headers: buildAuthHeaders(accessToken, 'FHKST03010100'),
  })
  if (!chartRes.ok) {
    const text = await chartRes.text().catch(() => '')
    throw new QuoteError(502, `KIS 국내 기간시세 조회 실패 (${chartRes.status}): ${text.slice(0, 200)}`)
  }
  const chartJson: any = await chartRes.json()
  if (chartJson?.rt_cd && chartJson.rt_cd !== '0') {
    throw new QuoteError(404, `KIS 응답 오류: ${chartJson.msg1 ?? '차트 없음'}`)
  }
  const rows: any[] = chartJson?.output2 ?? []
  const candles: Candle[] = []
  for (const row of rows) {
    const date = String(row.stck_bsop_date ?? '')
    const o = toNumberOrNull(row.stck_oprc)
    const h = toNumberOrNull(row.stck_hgpr)
    const l = toNumberOrNull(row.stck_lwpr)
    const c = toNumberOrNull(row.stck_clpr)
    if (!/^\d{8}$/.test(date) || o == null || h == null || l == null || c == null) continue
    candles.push({ time: ymdToDomesticCloseUnix(date), open: o, high: h, low: l, close: c })
  }
  // KIS는 최신→과거 순으로 반환 — 차트는 오름차순 필요
  candles.sort((a, b) => a.time - b.time)

  return {
    symbol: ticker,
    price,
    previousClose,
    marketTime: candles.length ? candles[candles.length - 1].time : Math.floor(Date.now() / 1000),
    currency: 'KRW',
    candles,
  }
}

// ---------------------------------------------------------------------------
// 해외(NASDAQ/NYSE/AMEX)
// ---------------------------------------------------------------------------
async function getOverseas(params: QuoteParams, excd: string): Promise<QuoteBase> {
  const symbol = params.ticker.toUpperCase()
  if (!/^[A-Z][A-Z0-9.\-]{0,9}$/.test(symbol)) {
    throw new QuoteError(400, '해외 ticker 형식이 올바르지 않습니다.')
  }

  const { baseUrl } = readEnv()
  const accessToken = await getAccessToken()

  // 1) 현재가
  const priceUrl = new URL(`${baseUrl}/uapi/overseas-price/v1/quotations/price`)
  priceUrl.searchParams.set('AUTH', '')
  priceUrl.searchParams.set('EXCD', excd)
  priceUrl.searchParams.set('SYMB', symbol)
  const priceRes = await fetch(priceUrl, {
    headers: buildAuthHeaders(accessToken, 'HHDFS00000300'),
  })
  if (!priceRes.ok) {
    const text = await priceRes.text().catch(() => '')
    throw new QuoteError(502, `KIS 해외 현재가 조회 실패 (${priceRes.status}): ${text.slice(0, 200)}`)
  }
  const priceJson: any = await priceRes.json()
  if (priceJson?.rt_cd && priceJson.rt_cd !== '0') {
    // 해외 시세는 KIS에서 거래소별 시세 약관 신청이 필요할 수 있어 거부될 수 있다.
    throw new QuoteError(
      404,
      `KIS 응답 오류: ${priceJson.msg1 ?? '해외 시세 없음'} (해외 시세는 KIS 포털에서 별도 신청이 필요할 수 있습니다)`,
    )
  }
  const po = priceJson?.output ?? {}
  // 해외 현재가 응답 필드: last=현재가, base=전일종가 (KIS 해외주식 시세 표준)
  const price = toNumberOrNull(po.last)
  const previousClose = toNumberOrNull(po.base)

  // 2) 기간별 시세(일/주/월). 해외 차트 엔드포인트는 GAPCD(D/W/M) 사용.
  const today = new Date()
  const periodCode = intervalToPeriodCode(params.interval)
  const startDate = rangeToStartDate(params.range, today)
  const endDate = ymd(today)

  const chartUrl = new URL(
    `${baseUrl}/uapi/overseas-price/v1/quotations/inquire-daily-chartprice`,
  )
  chartUrl.searchParams.set('FID_COND_MRKT_DIV_CODE', 'N')
  chartUrl.searchParams.set('FID_INPUT_ISCD', symbol)
  chartUrl.searchParams.set('FID_INPUT_DATE_1', startDate)
  chartUrl.searchParams.set('FID_INPUT_DATE_2', endDate)
  chartUrl.searchParams.set('FID_PERIOD_DIV_CODE', periodCode)
  // 일부 환경에서 EXCD 추가 필요 — 빈값으로 두면 SYMB 매칭으로 동작
  chartUrl.searchParams.set('FID_EXCH_CODE', excd)

  // 초당 한도는 앱키 단위 계정 전역이라 해외 경로도 같은 제약을 받는다(국내에서 실측).
  await sleep(KIS_CALL_GAP_MS)
  const chartRes = await fetch(chartUrl, {
    headers: buildAuthHeaders(accessToken, 'FHKST03030100'),
  })
  if (!chartRes.ok) {
    const text = await chartRes.text().catch(() => '')
    throw new QuoteError(502, `KIS 해외 기간시세 조회 실패 (${chartRes.status}): ${text.slice(0, 200)}`)
  }
  const chartJson: any = await chartRes.json()
  if (chartJson?.rt_cd && chartJson.rt_cd !== '0') {
    throw new QuoteError(404, `KIS 응답 오류: ${chartJson.msg1 ?? '해외 차트 없음'}`)
  }
  const rows: any[] = chartJson?.output2 ?? []
  const candles: Candle[] = []
  for (const row of rows) {
    // KIS 해외 차트 응답 필드명: stck_bsop_date / ovrs_nmix_oprc / ovrs_nmix_hgpr / ovrs_nmix_lwpr / ovrs_nmix_prpr
    const date = String(row.stck_bsop_date ?? row.xymd ?? '')
    const o = toNumberOrNull(row.ovrs_nmix_oprc ?? row.open)
    const h = toNumberOrNull(row.ovrs_nmix_hgpr ?? row.high)
    const l = toNumberOrNull(row.ovrs_nmix_lwpr ?? row.low)
    const c = toNumberOrNull(row.ovrs_nmix_prpr ?? row.clos)
    if (!/^\d{8}$/.test(date) || o == null || h == null || l == null || c == null) continue
    candles.push({ time: ymdToOverseasCloseUnix(date), open: o, high: h, low: l, close: c })
  }
  candles.sort((a, b) => a.time - b.time)

  return {
    symbol,
    price,
    previousClose,
    marketTime: candles.length ? candles[candles.length - 1].time : Math.floor(Date.now() / 1000),
    currency: 'USD',
    candles,
  }
}

// ---------------------------------------------------------------------------
// 디스패처 (공개 진입점)
// ---------------------------------------------------------------------------
export async function getQuote(params: QuoteParams): Promise<QuoteResult> {
  const ticker = String(params.ticker ?? '').trim()
  const market = String(params.market ?? 'KOSPI').trim().toUpperCase()
  const interval = String(params.interval ?? '1wk').trim()
  const range = String(params.range ?? '2y').trim()

  if (!ticker) throw new QuoteError(400, 'ticker는 필수입니다.')
  if (!ALLOWED_INTERVALS.has(interval)) throw new QuoteError(400, `허용되지 않은 interval: ${interval}`)
  if (!ALLOWED_RANGES.has(range)) throw new QuoteError(400, `허용되지 않은 range: ${range}`)

  const normalized = { ticker, market, interval, range }

  // fetchedAt은 여기 한 곳에서 붙인다 — Vercel 함수와 vite dev 미들웨어가 이 함수를
  // 공유하므로 둘 다 동일하게 시각을 얻는다.
  const stamp = (r: QuoteBase): QuoteResult => ({ ...r, fetchedAt: Math.floor(Date.now() / 1000) })

  if (DOMESTIC_MARKETS.has(market)) {
    return stamp(await getDomestic(normalized))
  }
  const excd = OVERSEAS_EXCD[market]
  if (excd) {
    return stamp(await getOverseas(normalized, excd))
  }
  throw new QuoteError(400, `지원하지 않는 market: ${market}`)
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    const data = await getQuote({
      ticker: String(req.query.ticker ?? ''),
      market: String(req.query.market ?? 'KOSPI'),
      interval: String(req.query.interval ?? '1wk'),
      range: String(req.query.range ?? '2y'),
    })
    // CDN 1분 캐시 — KIS rate-limit 보호와 신선도의 절충(A-4).
    // 이전 값(300/600)은 최악 15분 낡은 시세를 줬다. 손절선 근접도를 보는 화면에서
    // 15분 지연은 오판을 부른다. 60/60이면 최악 2분이고, 상세 패널이 자동 폴링을 하지
    // 않으므로(A-1) KIS 호출은 종목당 분당 최대 2건에 그친다.
    res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=60')
    res.status(200).json(data)
  } catch (e) {
    if (e instanceof QuoteError) {
      res.status(e.status).json({ error: e.message })
    } else {
      res.status(500).json({ error: e instanceof Error ? e.message : '시세 조회 중 알 수 없는 오류' })
    }
  }
}
