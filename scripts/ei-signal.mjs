#!/usr/bin/env node
/**
 * 후보 EI — 하락장 신고가 뒤 재눌림 신호 파일 (스펙 docs/WORK-2026-11-18-ei-downtrend-second-pullback-paper-spec.md §12.1·§12.3).
 *
 *     node --env-file=.env scripts/ei-signal.mjs        # 인자 없음 · 드라이런 축 없음(신호는 시장 사실)
 *
 * `premarket.mjs::runStage2` 가 2단계 머리(09:03 · `build-plan` 앞)에서 하락장 ∧ EI 활성인 날만 부른다.
 * 판정 시각이 장후가 아닌 이유: KRX 일별매매는 익일 아침 게시라 장후에는 J(직전 거래일) 자료가 없다 — 하루 당기면
 * 백테스트가 검증하지 않은 다른 전략이 된다(P4 · ⛔ 장후 F−1 판정으로 옮기지 마라).
 *
 * **KIS 0건** — KRX 캐시(`cache/krx-daily/` · 장후 `leader-l1` 이 매일 채운다)와 J 하루치가 없을 때만 KRX 2호출.
 * 그날 장후 `leader-l1` 은 J 를 캐시에서 읽어 다시 받지 않는다(평시 KRX 순증 0).
 * 결과 줄은 stdout `EI_SIGNAL_LINE <본문>` 1줄 — 2단계 완료 알림이 1줄로 싣는다(발송 +0).
 * exit: 0 = 처리 끝(입력 0 포함 · 줄이 사유를 말한다) · 1 = 예외(파일 쓰기 실패 등).
 *
 * 불변식: 부분 원천 판정 금지(창 90일 중 하루라도 없으면 신호 파일 미작성 = 그날 EI 입력 0 · 재시도·폴백 없음) ·
 * ⛔ KRX 키·URL·응답 본문을 로그·예외·파일에 싣지 않는다(`krxGet` 소유) · 원천·신호 파일은 `cache/`(커밋·미러 금지 — KRX 약관).
 * 면책: 정보 제공 목적이며 투자 자문이 아니다. 모의 결과는 실거래를 보장하지 않는다.
 */

import { pathToFileURL } from 'node:url'

import { kstParts, previousTradingDay } from '../engine/calendar.mjs'
import { KRX_KEY_ENV } from '../engine/krx.mjs'
import { cachePath } from '../engine/paths.mjs'
import { judgeEi, SIGNAL_RULE, SIGNAL_VERSION, WINDOW_DAYS } from '../engine/secondPullback.mjs'
import { fetchSnapshotDay, readSnapshotWindow, writeJudgment } from './leader-l1.mjs'

export const EI_LINE_MARKER = 'EI_SIGNAL_LINE '
export const eiSignalPath = (effectiveIso) => cachePath('ei-signal', `signal-${effectiveIso}.json`)

/** KRX 수집 사유 문구 — `panic-signal.mjs` 가 import 한다(⛔ 사본 금지). */
export const REASON_KO = {
  EMPTY: 'KRX 미게시',
  KEY_MISSING: 'KRX_API_KEY 미설정',
  KEY_REJECTED: 'KRX 키 거부',
  FETCH_FAILED: 'KRX 조회 실패',
  PARTIAL: 'KRX 부분 응답',
  BAD_RESPONSE: 'KRX 응답 이상',
}

/**
 * 한 실행 — J 수집 → 창 판독 → 판정 → 신호 파일. 반환 `line` 은 마커 없는 본문. 의존성 주입은 게이트용이다.
 * @returns {Promise<{ line: string, wrote: boolean, doc: object|null }>}
 */
export async function runEiSignal({ now = new Date(), fetchImpl = fetch, key = process.env[KRX_KEY_ENV] } = {}) {
  const E = kstParts(now).isoDate
  const Jiso = kstParts(previousTradingDay(now)).isoDate
  const J = Jiso.replaceAll('-', '')
  const head = `신고가 뒤 재눌림 — 기준 ${Jiso.slice(5)}`
  const zero = (why, icon = '⚠️') => ({ line: `${icon} ${head} · ${why} · 오늘 입력 0`, wrote: false, doc: null })
  const got = await fetchSnapshotDay({ key, fetchImpl, ymd: J })
  if (!got.ok) return zero(REASON_KO[got.reason] ?? got.reason, got.reason === 'EMPTY' ? '⚪' : '⚠️')
  const days = readSnapshotWindow(J, WINDOW_DAYS)
  if (!days) return zero(`KRX 원천 ${WINDOW_DAYS}일 미완`)
  if (days.at(-1).date !== J) return zero(`원천 마지막 날 ${days.at(-1).date} ≠ 기준일`)
  const r = judgeEi({ days })
  if (!r.ok) return zero(`판정 불가(${r.reason})`)
  const doc = {
    version: SIGNAL_VERSION,
    rule: SIGNAL_RULE,
    signalDate: Jiso,
    effectiveDate: E,
    picks: r.picks,
    universeSize: r.universeSize,
    generatedAt: new Date().toISOString(),
  }
  const wrote = writeJudgment(eiSignalPath(E), doc)
  const names = r.picks.map((x) => x.name).join('·')
  return { line: `🔵 ${head} · 신호 ${r.picks.length}건${names ? `: ${names}` : ''}`, wrote, doc }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const extra = process.argv.slice(2)
  if (extra.length) {
    process.stderr.write(`알 수 없는 인자: ${extra.join(' ')} — 인자 없이 실행한다\n`)
    process.exit(1)
  }
  try {
    const { line } = await runEiSignal()
    process.stdout.write(`${EI_LINE_MARKER}${line}\n`)
  } catch (e) {
    process.stderr.write(`[ei-signal] 실패 — ${e.message}\n`)
    process.exitCode = 1
  }
}
