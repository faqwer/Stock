/**
 * 종목마스터 갱신 — KIS `kospi_code.mst.zip` 다운로드 · 파싱 · 자기검증 · 원자적 교체 (후보 `EU` ① R1-5)
 *   docs/WORK-2026-12-09-core-removal-spec.md §4 ① R1-5
 *
 * **마스터 헬퍼의 유일한 소유자다**(⛔ 사본 금지 — 옛 소유자 `core-monthly.mjs` 는 여기서 import 한다).
 * 소비처 3곳: 주도주 L1(`leader-l1.mjs`) · 섹터 지도(`sector-map.mjs`) · 유니버스 캔들(`fetch-candles.mjs` 가
 * `cache/master/kospi_code.parsed.json` 을 읽는다). 월간 보유 삭제로 `core-monthly` 가 장후 패스에서 빠져도
 * 마스터 갱신은 멈추지 않는다 — 멈추면 게이트는 초록인 채(직전 파일이 남는다) 15일 뒤부터 L1 업종 맵·KOSPI100 목록이 낡는다.
 *
 * 설계 불변식:
 *  - **KIS 앱키·REST 호출 0 · KRX 0** — 별 도메인 정적 파일이라 limiter 예산을 쓰지 않는다(pid 락 불필요).
 *  - **자기검증을 통과한 파일만 캐시를 덮는다**(검증 실패·다운로드 실패 = 직전 파일 유지).
 *  - 발동: 다음 거래일이 그 달 1~5번째 거래일 **이고** 캐시 zip 의 mtime(KST) 월 ≠ 다음 거래일의 월(또는 파일 부재).
 *    아니면 즉시 no-op(exit 0) — 매 거래일 장후에 무조건 걸어도 된다.
 *  - 실패: 직전 파일 유지 + 텔레그램 1건 + exit 1(장후 마커 `failed` → 창 1~5번째 동안 다음 장후가 재시도).
 *  - 쓰기 대상은 `cache/master/` 1곳뿐이다.
 */

import { mkdirSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { inflateRawSync } from 'node:zlib'

import { CORE_REFRESH_MAX_ORDINAL, kstParts, nextTradingDay, tradingDayOrdinalInMonth } from '../engine/calendar.mjs'
import { httpTimeoutMs, timeoutMessage } from '../engine/httpTimeout.mjs'
import { cachePath } from '../engine/paths.mjs'
import { writeJSON } from '../engine/state.mjs'

/** §5.1 — KIS 종목마스터. REST 포털이 아닌 별 도메인이라 앱키가 필요 없다. */
export const MASTER_URL = 'https://new.real.download.dws.co.kr/common/master/kospi_code.mst.zip'

/**
 * KRX 응답 행 수 하한 — 이보다 적으면 **부분 응답**으로 본다. 실측 939행(2026-11-03 `stk_bydd_trd` · DK 백로그).
 * 주도주 L1 이 같은 값을 import 한다(사본 방지). ponytail: 상장 종목 수가 크게 줄면 이 값을 내린다.
 */
export const KRX_MIN_ROWS = 700

/** §5.5 — 이전 마스터 파일을 계속 써도 되는 나이 상한 (U-1 실측 후 확정). */
export const MASTER_MAX_AGE_MS = 15 * 24 * 60 * 60 * 1000

/** part2(행 끝 고정폭 블록) 길이 — `parseMasterFile` 주석의 227. 섹터 지도·L1 이 같은 값을 import 한다(사본 방지). */
export const MASTER_PART2_LEN = 227

export const masterZipPath = () => cachePath('master', 'kospi_code.mst.zip')
export const masterParsedPath = () => cachePath('master', 'kospi_code.parsed.json')

const warn = (code, severity, message, at = new Date().toISOString()) => ({ code, severity, message, at })

/**
 * zip 안의 **첫 엔트리**를 편다. 마스터 zip 은 항상 `kospi_code.mst` 하나뿐이다.
 *
 * 의존성을 늘리지 않으려고 local file header 만 읽는다(사다리 3번 — `node:zlib` 이 이미 있다).
 * 형식이 예상 밖이면 **던진다** — 조용히 빈 문자열을 돌려주면 자기검증이 "0 종목" 으로
 * 통과 실패하며 원인을 잃는다.
 */
export function unzipFirstEntry(zip) {
  if (!Buffer.isBuffer(zip) || zip.length < 30) throw new Error(`zip 이 너무 짧다 (${zip?.length ?? 0} bytes)`)
  if (zip.readUInt32LE(0) !== 0x04034b50) {
    throw new Error(`zip local file header 서명이 아니다 (0x${zip.readUInt32LE(0).toString(16)})`)
  }
  const method = zip.readUInt16LE(8)
  const csize = zip.readUInt32LE(18)
  const start = 30 + zip.readUInt16LE(26) + zip.readUInt16LE(28)
  const body = csize > 0 ? zip.subarray(start, start + csize) : zip.subarray(start)
  if (method === 0) return body
  if (method !== 8) throw new Error(`지원하지 않는 압축 방식 (method=${method})`)
  return inflateRawSync(body)
}

/**
 * §5.2 파싱 + §5.3 자기검증 (D-3 · fail-closed).
 *
 * ⚠️ **오프셋은 227 이다.** 공식 `kis_kospi_code_mst.py` 의 `row[-228:]` 는 파이썬이 줄
 * 끝의 `\n` 을 포함한 채 자르기 때문이고, 실데이터는 227자다(스펙 §5.2 본문도 그렇게 적었다).
 * 228 로 자르면 전 필드가 한 칸씩 밀려 **K100 이 0 건**으로 나온다(2026-08-31 실측).
 *
 * @returns 성공이면 파싱 결과, 자기검증 실패면 `null` (호출자가 fail-closed 를 실행한다)
 */
export function parseMasterFile(buf, { sourceUrl = MASTER_URL, sourceMTime = null, warnings = [] } = {}) {
  const text = new TextDecoder('euc-kr').decode(buf)
  const rows = text.split(/\r?\n/).filter((l) => l.length > MASTER_PART2_LEN)
  const tickers = []
  let kospi100Count = 0
  let kospi50Count = 0
  let kospi200SectorCount = 0
  for (const row of rows) {
    const p2 = row.slice(-MASTER_PART2_LEN)
    const p1 = row.slice(0, row.length - MASTER_PART2_LEN)
    const ticker = p1.slice(0, 9).trim()
    const kospi100 = p2[19] === 'Y'
    const kospi50 = p2[20] === 'Y'
    const sector = p2[18]
    if (kospi100) kospi100Count += 1
    if (kospi50) kospi50Count += 1
    if (sector !== '0') kospi200SectorCount += 1
    tickers.push({
      ticker,
      standardCode: p1.slice(9, 21).trim(),
      name: p1.slice(21).trim(),
      kospi100,
      kospi50,
      kospi200Sector: sector,
    })
  }

  // D-3 자기검증. 포맷이 바뀌면 여기서 멈춘다 — 섹터 지도·유니버스 캔들이 근거 없는 소속을 쓰는 것보다 낫다.
  // (경고 code 는 옛 이름 그대로다 — 이름 정리는 EU ② 에서 한다.)
  if (kospi100Count !== 100 || kospi50Count !== 50) {
    warnings.push(
      warn(
        'CORE_MASTER_STALE',
        'warn',
        `마스터 파일 자기검증 실패 (K100=${kospi100Count}, K50=${kospi50Count}) — 마스터 캐시를 갱신하지 않는다`,
      ),
    )
    return null
  }

  return {
    parsedAt: new Date().toISOString(),
    sourceUrl,
    sourceMTime,
    rowCount: rows.length,
    kospi100Count,
    kospi50Count,
    kospi200SectorCount,
    tickers,
  }
}

/**
 * §5.1 다운로드. **타임아웃 필수** — 새 아웃바운드 fetch 는 예외 없이 `httpTimeoutMs` 를 단다.
 * @returns `{ buf, lastModified }` · 실패 시 던진다
 */
export async function downloadMasterFile({ fetchImpl = fetch, url = MASTER_URL } = {}) {
  const timeoutMs = httpTimeoutMs('MASTER_DOWNLOAD_TIMEOUT_MS', 30_000)
  let res
  try {
    res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) })
  } catch (e) {
    throw new Error(`마스터 파일 다운로드 실패 (${url}): ${timeoutMessage(e, timeoutMs)}`)
  }
  if (!res?.ok) throw new Error(`마스터 파일 응답 이상 (${url}): HTTP ${res?.status}`)
  const buf = Buffer.from(await res.arrayBuffer())
  if (buf.length < 1024) throw new Error(`마스터 파일이 비정상적으로 작다 (${buf.length} bytes)`)
  return { buf, lastModified: res.headers?.get?.('last-modified') ?? null }
}

/** 캐시 zip 의 mtime(ms). 없거나 판독 불가면 `null`. */
export function masterZipMtimeMs() {
  try {
    return statSync(masterZipPath()).mtimeMs
  } catch {
    return null
  }
}

/** 캐시 zip 의 나이(ms). 없거나 판독 불가면 `null`. */
export function previousMasterAge() {
  const m = masterZipMtimeMs()
  return m === null ? null : Date.now() - m
}

/**
 * 발동 판정 — 순수 함수(R1-5). 다음 거래일이 그 달 1~`CORE_REFRESH_MAX_ORDINAL` 번째 거래일 **이고**
 * 캐시 zip 의 mtime(KST) 월이 다음 거래일의 월과 다르거나 파일이 없을 때만 참.
 *
 * @param now 판정 시각
 * @param mtimeMs 캐시 zip 의 mtime(ms) · 부재면 `null`
 */
export function masterRefreshDue({ now = new Date(), mtimeMs = null } = {}) {
  const target = nextTradingDay(now)
  const targetMonth = kstParts(target).isoDate.slice(0, 7)
  const ordinal = tradingDayOrdinalInMonth(target)
  const fileMonth = Number.isFinite(mtimeMs) ? kstParts(new Date(mtimeMs)).isoDate.slice(0, 7) : null
  const due = ordinal >= 1 && ordinal <= CORE_REFRESH_MAX_ORDINAL && fileMonth !== targetMonth
  return { due, targetDate: kstParts(target).isoDate, targetMonth, ordinal, fileMonth }
}

/**
 * 다운로드 → 파싱·자기검증 → (통과분만) 원자적 교체. **던지지 않는다.**
 * @returns `{ ok, warnings }`
 */
export async function refreshMaster({ fetchImpl = fetch, log = () => {} } = {}) {
  const warnings = []
  try {
    const { buf, lastModified } = await downloadMasterFile({ fetchImpl })
    const parsed = parseMasterFile(unzipFirstEntry(buf), { sourceMTime: lastModified, warnings })
    // ★ **자기검증을 통과한 파일만 캐시를 덮는다.** 먼저 덮으면 포맷이 바뀐 날 직전 좋은 파일을 우리가 지운다.
    if (!parsed) return { ok: false, warnings }
    mkdirSync(dirname(masterZipPath()), { recursive: true })
    // 순서: parsed.json 먼저 · 발동 판정 키(zip mtime)는 마지막 — parsed 쓰기가 실패하면 zip 이 옛 달로 남아 다음 장후가 재시도한다.
    writeJSON(masterParsedPath(), parsed)
    const tmp = `${masterZipPath()}.tmp`
    writeFileSync(tmp, buf, { mode: 0o600 })
    renameSync(tmp, masterZipPath())
    log(`종목마스터 갱신 완료 — ${parsed.rowCount}행 (K100=${parsed.kospi100Count})`)
    return { ok: true, warnings }
  } catch (e) {
    log(`종목마스터 조달 실패: ${e.message}`)
    warnings.push(warn('CORE_MASTER_STALE', 'warn', `마스터 파일 조달 실패 — ${e.message}`))
    return { ok: false, warnings }
  }
}

/** 발동 판정 + 갱신. @returns `{ due, ok, warnings, ...판정 }` */
export async function maybeRefreshMaster({ now = new Date(), fetchImpl = fetch, mtimeMs = masterZipMtimeMs(), log = () => {} } = {}) {
  const d = masterRefreshDue({ now, mtimeMs })
  if (!d.due) {
    log(`발동 조건 미충족 — 다음 거래일 ${d.targetDate}(${d.ordinal}번째) · 캐시 ${d.fileMonth ?? '없음'}`)
    return { ...d, ok: false, warnings: [] }
  }
  log(`갱신 시작 — 다음 거래일 ${d.targetDate}(${d.ordinal}번째) · 캐시 ${d.fileMonth ?? '없음'}`)
  return { ...d, ...(await refreshMaster({ fetchImpl, log })) }
}

// ---------------------------------------------------------------------------
// CLI — 장후 자동 패스 단계 3 (`gui/main/postmarket.ts`)
//
//   node --env-file=.env scripts/kis-master.mjs
// ---------------------------------------------------------------------------

async function main() {
  const log = (m) => console.log(`  [종목마스터] ${m}`)
  const r = await maybeRefreshMaster({ log })
  for (const w of r.warnings) console.log(`  [${w.severity}] ${w.code}: ${w.message}`)
  if (!r.due) {
    console.log('발동 조건 미충족 — 마스터 캐시를 건드리지 않았다.')
    return
  }
  if (r.ok) {
    console.log(`✅ 종목마스터 갱신 (${r.targetMonth})`)
    return
  }
  // 알림 실패가 결과를 바꾸지 않는다 — exit 1 은 그대로(다음 장후 재시도).
  try {
    const { sendText } = await import('../engine/notify/telegram.mjs')
    await sendText(
      `⚠️ 종목마스터 갱신 실패 — ${r.targetMonth}\n` +
        '섹터 지도·유니버스 캔들·주도주 L1 은 직전 파일을 사용합니다. 보유 종목 손절 감시는 영향받지 않습니다.\n' +
        '다음 거래일 장후 정산이 자동으로 재시도합니다 (그 달 5번째 거래일까지).' +
        r.warnings.map((w) => `\n· ${w.message}`).join(''),
    )
  } catch (e) {
    console.log(`   텔레그램 알림 실패 (결과에는 영향 없음): ${e instanceof Error ? e.message : String(e)}`)
  }
  process.exitCode = 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(`[kis-master] ${e instanceof Error ? e.message : String(e)}`)
    process.exit(1)
  })
}
