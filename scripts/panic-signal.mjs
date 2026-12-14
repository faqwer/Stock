#!/usr/bin/env node
/**
 * 후보 FT-E — 하락장 투매일 반등 신호 파일 (스펙 docs/WORK-2026-12-14-ft-downtrend-panic-rebound-spec.md §12.1·§12.3).
 *
 *     node --env-file=.env scripts/panic-signal.mjs        # 인자 없음 · 드라이런 축 없음(신호는 시장 사실)
 *
 * `premarket.mjs::runStage2` 가 2단계 머리(09:03 · EI 신호 뒤 · `build-plan` 앞)에서 하락장 ∧ 투매 활성인 날만 부른다.
 * 판정 시각이 장후가 아닌 이유는 EI 와 같다 — KRX 일별매매는 익일 아침 게시(⛔ 장후 F−1 판정으로 옮기지 마라 · 미검증 변형).
 *
 * **KIS 0건** — KRX 캐시(`cache/krx-daily/`)와 J 하루치가 없을 때만 KRX 2호출(EI 가 먼저 받았으면 0).
 * 결과 줄은 stdout `PANIC_SIGNAL_LINE <본문>` 1줄 — 2단계 완료 알림이 1줄로 싣는다(발송 +0).
 * exit: 0 = 처리 끝(입력 0 포함) · 1 = 예외(파일 쓰기 실패 등).
 *
 * 불변식: 부분 원천 판정 금지(창 20일 중 하루라도 없으면 신호 파일 미작성 = 그날 입력 0 · 재시도·폴백 없음) ·
 * 투매가 아닌 날도 파일을 쓴다(D6 — 그날 B 가 관측 대장의 원천 · 대조는 "triggered:false 파일에 후보가 있으면 위반") ·
 * ⛔ KRX 키·URL·응답 본문을 로그·예외·파일에 싣지 않는다(`krxGet` 소유) · 원천·신호 파일은 `cache/`(커밋·미러 금지 — KRX 약관).
 * 면책: 정보 제공 목적이며 투자 자문이 아니다. 모의 결과는 실거래를 보장하지 않는다.
 */

import { pathToFileURL } from 'node:url'

import { kstParts, previousTradingDay } from '../engine/calendar.mjs'
import { KRX_KEY_ENV } from '../engine/krx.mjs'
import { judgePanic, SIGNAL_RULE, SIGNAL_VERSION, WINDOW_DAYS } from '../engine/panicRebound.mjs'
import { cachePath } from '../engine/paths.mjs'
import { REASON_KO } from './ei-signal.mjs'
import { fetchSnapshotDay, readSnapshotWindow, writeJudgment } from './leader-l1.mjs'

export const PANIC_LINE_MARKER = 'PANIC_SIGNAL_LINE '
export const panicSignalPath = (effectiveIso) => cachePath('panic-signal', `signal-${effectiveIso}.json`)

/**
 * 한 실행 — J 수집 → 창 판독 → 판정 → 신호 파일. 반환 `line` 은 마커 없는 본문. 의존성 주입은 게이트용이다.
 * @returns {Promise<{ line: string, wrote: boolean, doc: object|null }>}
 */
export async function runPanicSignal({ now = new Date(), fetchImpl = fetch, key = process.env[KRX_KEY_ENV] } = {}) {
  const E = kstParts(now).isoDate
  const Jiso = kstParts(previousTradingDay(now)).isoDate
  const J = Jiso.replaceAll('-', '')
  const md = Jiso.slice(5)
  const zero = (why, icon = '⚠️') => ({ line: `${icon} 투매 판정 — 기준 ${md} · ${why} · 오늘 입력 0`, wrote: false, doc: null })
  const got = await fetchSnapshotDay({ key, fetchImpl, ymd: J })
  if (!got.ok) return zero(REASON_KO[got.reason] ?? got.reason, got.reason === 'EMPTY' ? '⚪' : '⚠️')
  const days = readSnapshotWindow(J, WINDOW_DAYS)
  if (!days) return zero(`KRX 원천 ${WINDOW_DAYS}일 미완`)
  if (days.at(-1).date !== J) return zero(`원천 마지막 날 ${days.at(-1).date} ≠ 기준일`)
  const r = judgePanic({ days })
  if (!r.ok) return zero(`판정 불가(${r.reason})`)
  const doc = {
    version: SIGNAL_VERSION,
    rule: SIGNAL_RULE,
    signalDate: Jiso,
    effectiveDate: E,
    universeSize: r.universeSize,
    computable: r.computable,
    below: r.below,
    ratio: r.ratio,
    triggered: r.triggered,
    picks: r.picks,
    generatedAt: new Date().toISOString(),
  }
  const wrote = writeJudgment(panicSignalPath(E), doc)
  const pct = `${Math.round(r.ratio * 100)}%`
  if (!r.triggered) return { line: `⚪ 투매 아님 — 기준 ${md} · 하단 이탈 ${pct}`, wrote, doc }
  const names = r.picks.map((x) => x.name).join('·')
  return { line: `🟣 투매일 — 기준 ${md} · 하단 이탈 ${pct} · 후보 ${r.picks.length}건${names ? `: ${names}` : ''}`, wrote, doc }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const extra = process.argv.slice(2)
  if (extra.length) {
    process.stderr.write(`알 수 없는 인자: ${extra.join(' ')} — 인자 없이 실행한다\n`)
    process.exit(1)
  }
  try {
    const { line } = await runPanicSignal()
    process.stdout.write(`${PANIC_LINE_MARKER}${line}\n`)
  } catch (e) {
    process.stderr.write(`[panic-signal] 실패 — ${e.message}\n`)
    process.exitCode = 1
  }
}
