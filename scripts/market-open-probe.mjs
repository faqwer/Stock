/**
 * 달력 휴장 평일의 개장 확인 CLI (후보 `AW-1` · 스펙 §4 R2).
 *
 * 대표 종목 1건을 `VOLUME_CHANGE_INTERVAL_MS` 간격으로 두 번 조회해 누적거래량 변화로
 * OPEN/CLOSED/UNKNOWN 을 판정하고 `state/market-open-probe-<날짜>.json` 에 남긴다.
 * GUI(`gui/main/marketOpenProbe.ts`)가 spawn 하고 마지막 줄 마커를 읽는다.
 *
 * ⛔ 텔레그램을 보내지 않는다(알림 소유자는 GUI) · ⛔ 재시도 없음(실패 = 그날 UNKNOWN · 사용자 판정)
 * ⛔ 달력으로 자기 실행을 거부하지 않는다 — 시계만 본다(거래일에도 실물 검증이 가능해야 한다).
 * ⛔ 인자를 받지 않는다(`--date`·`--ticker`·`--interval` 금지).
 */

import { kstParts, sessionPhaseByClock } from '../engine/calendar.mjs'
import { runningDaemonPid } from '../engine/daemonPid.mjs'
import { getPrice } from '../engine/kis/quote.mjs'
import { VOLUME_CHANGE_INTERVAL_MS, volumeVerdict } from '../engine/sessionWatch.mjs'
import { statePath, writeJSON } from '../engine/state.mjs'

/** 대표 종목. ⛔ 후보 목록에서 고르지 마라 — 정규장이면 초 단위로 체결되는 종목 하나로 고정. */
const PROBE_TICKER = '005930'

const MARKER = 'MARKET_OPEN_PROBE'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function emit(obj) {
  console.log(`${MARKER} ${JSON.stringify(obj)}`)
}

async function main() {
  const today = kstParts().isoDate
  const base = { date: today, ticker: PROBE_TICKER, volume1: null, volume2: null, intervalMs: VOLUME_CHANGE_INTERVAL_MS }

  // 동시호가·장외 시세는 체결이 없어 변화가 개장의 증거가 못 된다 — KIS 를 부르지 않는다.
  if (sessionPhaseByClock(new Date()) !== 'REGULAR') {
    emit({ ...base, verdict: 'NOT_IN_SESSION', recorded: false, checkedAt: new Date().toISOString() })
    return
  }
  // 데몬과 KIS rate limiter 를 공유할 수 없다(프로세스 단위) — 떠 있으면 비켜선다.
  // ⚠️ 데몬이 떠 있다고 거래일로 도는 것은 아니다 — 달력 휴장 평일에 수동 START 한 데몬은 HOLIDAY 로
  //    대기한다. 그날 실제로 장이 열려도 여기서는 알리지 않는다(수동 START 금지 규약 밖 · 스펙 §12-5 수용).
  if (runningDaemonPid()) {
    emit({ ...base, verdict: 'SKIPPED_DAEMON', recorded: false, checkedAt: new Date().toISOString() })
    return
  }

  let verdict
  let error = null
  let volume1 = null
  let volume2 = null
  try {
    const q1 = await getPrice(PROBE_TICKER)
    volume1 = q1?.volume ?? null
    await sleep(VOLUME_CHANGE_INTERVAL_MS)
    try {
      const q2 = await getPrice(PROBE_TICKER)
      volume2 = q2?.volume ?? null
      verdict = volumeVerdict(volume1, volume2)
    } catch (e) {
      verdict = 'UNKNOWN'
      error = String(e?.message ?? e).slice(0, 200)
    }
  } catch (e) {
    // 첫 조회 실패 → 두 번째 조회 없음(호출 1건에서 멈춘다 · 비용 승인 범위).
    verdict = 'UNKNOWN'
    error = String(e?.message ?? e).slice(0, 200)
  }

  const checkedAt = new Date().toISOString()
  let recorded = true
  try {
    writeJSON(statePath(`market-open-probe-${today}.json`), {
      date: today, checkedAt, ticker: PROBE_TICKER, verdict, volume1, volume2,
      intervalMs: VOLUME_CHANGE_INTERVAL_MS, error,
    })
  } catch (e) {
    // 판정은 바꾸지 않는다 — 기록 실패는 GUI 가 경보문에 싣는다(재시작 시 오버라이드 소실).
    recorded = false
    console.error(`[market-open-probe] 판정 기록 저장 실패: ${e?.message ?? e}`)
  }
  emit({ verdict, date: today, ticker: PROBE_TICKER, volume1, volume2, intervalMs: VOLUME_CHANGE_INTERVAL_MS, recorded, checkedAt })
}

main().catch((e) => {
  console.error(`[market-open-probe] 예상하지 못한 오류: ${e?.stack ?? e}`)
  process.exit(1)
})
