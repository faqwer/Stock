#!/usr/bin/env node
/**
 * 후보 `L` — 1단계 선발 규칙 백테스트 (KRX 일별매매정보 · `DM` 이후 규칙) (2026-11-03)
 *
 *     node --env-file=.env scripts/analysis/l-backtest.mjs --fetch --from 20231101 --to 20261102   # KRX 백필(평일 × 4서비스 · 캐시 있으면 건너뜀)
 *     node --env-file=.env scripts/analysis/l-backtest.mjs --fetch --etf --from 20100104 --to 20261118 --max-calls 5000   # EK-1 ETF 백필(raw-etf/ · 순차)
 *     node scripts/analysis/l-backtest.mjs --run --load-from 20231101 [--from …] [--to …] [--h 5] [--tag x]  # 호출 0 · 캐시로 재현·집계
 *       ⚠️ --load-from·--to 로 **원천 구간을 잘라라** — 떨어진 두 기간을 한 번에 읽으면 종목 시계열이 공백을 건너 이어 붙는다
 *
 * 무엇을 재나 (스펙 docs/archive/WORK-2026-11-03-l-selection-backtest.md):
 *   거래일 t 마다 운영 1단계를 **같은 함수로** 재현한다 —
 *     풀 = t-1 KRX 거래량 상위 30/시장(보통주 6자리 · 상품명 제외 · 가격 3,000~1,000,000 = DM 규칙)
 *     국면 = t-1 까지 KOSPI·KOSDAQ 지수 종가로 `decideRegime`(히스테리시스 포함)
 *     지표·필터·점수·부합 분할·15건 컷 = `screen-candidates.mjs` 의 `rowFromCandles`·`rankCandidates` 그대로
 *     활성 전략 = 출하 기본(`seed-strategies.mjs::SETTINGS`·`STRATEGIES`) — 사용자 설정이 아니다
 *   그리고 t 시가 진입 가정의 전방 성과를 센다 — 선발 15건 · 부합 묶음 · 풀 전체(대조군) · 지수.
 *   ① 수익률: t 시가 → t+H-1 종가 ② 국면 손절·익절(1차) 선착: t 시가 진입 · 일봉 · 같은 봉에 둘 다 닿으면 손절(보수).
 *
 * 알려진 한계(결과와 함께 적는다):
 *   - KOSPI100 캐시 풀은 **넣지 않는다** — 과거 구성 원천이 없어 현재 구성을 쓰면 생존 편향.
 *   - 전략별 진입 트리거(BREAKOUT 지정가 등)·2단계 가격 창·재무 D 게이트·공시 배제·정원·예산은 재현하지 않는다(1단계 선발만).
 *   - KRX 는 비수정주가 — 창 안에 일간 ±31% 초과 변동(권리 이벤트 추정)이 있는 종목·날은 버린다.
 *   - 비용(수수료·세금·슬리피지) 미반영 — 대조군과의 **차이**만 본다. ⛔ 절대 성과로 인용하지 마라.
 *
 * ── 이 파일의 계약 (l-pool-probe.mjs 와 같은 결) ─────────────────────────────
 *  1. 매매 경로가 아니다(import 0) · 2. `test-gate` 미등록 · 3. `state/` 쓰기 0 — 산출물은 원천 폴더(`bt-paths`) + 호출 장부 `cache/krx-fetch-ledger.json` 뿐
 *  4. KIS 0 · 5. 인증키는 헤더 `AUTH_KEY` 로만 · 예외는 `e.name` 만 · 6. ⛔ 원천·캐시 커밋·업로드 금지(약관 §11②) — 문서엔 집계만
 * ──────────────────────────────────────────────────────────────────────────
 * 면책: 분석 도구이며 투자 자문이 아니다. 과거 재현은 미래 성과를 보장하지 않는다.
 */
import { BT_DIR, BT_RAW, BT_EXT, BT_ETF } from './bt-paths.mjs'

import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { KRX_ETF_PATH, KRX_KOSDAQ_STOCK_PATH, KRX_KOSPI_STOCK_PATH, krxGet, krxNum } from '../../engine/krx.mjs'
import { cachePath } from '../../engine/paths.mjs'
import { emptyIsGap, isEmptyFile, isoOf, recentTradingDays } from './bt-coverage.mjs'

const OUT_DIR = BT_DIR
const RAW_DIR = BT_RAW
// DN-1 H5b — `--ext`: 주식 2서비스만 · 추가 필드(시가총액·상장주식수·등락률·대비) · 별도 폴더(기존 raw 는 1~6회차·DN-1 재현용으로 불변)
const EXT = process.argv.includes('--ext')
const EXT_DIR = BT_EXT
// EK-1 — `--etf`: ETF 일별 1서비스 · 별도 폴더 `raw-etf/`(주식 판독이 ETF 행을 못 읽게 · 판독 함수도 나눈다) · 순차 호출(conc 1)
const ETF_MODE = process.argv.includes('--etf')
const SVC = {
  KOSPI: KRX_KOSPI_STOCK_PATH,
  KOSDAQ: KRX_KOSDAQ_STOCK_PATH,
  IDX_KOSPI: 'idx/kospi_dd_trd',
  IDX_KOSDAQ: 'idx/kosdaq_dd_trd',
  ETF: KRX_ETF_PATH, // ⛔ raw 모드 순회에 넣지 않는다(STOCK_SVCS)
}
const STOCK_SVCS = Object.keys(SVC).filter((s) => s !== 'ETF')
/** 실행당 호출 상한 기본값(EK-1 · 2026-11-19 사용자 승인 — ETF 백필 ≈4,400 을 하루에 · 키 한도 10,000 의 절반). 하루 상한은 장부(ledgerCap)가 따로 본다. */
export const MAX_CALLS_DEFAULT = 5000
/** 연속 실패 이 횟수에서 멈춘다 — 장애·한도 초과 중에 남은 일감 수천 건을 실패로 태우지 않게(받은 파일은 남고 재실행 = 이어 받기). */
export const STOP_AFTER_FAILS = 5
const IDX_NAME = { IDX_KOSPI: '코스피', IDX_KOSDAQ: '코스닥' }
const log = (s) => process.stdout.write(`${s}\n`)
const num = (v) => {
  if (v === undefined || v === null || v === '' || v === '-') return null
  const n = Number(String(v).replaceAll(',', ''))
  return Number.isFinite(n) ? n : null
}
const ymd = (d) => d.toISOString().slice(0, 10).replaceAll('-', '')
const rawFile = (svc, day) => join(svc === 'ETF' ? BT_ETF : EXT ? EXT_DIR : RAW_DIR, `${svc}-${day}.json`)
const oldRaw = (svc, day) => join(RAW_DIR, `${svc}-${day}.json`)

// ── 백필 ────────────────────────────────────────────────────────────────
/** 하루·서비스 1건. 저장은 압축 행(종목 [코드,이름,시,고,저,종,거래량,거래대금] · 지수 {close} ·
 *  ETF [코드,이름,시,고,저,종,거래량,거래대금,NAV,순자산,기초지수명,기초지수종가] — 코드 = KRX `ISU_CD`(6자리 단축코드)). 0행 = 휴장 → `[]` 저장.
 *  HTTP 는 `engine/krx.mjs::krxGet` 1벌(헤더 인증·타임아웃·URL/키 비노출) — `rejected` = 키 거부(401·403)·한도 초과(429) → 백필이 즉시 멈춘다.
 *  refuseEmpty — 거래일로 알려진 날의 0행은 **미공개**일 수 있다(KRX 는 익일 공개) → 쓰지 않고 실패로 돌려준다
 *  (`[]` 를 남기면 휴장으로 영구 캐시돼 다시 받지 않는다 · 장후 수집기 `collect-backtest-data.mjs` 가 켠다). */
export async function fetchOne(svc, day, key, { refuseEmpty = false } = {}) {
  countCall() // DU §12 R5-4 — 실제 HTTP 요청 1건 = 장부 +1(재수집·장후 수집기 공용 · 수집기 코드 무수정으로 같은 장부에 실린다)
  if (!SVC[svc]) return { ok: false, why: `알 수 없는 서비스(${svc})` }
  // `fetch` 는 호출 시점의 전역(테스트 mock 이 import 뒤에 갈아 끼운다) · 사유 = krxGet 의 detail(HTTP 상태·e.name 까지 · URL·본문 0)
  const g = await krxGet(fetch, key, SVC[svc], day)
  if (!g.ok) return { ok: false, why: g.detail, rejected: g.reason === 'KEY_REJECTED' || g.detail === 'HTTP 429' }
  const rows = g.rows
  if (rows.some((r) => r.BAS_DD && r.BAS_DD !== day)) return { ok: false, why: 'BAS_DD 불일치' }
  if (refuseEmpty && rows.length === 0) return { ok: false, why: '0행(미공개)' }
  let out
  if (svc.startsWith('IDX_')) {
    const r = rows.find((x) => x.IDX_NM === IDX_NAME[svc])
    out = rows.length === 0 ? [] : r ? { close: num(r.CLSPRC_IDX) } : null
    if (out === null) return { ok: false, why: `지수 이름 없음(${IDX_NAME[svc]})` }
  } else if (svc === 'ETF') {
    // EK-1 §8.2 — 숫자는 쉼표 없는 문자열이라 krxNum(엄격 · 빈 값 = null · ⛔ 0 세탁 금지). 지수 칸이 빈 행이 실제로 있다(null 로 둔다).
    out = rows.map((r) => [String(r.ISU_CD ?? ''), String(r.ISU_NM ?? ''), ...['TDD_OPNPRC', 'TDD_HGPRC', 'TDD_LWPRC', 'TDD_CLSPRC', 'ACC_TRDVOL', 'ACC_TRDVAL', 'NAV', 'INVSTASST_NETASST_TOTAMT'].map((k) => krxNum(r[k])), typeof r.IDX_IND_NM === 'string' && r.IDX_IND_NM.trim() ? r.IDX_IND_NM.trim() : null, krxNum(r.OBJ_STKPRC_IDX)])
  } else {
    out = rows.map((r) => [
      String(r.ISU_CD ?? ''),
      String(r.ISU_NM ?? ''),
      num(r.TDD_OPNPRC),
      num(r.TDD_HGPRC),
      num(r.TDD_LWPRC),
      num(r.TDD_CLSPRC),
      num(r.ACC_TRDVOL),
      num(r.ACC_TRDVAL),
      // --ext: [8] 시가총액 [9] 상장주식수 [10] 등락률(%) [11] 대비 — 등락률·대비는 KRX 기준가(권리락·분할 반영) 대비라 수정 수익률의 원천
      ...(EXT ? [num(r.MKTCAP), num(r.LIST_SHRS), num(r.FLUC_RT), num(r.CMPPREVDD_PRC)] : []),
    ])
  }
  mkdirSync(dirname(rawFile(svc, day)), { recursive: true })
  writeFileSync(`${rawFile(svc, day)}.tmp`, JSON.stringify(out))
  renameSync(`${rawFile(svc, day)}.tmp`, rawFile(svc, day)) // 반쪽 파일이 캐시로 굳지 않게
  return { ok: true, n: Array.isArray(out) ? out.length : 1 }
}

// DU R5-4 — 하루 호출 장부(KST 날짜 · 재시도 포함 호출마다 +1 · `fetchOne` 이 센다 = 재수집 + 장후 수집기).
//   쓰기 주체는 이 파일 하나(GUI 는 표시·게이트 판독만 · 판독 사본 `gui/main/backtest.ts::readLedger` — 같은 규칙 · G-DU12 가 둘을 같은 픽스처로 잰다).
//   위치 = **데이터 루트 `cache/krx-fetch-ledger.json` 고정**(§12 리뷰 차단) — 한도 10,000 은 인증키 단위인데 원천 폴더(BT_DIR)마다
//   장부를 두면 §12-A 로 폴더를 바꾸는 순간 오늘 장부가 0 부터 다시 열려 합계가 한도를 넘는다(그날 장후 leader-l1·core-monthly 거부 = 매매 영향).
//   CLI 단독 실행(STOCK_ROOT 미설정)은 `engine/paths.mjs` 기본 데이터 루트 규약을 따른다(bt-paths 기본값 cache/l-backtest/ 와 같은 축).
//   인증키 한도 10,000회/일(약관 §8④)보다 낮게 멈춘다. CLI 기본 상한은 8,000 · GUI 는 `--ledger-cap`(= 한도 − 운영 예약 ·
//   원천 `gui/main/backtest.ts::krxBudget`)을 넘긴다(DU §12 R5 개정).
export const DAILY_CALL_CAP = 8000
export const LEDGER_FILE = 'krx-fetch-ledger.json'
export const LEDGER_PATH = cachePath(LEDGER_FILE)
/** 이행 — 옛 위치(원천 폴더 아래 · §12 이전). 새 위치가 없을 때만 오늘 값을 이어받는다(과대 집계 쪽이 안전 — 대가는 그날 재수집 몫 감소뿐). */
const LEGACY_LEDGER = join(OUT_DIR, LEDGER_FILE)
const kstDate = (now = new Date()) => new Date(now.getTime() + 9 * 3600_000).toISOString().slice(0, 10)
/**
 * 장부 판독 → `{ date: 오늘, calls }`. 규칙(GUI 사본과 같다):
 *  부재 = 0(오늘 첫 호출) · 날짜가 오늘이 아님 = 0 · **손상(파싱 불가·형식 위반·판독 오류)은 0 으로 접지 않는다** —
 *  파일이 오늘(KST mtime) 쓰였으면 `calls: null`(몫 미지 → 재수집하지 않는다) · 어제 이전에 쓰였으면 지난 장부라 0(다음 날 자동 회복).
 *  새 위치가 부재면 옛 위치를 같은 규칙으로 읽는다(이행).
 */
export function readLedger(file = LEDGER_PATH, now = new Date(), legacy = LEGACY_LEDGER) {
  const today = kstDate(now)
  const one = (f) => {
    let text
    try {
      text = readFileSync(f, 'utf8')
    } catch (e) {
      if (e?.code === 'ENOENT') return undefined
      log(`⚠️ 호출 장부 판독 실패(${e?.name}) — 오늘 몫 미지`)
      return null
    }
    let j = null
    try {
      j = JSON.parse(text)
    } catch {}
    if (j && typeof j === 'object' && typeof j.date === 'string') {
      if (j.date !== today) return 0
      if (Number.isInteger(j.calls) && j.calls >= 0) return j.calls
    }
    try {
      if (kstDate(statSync(f).mtime) !== today) return 0
    } catch {}
    log(`⚠️ 호출 장부 손상(${LEDGER_FILE}) — 오늘 몫 미지 · 고치지 않는다`)
    return null
  }
  const v = one(file)
  if (v !== undefined) return { date: today, calls: v }
  const old = legacy && legacy !== file ? one(legacy) : undefined
  return { date: today, calls: old === undefined ? 0 : old }
}
function writeLedger(L) {
  mkdirSync(dirname(LEDGER_PATH), { recursive: true })
  writeFileSync(`${LEDGER_PATH}.tmp`, JSON.stringify(L)) // 원자적 — 반쪽 장부가 하루 상한을 0 으로 되돌리지 않게
  renameSync(`${LEDGER_PATH}.tmp`, LEDGER_PATH)
}
/** 장부 +1(판독 → 증가 → 원자적 쓰기 · 동기라 같은 프로세스의 두 작업자가 끼어들지 않는다 · 프로세스 간은 GUI 슬롯·COLLECTING 이 배제).
 *  손상(미지)이면 쓰지 않는다(덮으면 미지가 작은 값으로 세탁된다) · 쓰기 실패는 경고만 — 장후 수집기는 "실패해도 exit 0" 계약이고
 *  수집기 몫은 GUI 예약(COLLECT_KRX_RESERVE)이 덮는다 · 재수집의 상한 판정은 `backfill` 의 메모리 계수가 소유한다(아래). */
function countCall() {
  const L = readLedger()
  if (L.calls === null) return
  L.calls++
  try {
    writeLedger(L)
  } catch (e) {
    log(`⚠️ 호출 장부 쓰기 실패(${e?.name}) — 오늘 집계가 모자랄 수 있다`)
  }
}

/**
 * 백필. 없는 파일만 받는다 + DU R5-3: 최근 10거래일의 0행은 미게시일 수 있어 `[]` 로 저장하지 않고(refuseEmpty),
 * 그 창의 기존 `[]` 파일은 다시 받는다(판정 1벌 = `bt-coverage.mjs::emptyIsGap`).
 * 반환·종료 마커(R5-5): `{ ok, failed, calls, stopped: null|'max'|'daily-cap'|'max-calls'|'rejected'|'consecutive-fail', remaining }`.
 *  EK-1 — maxCalls(이번 실행 호출 상한 · 재시도 포함) · 키 거부·한도 초과(`rejected`) = 그 자리에서 정지 · 연속 실패 STOP_AFTER_FAILS = 정지.
 *  정지해도 받은 파일은 남는다(파일마다 원자적 쓰기) — 재실행 = 이어 받기.
 */
export async function backfill(from, to, key, { max = 0, conc = 2, now = new Date(), ledgerCap = DAILY_CALL_CAP, maxCalls = MAX_CALLS_DEFAULT } = {}) {
  const cap = Number.isInteger(ledgerCap) && ledgerCap >= 0 ? ledgerCap : DAILY_CALL_CAP // 잘못된 값은 느슨하게 풀지 않고 기본 상한
  const callCap = Number.isInteger(maxCalls) && maxCalls > 0 ? maxCalls : MAX_CALLS_DEFAULT // 같은 결 — 0·음수·NaN 을 "무제한" 으로 풀지 않는다
  mkdirSync(ETF_MODE ? BT_ETF : EXT ? EXT_DIR : RAW_DIR, { recursive: true })
  const recent = recentTradingDays(now)
  const need = (f, iso) => !existsSync(f) || (isEmptyFile(f) && emptyIsGap(iso, recent))
  const jobs = []
  for (let d = new Date(`${from.slice(0, 4)}-${from.slice(4, 6)}-${from.slice(6)}T00:00:00Z`); ymd(d) <= to; d.setUTCDate(d.getUTCDate() + 1)) {
    const w = d.getUTCDay()
    if (w === 0 || w === 6) continue
    const iso = isoOf(ymd(d))
    if (EXT || ETF_MODE) {
      // 휴장일은 기존 raw 가 이미 안다(0행 파일) — 한도 절약. 기존 raw 가 없는 날은 받아 본다.
      const o = oldRaw('KOSPI', ymd(d))
      if (existsSync(o) && readFileSync(o, 'utf8') === '[]') continue
      for (const svc of ETF_MODE ? ['ETF'] : ['KOSPI', 'KOSDAQ']) if (need(rawFile(svc, ymd(d)), iso)) jobs.push([svc, ymd(d)])
      continue
    }
    for (const svc of STOCK_SVCS) if (need(rawFile(svc, ymd(d)), iso)) jobs.push([svc, ymd(d)])
  }
  // KRX 인증키 한도 10,000회/일(약관 §8④) — 하루 몫을 넘기지 않게 이번 실행의 상한을 둔다(남은 건 다음 실행이 캐시를 건너뛰고 잇는다)
  const total = jobs.length
  if (max > 0 && jobs.length > max) jobs.length = max
  log(`백필 대상 ${jobs.length}건 (${ETF_MODE ? 'ETF · ' : ''}${isoOf(from)}~${isoOf(to)} · 캐시 제외${max > 0 ? ` · 상한 ${max}` : ''} · 호출 상한 ${callCap} · 전체 ${total})`)
  const L0 = readLedger().calls // 장부 날짜는 실제 시계(KST) — now 는 최근 거래일 판정 전용
  if (L0 === null) {
    log('호출 장부 판독 실패 — 오늘 몫을 알 수 없어 받지 않는다(daily-cap)')
    return { ok: 0, failed: 0, calls: 0, stopped: 'daily-cap', remaining: total }
  }
  let calls = 0
  let capped = false
  let stop = null // EK-1 — 'max-calls'·'rejected'·'consecutive-fail'(정지 사유 · 작업자 전부가 다음 일감을 집지 않는다)
  let streak = 0
  /** 호출 1건 — 호출 전에 상한을 본다. 상한 판정 = 시작 장부 + 이번 실행 계수(메모리) — 장부 쓰기가 실패해도 상한이 풀리지 않게
   *  (재수집 중 다른 장부 작성자는 없다 — 슬롯·COLLECTING 배제). 장부 +1 은 `fetchOne` 이 한다. 자정을 넘기면 과대 집계 쪽(보수). */
  const call = async (svc, day, opts) => {
    if (L0 + calls >= cap) {
      capped = true
      return null
    }
    if (calls >= callCap) {
      stop ??= 'max-calls'
      return null
    }
    calls++
    return fetchOne(svc, day, key, opts)
  }
  let done = 0
  let failed = 0
  let attempted = 0
  const fails = {}
  const CONC = ETF_MODE ? 1 : Math.max(1, Math.min(4, Number(conc) || 2)) // EK-1 — ETF 백필은 순차(사용자 지시 · 수천 건이 한 키의 한도를 나눠 쓴다)
  let i = 0
  await Promise.all(
    Array.from({ length: CONC }, async () => {
      while (i < jobs.length && !capped && !stop) {
        const [svc, day] = jobs[i++]
        const opts = { refuseEmpty: recent.has(isoOf(day)) }
        let r = await call(svc, day, opts)
        if (r === null) break // 상한 정지 — 이 일감은 시도하지 않았다(remaining = 전체 − 시도)
        attempted++
        // 1회 재시도(미게시는 재시도해도 같다 — 장후 수집기와 같은 규칙) · 키 거부·한도 초과는 재시도도 보내지 않는다
        if (!r.ok && r.why !== '0행(미공개)' && !r.rejected) r = (await call(svc, day, opts)) ?? r
        if (r.ok) {
          done++
          streak = 0
        } else {
          failed++
          fails[r.why] = (fails[r.why] ?? 0) + 1
          if (r.rejected) stop ??= 'rejected'
          // 미게시(최근 창의 0행)는 장애가 아니다 — 연속 실패에 세지 않는다
          else if (r.why !== '0행(미공개)' && ++streak >= STOP_AFTER_FAILS) stop ??= 'consecutive-fail'
        }
        // 진행 로그 — 날짜·누적 호출 수까지(⛔ URL·키)
        if ((done + failed) % 100 === 0) log(`  ${done + failed}/${jobs.length} · ${isoOf(day)} · 호출 ${calls} · 실패 ${failed}`)
      }
    }),
  )
  log(`백필 끝 — 성공 ${done} · 실패 ${failed} · 호출 ${calls}${stop ? ` · 정지 ${stop}` : ''} ${JSON.stringify(fails)}`)
  const remaining = total - attempted
  return { ok: done, failed, calls, stopped: capped ? 'daily-cap' : stop ?? (remaining > 0 ? 'max' : null), remaining }
}

// ── CLI ─────────────────────────────────────────────────────────────────
const args = process.argv.slice(2)
const flag = (n, def) => {
  const i = args.indexOf(`--${n}`)
  return i >= 0 && args[i + 1] ? args[i + 1] : def
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (!isMain) {
  // import 전용(장후 수집기가 fetchOne 만 쓴다) — CLI 없음
} else if (args.includes('--fetch')) {
  const key = process.env.KRX_API_KEY
  if (!key) {
    log('KRX_API_KEY 없음 — .env 확인')
    process.exit(1)
  }
  if (EXT && ETF_MODE) {
    log('--ext 와 --etf 는 함께 못 쓴다(폴더·서비스가 다르다)')
    process.exit(1)
  }
  const r = await backfill(flag('from', '20231101'), flag('to', ymd(new Date())), key, { max: Number(flag('max', '0')), conc: flag('conc', '2'), ledgerCap: Number(flag('ledger-cap', String(DAILY_CALL_CAP))), maxCalls: Number(flag('max-calls', String(MAX_CALLS_DEFAULT))) })
  log(`FETCH_DONE ${JSON.stringify(r)}`) // DU R5-5 — stdout 마지막 줄(GUI 가 판독)
} else if (args.includes('--run')) {
  const { run } = await import('./l-backtest-run.mjs')
  await run({ rawDir: RAW_DIR, outDir: OUT_DIR, from: flag('from', null), to: flag('to', null), loadFrom: flag('load-from', null), H: Number(flag('h', '5')), tag: flag('tag', '') })
} else {
  log('사용: --fetch [--ext|--etf] --from YYYYMMDD --to YYYYMMDD [--max-calls N] | --run [--from YYYYMMDD] [--h N]')
}

