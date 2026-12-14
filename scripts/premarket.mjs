#!/usr/bin/env node
/**
 * 장전 브리핑 오케스트레이터
 *   (docs/WORK-2026-08-06-rule-based-premarket.md §1·§3·§4
 *    docs/WORK-2026-08-12-premarket-two-stage-trigger.md §2.1~§2.3 — 2단계 분리 T1)
 *
 * 워크플로우 A를 순차 실행한다. **두 스테이지로 나뉜다:**
 *   1단계(08:00)  [sync-state --sync] → market-indicators → decide-regime → screen-candidates(+재무 캐시 워밍)
 *                 → state/regime.json · state/premarket-stage1-<날짜>.json · 알림 1건
 *   2단계(09:03)  build-plan → apply-plan → state/plan-<날짜>.json · 알림 1건
 *
 * **왜 나누나:** 가격이 돈이 되는 지점은 `build-plan`의 `ref` 한 곳이다(§0.1). 그 앞 세 단계는
 * 가격선을 만들지 않으므로, 뒤 두 단계만 개장 뒤로 미루면 "어제 종가로 오늘 손절선이 잡히는"
 * 경로가 구조적으로 닫힌다. 새 경계를 발명하지 않는다 — 코드가 이미 그어 둔 경계다.
 *
 * **GUI가 spawn하는 프로세스는 이것 하나다**(§1 A-5′). 단계 분기를 GUI가 판단하면 "DOWNTREND면
 * 건너뛴다" 같은 규칙이 TypeScript와 Node 양쪽에 생겨 조용히 갈라진다.
 *
 * **주문 API를 부르지 않는다**(§3.1 `order:`). 이 파이프라인은 시세·잔고 조회 전용이고,
 * 주문을 낼 수 있는 프로세스(데몬)는 사용자가 버튼을 눌러야만 뜬다 — 그 경계가 인간 관문이다.
 *
 * 실패는 전부 "그날 신규 진입 0"으로 수렴한다(§4). 어느 단계든 exit≠0이면 그 자리에서 멈추고
 * 실패 단계를 텔레그램으로 알린 뒤 exit 1. **재시도는 한 경우뿐이다(`BH`)** — 1단계(`--stage 1`)가
 * KIS 일시 장애(자식 exit 75)로 끝났고 GUI 가 마감(`PREMARKET_STAGE1_RETRY_UNTIL_MS`)을 넘겨 준
 * 자동 1단계 실행일 때, 61초 간격으로 마감까지 1단계만 다시 돈다(`retryStage1`). 마감은 GUI 가
 * `STAGE_TIMES` 에서 파생하므로 계획이 예측 불가능한 시각에 생기지 않는다(§3.2 의 우려). 그 밖
 * (영구 오류·2단계·수동 전체 실행·CLI)은 재시도 0 — 사용자가 버튼으로 다시 돌린다.
 *
 * 사용: node --env-file=.env scripts/premarket.mjs [--stage 1|2]
 */

import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, parse } from 'node:path'
import { pathToFileURL } from 'node:url'
import { runningDaemonPid } from '../engine/daemonPid.mjs'
import { kstParts } from '../engine/calendar.mjs'
import { CALL_GAP_MS, LIMITER_ROLE_ENV } from '../engine/kis/limiter.mjs'
// 종료 코드 규약 상수만 받는다 — premarket 은 KIS API 를 부르지 않는다(G-AG7 이 이 한 줄만 허용한다).
import { EXIT_TRANSIENT } from '../engine/kis/auth.mjs'
import { sendText } from '../engine/notify/telegram.mjs'
import { lineFromStdout } from './dart-disclosures.mjs'
import { REGIME_KO } from '../engine/notify/templates.mjs'
import { DATA_ROOT, REPO_ROOT } from '../engine/paths.mjs'
import { DOWNTREND_MAX_POSITIONS, DOWNTREND_PANIC_REBOUND_KEY, DOWNTREND_SECOND_PULLBACK_KEY, loadSettings, loadStrategies, readJSON, resolveActiveStrategies, statePath, writeJSON } from '../engine/state.mjs'
import { httpTimeoutMs } from '../engine/httpTimeout.mjs'
import { EI_LINE_MARKER } from './ei-signal.mjs'
import { PANIC_LINE_MARKER } from './panic-signal.mjs'
import { SYNC_PARENT_TIMEOUT_MS } from '../engine/sync/base.mjs'

/** GUI(`gui/main/premarket.ts`)가 stdout에서 이 접두어가 붙은 **마지막** 줄을 결과로 읽는다. */
const RESULT_MARKER = 'PREMARKET_RESULT'

/** 1단계 산출물 = `screen-candidates`의 stdout 그대로(§2.2). 새 스키마를 만들지 않는다. */
const stage1Path = (date) => statePath(`premarket-stage1-${date}.json`)
/** 오늘 계획 파일 — 데몬 가드 2곳(BG-2 규칙 27)과 2단계 판독이 함께 쓴다. ⛔ 경로 식 사본을 새로 만들지 마라. */
const todayPlanFile = (date) => statePath(`plan-${date}.json`)

/**
 * 단계 사이 간격. rate limiter(`engine/kis/limiter.mjs`)는 **프로세스 스코프**라 프로세스
 * 경계에는 간격이 없다 — 앞 단계의 마지막 호출과 다음 단계의 첫 호출이 같은 1초에 겹치면
 * EGW00201(초당 거래건수 초과)이 나고, 그 종목 하나가 계획에서 통째로 빠진다.
 *
 * **limiter의 실효 간격에서 파생한다.** 1500을 그대로 박아 두면 `KIS_RATE_LIMIT_PER_SEC`를
 * 0.66 아래로 내렸을 때 필요 간격이 이 값을 넘어서고, 경계에서 조용히 EGW00201이 난다.
 * 1500ms는 **하한**으로 남긴다 — 한도를 올려도 단계 경계를 좁힐 이유가 없다(자식 프로세스
 * 종료·기동 지터가 얹힌다).
 */
const STAGE_GAP_MS = Math.max(1500, Math.ceil(CALL_GAP_MS * 1.2))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * `--stage` 파싱. **1·2 외에는 예외다 — 기본값을 추정하지 않는다**(§2.1-3).
 *
 * 미지정(`null`)은 "두 스테이지 연속 실행"이라는 **명시적 계약**이고 오타(`--stage 3`)와는
 * 다른 축이다. 둘을 같게 접으면 오타 하나가 조용히 전체 실행이 되어, 09:03 슬롯이 08:30
 * 파이프라인을 다시 돌린다 — 그러면 **동시호가 시세로 손절선이 잡힌다**(§0.1).
 *
 * ★ **그래서 토큰을 훑는다.** 옛 `indexOf('--stage')` 는 `--stage=1`·`--stag 1` 에서 −1 을
 *   돌려주고, −1 은 "미지정"과 구분되지 않아 **오타가 조용히 전체 실행**이 됐다. `=` 형식은
 *   같은 검증에 넣고, **인식하지 못한 인자는 전부 거부**한다(fail-closed 방향).
 */
export function parseStageArg(argv) {
  let stage = null
  for (let i = 0; i < argv.length; i += 1) {
    const m = /^--stage(?:=(.*))?$/.exec(argv[i])
    if (!m) throw new Error(`알 수 없는 인자입니다: ${argv[i]} (쓸 수 있는 인자는 --stage 1|2 뿐)`)
    if (stage !== null) throw new Error('--stage 를 두 번 주었습니다 — 어느 쪽인지 추측하지 않습니다')
    // `--stage=1` 이면 캡처값, `--stage 1` 이면 다음 토큰(소비한다).
    const v = m[1] !== undefined ? m[1] : argv[(i += 1)]
    if (v !== '1' && v !== '2') throw new Error(`--stage 값은 1 또는 2 여야 합니다 (받은 값: ${v ?? '없음'})`)
    stage = Number(v)
  }
  return stage
}

/**
 * 텔레그램 `사유:` 줄에서 지울 경로 루트 (AV R6). **값은 원천에서 받는다** — 루트를 여기서 다시
 * 계산하면 데이터 루트 계산이 두 곳이 된다(소유자 `engine/paths.mjs`).
 * 임시 폴더·사용자 폴더는 Windows 사용자명을 품는다.
 */
export const PATH_ROOTS = Object.freeze([
  [DATA_ROOT, '<데이터 폴더>'],
  [REPO_ROOT, '<앱 폴더>'],
  [tmpdir(), '<임시 폴더>'],
  [homedir(), '<사용자 폴더>'],
])

/**
 * 알려진 루트 값을 라벨로 치환한다 (AV R6) — 경로 꼬리(`state/x.json`)는 진단이라 남긴다.
 *
 * ⛔ 정규식으로 경로를 **탐지**하지 마라 — 임의 문구에서 경계를 추측하게 된다(공백 든 경로 ·
 *    `'a' -> 'b'`). 알려진 값의 split/join 이 리포의 기존 마스킹 패턴이다.
 * - 파일시스템 루트 자체(드라이브 루트·`/`)는 건너뛴다 — 치환하면 본문의 모든 `/` 가 라벨로 뭉개진다.
 * - **긴 값부터** 치환한다 — 데이터·임시 폴더는 대개 사용자 폴더 아래라, 짧은 쪽이 먼저 돌면
 *   `<사용자 폴더>` 뒤에 나머지가 붙어 어느 폴더인지가 사라진다.
 * - 자르지 않는다(4096자 처리는 `sendText` 소유 · AK).
 */
export function redactPaths(text, roots) {
  let out = String(text ?? '')
  const pairs = (Array.isArray(roots) ? roots : [])
    .filter((p) => Array.isArray(p) && typeof p[0] === 'string' && p[0] !== '' && parse(p[0]).root !== p[0])
    .sort((a, b) => b[0].length - a[0].length)
  for (const [value, label] of pairs) out = out.split(value).join(label)
  return out
}

/**
 * 2단계 "후보 전부 제외" 실패 문구 (AV R4) — 거부한 게이트별 건수를 **0이 아닌 것 전부** 싣는다.
 * 상위 N개로 자르면 "시가 미형성 1건" 이 기타에 묻혀 "시간을 잘못 골랐다" 가 "살 게 없다" 로 읽힌다.
 * 집계가 손상·부재면 수치만 싣는다(던지지 않는다 — 진단 필드 하나로 알림을 잃지 않는다).
 * 티커·경로를 싣지 않는다(상수 라벨과 건수뿐).
 */
export function formatScreeningFailure(screening) {
  const head = `후보 ${screening?.inputs}종목이 전부 제외됐다`
  const rs = screening?.reasons
  const valid =
    Array.isArray(rs) &&
    rs.length > 0 && // 빈 목록은 "제외 0건: " 로 끝나는 문구가 된다 — 폴백으로 보낸다
    rs.every(
      (r) =>
        typeof r?.code === 'string' &&
        r.code !== '' &&
        typeof r.label === 'string' &&
        r.label !== '' &&
        Number.isInteger(r.count) &&
        r.count > 0,
    ) &&
    rs.reduce((sum, r) => sum + r.count, 0) === screening.skipped
  if (!valid) return `${head} (제외 ${screening?.skipped}건 · 사유 집계를 읽지 못했다)`
  return `${head} — 제외 ${screening.skipped}건: ${rs.map((r) => `${r.label} ${r.count}`).join(' · ')}`
}

/**
 * 계획의 `severity: 'block'` 경고 (Y-7 §3.1·§3.2 규칙 4). **code 가 아니라 severity 로 고른다** —
 * LLM 경로·미래 code 가 자동으로 포함된다. 사본은 `gui/main/premarket.ts::readTodayPlanBlocks`
 * 하나뿐이고(계층 경계) `G-Y7g` 가 두 술어의 리터럴 일치를 잰다.
 *
 * **던지지 않는다.** 호출 위치가 계획 저장 뒤 · `emitResult` 앞이라, 여기서 던지면 `main` catch 가
 * "2단계 실패" 로 접어 **계획이 이미 저장된 날 실패 알림**이 나간다(규칙 10). 그래서 비배열은 `[]`,
 * 문자열이 아닌 code·message 는 건너뛴다(⛔ 기본 문구로 메우지 마라). 순서 유지 · 중복 제거 없음.
 */
export function planBlockWarnings(plan) {
  const ws = plan !== null && typeof plan === 'object' ? plan.warnings : undefined
  if (!Array.isArray(ws)) return []
  return ws
    .filter((w) => w !== null && typeof w === 'object' && w.severity === 'block')
    .filter((w) => typeof w.code === 'string' && typeof w.message === 'string')
    .map((w) => ({ code: w.code, message: w.message }))
}

/**
 * 2단계 `계획 검증` 거부 문구 (CS-2 R4) — `apply-plan` 의 `APPLY_PLAN_REJECT` 마커(코드·라벨·건수)로 만든다.
 * 마커 부재·손상·`Σ` 불일치면 원래 문구 + 안내(던지지 않는다 — AV R4 와 같은 결). 티커·금액은 마커에 없다.
 */
export function formatApplyRejection(stdout, fallback) {
  const line = String(stdout ?? '').split('\n').find((l) => l.startsWith('APPLY_PLAN_REJECT '))
  let j = null
  try {
    j = line ? JSON.parse(line.slice('APPLY_PLAN_REJECT '.length)) : null
  } catch {
    j = null
  }
  const rs = j?.reasons
  const valid =
    Number.isInteger(j?.total) &&
    j.total > 0 &&
    Array.isArray(rs) &&
    rs.length > 0 &&
    rs.every((r) => typeof r?.label === 'string' && r.label !== '' && Number.isInteger(r.count) && r.count > 0) &&
    rs.reduce((sum, r) => sum + r.count, 0) === j.total
  if (!valid) return `${fallback} (거부 사유 집계를 읽지 못했다)`
  return `계획 검증이 계획 전체를 거부했다 — 위반 ${j.total}건: ${rs.map((r) => `${r.label} ${r.count}`).join(' · ')}`
}

const DISCLAIMER = `※ 정보 제공 목적이며 투자 자문이 아닙니다.`

/**
 * 2단계 완료 알림 줄 (Y-7 §3.2 규칙 5·6·9) — 순수 함수(데몬 판독·파일·시각은 인자로 받는다).
 *
 * `blocks` 가 비면 **옛 인라인 배열과 바이트 동일**이다(`G-Y7b` ⓐ). 있으면 같은 1건의 등급만 `⚠️` 로
 * 바꾸고 경고 본문을 싣는다 — ⛔ 경고용 발송을 따로 만들지 마라(손절 경보와 같은 채널 · 중복 축이
 * 생긴다 · `G-Y7c`). ⛔ 여기서 자르거나 줄 수를 제한하지 마라 — 4096자는 `sendText` 소유(AK).
 * 내부 code 는 꼬리 줄에만(BK Q4). message 는 경로를 지운다(`G-Y7d`).
 */
export function stage2DoneLines({ regimeLabel, candidateCount, allowNewEntry, totalBudgetKRW, skipped, daemonUp, today, blocks, shadow = null, downtrendNames = null, disclosure = null, ei = null, panic = null }) {
  // 옛 `runStage2` 인라인 문구 그대로 — 수치·데몬 분기 의미는 그쪽 주석(규칙 33)이 소유한다.
  const money = `총 예산 ${totalBudgetKRW.toLocaleString('ko-KR')}원${skipped ? ` · 제외 ${skipped}건` : ''}`
  // CN-4 — 하락장 매핑 예외가 켜진 날(`downtrendNames` 가 문자열)은 "신규 진입 금지" 가 거짓이다.
  //   판정은 호출부(1단계 선발 출력 `reason` 부재 · CN R13 과 같은 원천)가 한다 — 여기서 재판정하지 않는다.
  //   `null`(기본)이면 옛 문구 바이트 동일(G-Y7b ⓐ).
  const budget = allowNewEntry === true
    ? money
    : typeof downtrendNames === 'string'
      ? `하락장 — 하락장 매핑 전략${downtrendNames}만 합계 최대 ${DOWNTREND_MAX_POSITIONS}종목 · ${money}`
      : `신규 진입 금지 국면입니다 — 오늘 신규 진입 0.`
  const next = daemonUp
    ? `→ 계획을 확인하세요. 가동 중인 데몬이 다음 점검 때 계획을 싣습니다.`
    : `→ 계획을 확인하세요. 데몬 기동은 GUI 가 맡습니다 — 자동 기동 시각은 GUI 화면에 표시됩니다.`
  const bs = Array.isArray(blocks) ? blocks : []
  // 후보 M R7-S — 섀도 줄은 `next` 바로 뒤 1줄. `null` 이면 배열이 옛 출력과 바이트 동일(G-Y7b ⓐ).
  // 후보 K R5 — 공시 점검 줄은 섀도 줄 뒤 1줄. `null`(미설정·기본)이면 옛 출력과 바이트 동일.
  // 후보 EI §12.3 — 신호 줄은 공시 줄 뒤 1줄. `null`(하락장 ∧ EI 활성이 아닌 날·기본)이면 옛 출력과 바이트 동일.
  // 후보 FT-E §12.3 — 투매 신호 줄은 EI 줄 뒤 1줄(같은 규약 · `null` 이면 옛 출력과 바이트 동일).
  const sh = [shadow, disclosure, ei, panic].filter((v) => typeof v === 'string')
  if (bs.length === 0) {
    return [`📊 장전 2단계 완료 — ${regimeLabel} · 후보 ${candidateCount}종목`, budget, next, ...sh, ``, today.slice(5), DISCLAIMER]
  }
  return [
    `⚠️ 장전 2단계 경고 ${bs.length}건 — ${regimeLabel} · 후보 ${candidateCount}종목`,
    `계획의 일부 편성이 막혔습니다. 보유 종목 손절 감시는 영향받지 않습니다.`,
    budget,
    next,
    ...sh,
    ``,
    ...bs.map((b) => `· ${redactPaths(b.message, PATH_ROOTS)}`),
    ``,
    `${today.slice(5)} · 코드 ${[...new Set(bs.map((b) => b.code))].join(' · ')}`,
    DISCLAIMER,
  ]
}

/**
 * 후보 M R7-S — 그날 enrich 기록 판독. **리포에서 enrich 파일을 읽는 곳은 여기 1곳이다**(R5-S-2 · G-LX20).
 * 던지지 않는다: 파일 없음 → `absent` · 판독·JSON 실패·`asOfDate !== today`·객체 아님 → `bad` · 그 밖 → `ok`.
 * ⛔ 결과를 후보 배열·티커 집합으로 바꿔 계획 경로에 넘기지 마라 — M1-S 는 알림 1줄뿐이다(적용은 M1-A 커밋).
 */
export function readShadowEnrich(today) {
  try {
    const p = statePath(`premarket-enrich-${today}.json`)
    if (!existsSync(p)) return { kind: 'absent' }
    const data = JSON.parse(readFileSync(p, 'utf8'))
    if (data === null || typeof data !== 'object' || Array.isArray(data) || data.asOfDate !== today) return { kind: 'bad' }
    return { kind: 'ok', data }
  } catch {
    return { kind: 'bad' }
  }
}

/** R7-S 상태 한국어 — 표 1개 소유. (`NOT_RUN`·`STALE` 은 M1-A 전용 · `OK`·`BILLING_GUARD` 는 별도 문구.) */
const SHADOW_STATUS_KO = Object.freeze({
  CONFIG_INVALID: '설정 오류',
  CLI_NOT_FOUND: 'claude 실행 파일 없음',
  TIMEOUT: '시간 초과',
  FAILED: '호출 실패(로그인 만료·사용 한도 포함)',
  INVALID_RESPONSE: '응답 형식 오류',
  OUT_OF_SET: '후보 밖 종목 응답',
  SKIPPED_NO_TIME: '시간 부족',
})

/**
 * 사유 발췌 — 개행 → 공백 · 제어·제로폭·bidi 문자 제거(표시 순서를 뒤집어 사유·링크를 위장하지 못하게) · URL → `[링크]` 를 **자르기 전에**(잘린 URL 조각이 링크로 남지 않게) → 앞 100자.
 * URL 은 `https?` 뿐 아니라 모든 `scheme://` 를 지운다(주입된 피싱 링크가 텔레그램에서 링크가 되지 않게).
 * ponytail: scheme 없는 도메인(`evil.example/x`)은 텔레그램이 자동 링크할 수 있다 — 막으려면 도메인 패턴 치환을 더한다.
 */
const shadowExcerpt = (v) =>
  [...String(v).replace(/\r?\n/g, ' ').replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, '').replace(/[A-Za-z][A-Za-z0-9+.-]*:\/\/\S+/g, '[링크]')].slice(0, 100).join('')

/**
 * R7-S 섀도 알림 줄 — **순수 · 던지지 않는다 · `string | null`**. null 아닌 모든 줄은 `🔍 LLM 섀도(미반영)` 로
 * 시작한다 — "미반영" 이 맨 앞이어야 이 줄이 *"이 종목이 빠졌다"* 로 읽히지 않는다(섀도 기간 계획은 1단계 그대로).
 * ⛔ M1-A 문구를 쓰지 마라 · ⛔ 후보·티커 배열을 반환하지 마라(G-LX20 ⓓ).
 */
export function shadowLine(r) {
  const head = '🔍 LLM 섀도(미반영): '
  try {
    if (r?.kind === 'absent') return null
    const d = r?.kind === 'ok' ? r.data : null
    const bad = `${head}기록 판독 실패`
    if (d === null || typeof d !== 'object' || Array.isArray(d) || !Array.isArray(d.stage1Tickers)) return bad
    if (d.status === 'BILLING_GUARD') return `${head}차단 — 구독 확인 불가 (끄려면 PREMARKET_LLM_PROVIDER=off)`
    if (d.status !== 'OK') return Object.hasOwn(SHADOW_STATUS_KO, d.status ?? '') ? `${head}${SHADOW_STATUS_KO[d.status]}` : bad
    const ex = d.exclude
    const reason = d.reason
    if (!Array.isArray(ex) || !ex.every((t) => typeof t === 'string') || reason === null || typeof reason !== 'object') return bad
    const n = d.stage1Tickers.length
    // 검색 수 = stream 의 WebSearch 도구 호출(`DF`) — ⛔ `searchCount` 로 되돌리지 마라(서버 집계라 CLI 검색은 늘 0 · M C5)
    const tc = d.toolUseCounts
    const s = tc !== null && typeof tc === 'object' && Number.isInteger(tc.WebSearch) && tc.WebSearch >= 0 ? tc.WebSearch : '?'
    const t = Number.isInteger(d.durationMs) ? Math.round(d.durationMs / 1000) : '?'
    const tailStr = `검색 ${s}회 · ${t}초`
    if (ex.length === 0) return `${head}후보 ${n} · 제외 0 · ${tailStr}`
    const names = d.excludeNames !== null && typeof d.excludeNames === 'object' ? d.excludeNames : {}
    const items = ex.map((tk) => {
      const nm = typeof names[tk] === 'string' && names[tk].trim() !== '' ? `${shadowExcerpt(names[tk])} ${tk}` : tk
      return `${nm}(${shadowExcerpt(typeof reason[tk] === 'string' ? reason[tk] : '')})`
    })
    return `${head}후보 ${n} · 제외 ${ex.length} — ${items.join(' · ')} · ${tailStr}`
  } catch {
    return `${head}기록 판독 실패`
  }
}

/**
 * 후보 M R1 — 1단계 꼬리. `retryStage1` 이 **성공을 돌려준 뒤** 1회만 돈다(⛔ 시도 본문 안 금지 — 재시도마다
 * LLM 이 다시 불리고 1단계 알림이 늦는다). **던지지 않는다 · 결과와 무관하게 1단계는 성공이다** — ⛔ `runStage`·
 * `fail(` 로 부르지 마라. 텔레그램을 보내지 않는다(발송 +0 · 줄은 2단계 완료 알림이 싣는다).
 * 끝나는 시각: R1-4 판정과 spawn 상한이 **같은 상수**(`ENRICH_TAIL_MAX_MS`)라 `retryUntilMs`(자동 1단계만 ·
 * 2단계 시각 − 편성 상한 파생) 전에 반드시 끝난다 — 그래서 자동 START 를 지연시키지 않는다.
 * enrich 모듈은 **여기서 동적으로** 읽는다 — 그 모듈의 로드 실패가 1·2단계를 죽이지 않게(실패는 아래 catch 가 삼킨다).
 * ⛔ 시각 리터럴을 만들지 마라(원천은 GUI 의 `STAGE_TIMES`).
 * @returns {Promise<string>} 결말 한 단어(테스트·로그용)
 */
export async function enrichTail(today, candidates, retryUntilMs, { env = process.env, now = Date.now, spawnSyncImpl = spawnSync } = {}) {
  try {
    const M = await import('./enrich-candidates.mjs')
    const setting = M.providerSetting(env)
    if (setting.kind === 'off') return 'off' // R1-1 — spawn 0 · 파일 0 · 로그 0
    if (retryUntilMs === null) return 'manual' // R1-2 — 수동·CLI·장중 브리핑
    if (!Array.isArray(candidates) || candidates.length === 0) return 'empty' // R1-3
    const tickers = candidates.map((c) => c?.ticker)
    if (setting.kind === 'invalid') {
      // 설정 오류는 시간과 무관하게 그 사실을 남긴다(호출 0 · 그래야 알림이 "시간 부족" 으로 원인을 가리지 않는다).
      M.recordWithoutCall(today, tickers, 'CONFIG_INVALID', env, now)
      process.stdout.write('[enrich] status=CONFIG_INVALID durationMs=0 exclude=0\n')
      return 'invalid'
    }
    // R1-5 — 1일 1회. R1-4 보다 먼저 잰다 — 늦게 다시 돈 1단계가 그날의 OK 기록을 SKIPPED 로 덮지 않게.
    if (M.enrichDoneToday(readShadowEnrich(today), tickers)) return 'done'
    if (now() + M.ENRICH_TAIL_MAX_MS > retryUntilMs) {
      // R1-4 — 재시도로 늦게 끝난 날. 호출 없이 기록만(자동 START 보호).
      M.recordWithoutCall(today, tickers, 'SKIPPED_NO_TIME', env, now)
      process.stdout.write('[enrich] status=SKIPPED_NO_TIME durationMs=0 exclude=0\n')
      return 'skipped'
    }
    process.stderr.write('\n▶ LLM 섀도 점검 — enrich-candidates.mjs (결과는 계획에 반영하지 않는다)\n')
    const r = spawnSyncImpl(process.execPath, [join(REPO_ROOT, 'scripts', 'enrich-candidates.mjs'), '--stage1', stage1Path(today)], {
      cwd: REPO_ROOT,
      // R8 ① — 자식에게 KIS·Supabase·텔레그램·과금 자격을 넘기지 않는다(같은 함수가 claude 로도 한 번 더 거른다).
      env: M.llmChildEnv(env),
      stdio: ['ignore', 'inherit', 'inherit'],
      windowsHide: true,
      timeout: M.ENRICH_TAIL_MAX_MS,
    })
    if (r.error || r.status !== 0) {
      process.stderr.write(`  LLM 섀도 점검 비정상 종료 (${r.error?.code ?? `코드 ${r.status ?? 'null'}`}) — 1단계 결과와 무관하다\n`)
    }
    return 'ran'
  } catch (e) {
    process.stderr.write(`  LLM 섀도 점검 예외 (${e?.code ?? e?.name ?? 'unknown'}) — 1단계 결과와 무관하다\n`)
    return 'error'
  }
}

/**
 * 상태 동기화(`sync-state.mjs --sync` · AU R4-1)의 **합계** 상한. 안의 호출(원격 판독 ~7회 · KIS 잔고 1회 ·
 * 원격 쓰기 몇 건)은 각자 타임아웃(`httpTimeoutMs`·`MIRROR_TIMEOUT_MS`)으로 유계지만 합계는 아니다 —
 * 매달리면 08:30 경로가 밀려 09:03 2단계가 `stage1-missing` 이 되고 그날 신규 진입이 0이다.
 * ponytail: 스펙은 "`httpTimeoutMs()` 기반" 이라 적었으나 그 함수는 60초 상한 clamp 라 90초를 낼 수 없다 —
 *   상수로 둔다. 값의 소유자는 `engine/sync/base.mjs` 다 — sync-state 의 첫 쓰기 예산(`SYNC_COMMIT_BUDGET_MS`)이
 *   이 값과 짝이라 한 곳에서 관계가 보여야 한다(쓰기 도중 kill 방지).
 */
export const SYNC_STEP_TIMEOUT_MS = SYNC_PARENT_TIMEOUT_MS

/**
 * 1단계 첫 스텝 — 다른 PC 가 어제 장후에 올린 포지션·국면·설정을 **국면 판정 앞에서** 받는다(AU R4-1).
 *
 * ⛔ **이 함수는 던지지 않는다 · 결과를 `fail(` 로 잇지 마라 · 차단 게이트로 승격하지 마라.** 동기화는
 *    1단계의 입력을 갱신할 뿐 전제가 아니다 — 미설정(exit 0 · `SYNC_UNCONFIGURED` · 불변식 8)·충돌(exit 2)·
 *    실패(exit 1)·타임아웃 전부 1단계를 계속한다. 상세는 sync-state 가 스스로 남긴다(텔레그램 1건 ·
 *    `state/sync-last.json`). ⛔ `--sync` 를 빼지 마라 — 인자 없는 실행은 사용 오류 exit 1 이다(R1-1).
 *    ⛔ 2단계(09:03)에는 넣지 않는다(R4-1 · 장중 계획 입력을 흔든다).
 * 타임아웃이면 spawnSync 가 자식을 죽인다 — sync-state 의 파일 쓰기는 각각 tmp→rename 이고 기준 파일은
 * 커밋 맨 끝이라, 도중에 죽어도 다음 실행이 같은 결론을 다시 낸다(R0-3 멱등).
 *
 * @returns {string} 결과 한 줄(로그용)
 */
export function runSyncStep(timeoutMs = SYNC_STEP_TIMEOUT_MS) {
  process.stderr.write('\n▶ 상태 동기화 — sync-state.mjs --sync\n')
  const r = spawnSync(process.execPath, [join(REPO_ROOT, 'scripts', 'sync-state.mjs'), '--sync'], {
    cwd: REPO_ROOT,
    stdio: ['ignore', 'inherit', 'inherit'],
    timeout: timeoutMs,
  })
  const outcome = r.error
    ? r.error.code === 'ETIMEDOUT'
      ? `타임아웃 ${timeoutMs}ms — 종료시켰다`
      : `실행 실패: ${r.error.message}`
    : `종료 코드 ${r.status ?? 'null'}${r.signal ? ` (신호 ${r.signal})` : ''}`
  process.stderr.write(`  상태 동기화 ${outcome} — 결과와 무관하게 1단계를 계속한다\n`)
  return outcome
}

/**
 * 1단계 실패 사유 코드 → 텔레그램 `원인:` 라벨 (BH R6 · `AV` 규약 — push 지점에서 코드로 붙이고
 * 알림은 라벨만 싣는다). ⛔ 자식 stderr·메시지를 파싱해 코드를 고르지 마라 · ⛔ 라벨에 경로·env·URL 금지.
 * 코드는 1단계 경로 + 데몬 가드에만 붙는다 — 2단계 `fail` 은 `AV` 가 소유한다(코드 없음 → 줄 생략).
 */
export const STAGE1_REASON_LABELS = Object.freeze({
  KIS_TRANSIENT: 'KIS 서버 일시 장애 (응답 없음 · 서버 오류 · 토큰 발급 제한)',
  STEP_FAILED: '하위 단계 오류 (일시 장애 아님)',
  OUTPUT_INVALID: '하위 단계 산출물 이상',
  DAEMON_PLAN_EXISTS: '데몬 가동 중 · 오늘 계획 이미 있음',
})

/**
 * 1단계 재시도 간격 (BH R4-5 · 사용자 판정). 토큰 발급이 **1분 1회**(`EGW00133`)라 60초 미만이면
 * 재시도 자신이 발급 제한을 만든다 — 1초 여유를 둔다. ⛔ env 로 열지 마라 · ⛔ 60_000 미만 금지.
 */
export const STAGE1_RETRY_INTERVAL_MS = 61_000

/** GUI(`gui/main/premarket.ts`)가 자동 1단계에만 넣는 마감 env (epoch ms · 10진 정수 문자열). */
export const STAGE1_RETRY_ENV = 'PREMARKET_STAGE1_RETRY_UNTIL_MS'

/**
 * 재시도 마감 판독 (BH R4-1). **`stage === 1` 이고 env 가 안전 정수 > 0 일 때만** 값이다 —
 * 부재·빈 값·비정수·음수·`stage !== 1`(전체 실행·2단계) → `null` = 재시도 0(오늘과 동일).
 * ⛔ 기본값을 만들지 마라 — 시각 리터럴 사본이 된다(원천은 GUI 의 `STAGE_TIMES`).
 */
export function stage1RetryDeadline(stage, env = process.env) {
  if (stage !== 1) return null
  const raw = env?.[STAGE1_RETRY_ENV]
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) return null
  const v = Number(raw)
  return Number.isSafeInteger(v) && v > 0 ? v : null
}

/** epoch ms → `HH:MM`(KST). 넘겨받은 마감을 표시할 뿐이다 — 새 시각을 만들지 않는다. */
function hhmmKst(ms) {
  const p = kstParts(new Date(ms))
  return `${String(p.hh).padStart(2, '0')}:${String(p.mm).padStart(2, '0')}`
}

/**
 * 1단계 재시도 루프 (BH R4). 시도 본문(`attempt(n)`)이 던지면:
 * `transient !== true` → 즉시 던진다 · 마감이 없거나 `now + interval > deadline` → 던진다 ·
 * 그 밖 → stderr 한 줄 → `interval` 대기 → 다음 시도. 던지는 Error 에는 `attempts = n` 을 단다.
 *
 * ★ 판정은 `transient === true` 엄격 비교 하나다(`BE` 규약) — 영구 오류를 다시 돌리면 같은 결함으로
 *   KIS 를 23분간 두드린다. 대기 **전에** 마감을 재므로 마지막 대기 뒤의 시도도 마감 전에 시작한다.
 * ⛔ 여기서 알림·동기화를 부르지 마라 — 시도마다 텔레그램이 나간다(손절 경보와 같은 채널 · G-BH5 ⓐ).
 */
export async function retryStage1(attempt, { deadlineMs = null, now = Date.now, sleep: wait = sleep, intervalMs = STAGE1_RETRY_INTERVAL_MS } = {}) {
  for (let n = 1; ; n += 1) {
    try {
      return await attempt(n)
    } catch (e) {
      if (e && typeof e === 'object') e.attempts = n
      if (e?.transient !== true || !Number.isFinite(deadlineMs) || now() + intervalMs > deadlineMs) throw e
      process.stderr.write(
        `[premarket] 1단계 KIS 일시 장애 (시도 ${n} · 단계: ${e.stage ?? '알 수 없음'}) — ` +
          `${Math.round(intervalMs / 1000)}초 뒤 재시도 · 마감 ${hhmmKst(deadlineMs)} KST\n`,
      )
      await wait(intervalMs)
    }
  }
}

/**
 * 최종 실패 알림에 끼우는 줄 (BH R6-2) — `원인:`(코드가 있을 때) · `시도:`(마감이 있고 **마지막 오류가
 * 일시 장애**일 때만). 마감이 없거나(수동·CLI) 마지막이 영구 오류면(예: 2회차에 영구) `시도:` 줄을
 * 싣지 않는다 — *"마감까지 회복되지 않음"* 이 거짓이 된다. 상수 라벨·횟수·시각뿐이라 경로가 섞이지 않는다.
 */
export function stage1FailureLines(e, deadlineMs) {
  const out = []
  // 자기 키만 — 프로토타입 키(`toString` 등)가 라벨로 새지 않게 한다.
  const label = Object.hasOwn(STAGE1_REASON_LABELS, e?.reasonCode ?? '') ? STAGE1_REASON_LABELS[e.reasonCode] : null
  if (label) out.push(`원인: ${label}`)
  const n = e?.attempts
  if (Number.isFinite(deadlineMs) && Number.isInteger(n) && n >= 1 && e?.transient === true) {
    out.push(`시도: ${n}회 (${Math.round(STAGE1_RETRY_INTERVAL_MS / 1000)}초 간격 · 마감 ${hhmmKst(deadlineMs)} 까지 회복되지 않음)`)
  }
  return out
}

/**
 * 실패 지점을 알림·GUI에 그대로 싣기 위해 단계명을 예외에 붙인다.
 * `code` 는 1단계 사유 코드(R6 · 호출 지점에서 붙인다), `transient` 는 자식 exit 75 만 참이다(R2-5).
 */
function fail(stage, detail, code, transient = false) {
  const e = new Error(detail)
  e.stage = stage
  if (code) e.reasonCode = code
  if (transient) e.transient = true
  throw e
}

/**
 * 하위 스크립트 1개를 동기 실행한다.
 *
 * `--env-file`로 부모에 로드된 KIS·텔레그램 자격증명은 `process.env`에 있고 자식이 그대로
 * 상속한다(GUI가 넣는 `ELECTRON_RUN_AS_NODE`도 함께). 그래서 자식에 `--env-file`을 다시
 * 붙이지 않는다 — 붙이면 GUI 실행 시 경로가 두 벌이 된다.
 *
 * stderr는 흘려보낸다(`inherit`): GUI가 파이프로 받아 실패 사유를 화면에 싣는다.
 */
function runStage(stage, script, args, { capture = false, coded = false } = {}) {
  process.stderr.write(`\n▶ ${stage} — ${script} ${args.join(' ')}\n`)
  const r = spawnSync(process.execPath, [join(REPO_ROOT, 'scripts', script), ...args], {
    cwd: REPO_ROOT,
    stdio: ['ignore', capture ? 'pipe' : 'inherit', 'inherit'],
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  })
  // 사유 코드는 1단계 경로에만 붙인다(`coded` · R6-1) — 2단계 알림은 AV 가 소유한다(무변경).
  const code = (c) => (coded ? c : undefined)
  try {
    if (r.error) fail(stage, `실행 실패: ${r.error.message}`, code('STEP_FAILED'))
    // 자식이 스스로 "일시 장애" 라고 말한 경우만 transient(R2-5) — 신호 종료·그 밖 비0 은 영구다.
    if (r.status === EXIT_TRANSIENT) {
      fail(stage, `KIS 일시 장애 (종료 코드 ${EXIT_TRANSIENT})`, code('KIS_TRANSIENT'), true)
    }
    if (r.status !== 0) {
      fail(stage, `종료 코드 ${r.status ?? 'null'}${r.signal ? ` (신호 ${r.signal})` : ''}`, code('STEP_FAILED'))
    }
  } catch (e) {
    // CS-2 R4 — capture 실행의 실패에도 자식 stdout 을 넘긴다(2단계 `계획 검증` 의 거부 집계 마커).
    if (capture) e.stdout = r.stdout ?? ''
    throw e
  }
  return r.stdout ?? ''
}

/** 하위 스크립트의 stdout도 외부 입력으로 다룬다 — 깨진 출력을 다음 단계로 넘기지 않는다. */
function parseStdout(stage, text) {
  let j
  try {
    j = JSON.parse(text)
  } catch (e) {
    fail(stage, `출력 JSON 파싱 실패: ${e.message}`, 'OUTPUT_INVALID')
  }
  if (!j || typeof j !== 'object') fail(stage, '출력이 JSON 객체가 아니다', 'OUTPUT_INVALID')
  return j
}

function emitResult(obj) {
  process.stdout.write(`${RESULT_MARKER} ${JSON.stringify(obj)}\n`)
}

/** 국면 원코드 → 사람 말. 모르는 값은 원문 그대로(추측으로 바꾸지 않는다). */
const regimeKo = (r) => REGIME_KO[r] ?? r

/** 알림은 best-effort다 — 전송 실패가 계획 결과를 바꾸지 않는다(§7 부수 규칙). */
async function notify(lines) {
  try {
    const r = await sendText(lines.filter((l) => l !== null).join('\n'))
    if (!r.ok) {
      process.stderr.write(
        `[premarket] 텔레그램 전송 실패: ${r.reason ?? r.error ?? r.status ?? '알 수 없음'}\n`,
      )
    }
  } catch (e) {
    process.stderr.write(`[premarket] 텔레그램 전송 예외: ${e.message}\n`)
  }
}

/**
 * 1단계 — 지표 → 국면 → 선발. **가격선을 만들지 않는다.**
 *
 * 산출물은 `screen-candidates`의 stdout 그대로이고, 2단계가 그 파일을 `--candidates`로
 * 그대로 넘긴다(§2.2 · 인자 형식 변경 0).
 */
/**
 * 1단계 알림의 하락장 매핑 전략 이름 — `(이름1, 이름2)` 또는 `''`(CN-4 R14 · 표시 전용).
 * 활성 판정의 원천은 선발 출력이다 — 여기는 이름만 읽고, 못 읽으면 이름을 생략한다(문구 실패가 알림을 막지 않는다).
 */
function downtrendNames() {
  try {
    const names = resolveActiveStrategies({ regime: 'DOWNTREND' }, loadSettings(), loadStrategies())
      .list.map((x) => (typeof x.strategy.display_name === 'string' && x.strategy.display_name) || x.key)
    return names.length > 0 ? `(${names.join(', ')})` : ''
  } catch {
    return ''
  }
}

/**
 * 후보 `DM` R8 — 거래량 풀이 빈 날 1줄(정상일 0줄). 사유 원천은 선발 출력 `volumePool.reason` 이고
 * 표기의 소유자는 이 상수 하나다(premarket 은 선발 모듈을 import 하지 않는다 — KIS 경로를 끌어오지 않게 · G-AG).
 */
export const VOLUME_POOL_REASON_LINE = {
  MISSING: '장후 스냅샷 없음',
  STALE: '장후 스냅샷이 전 거래일 것이 아님',
  CORRUPT: '장후 스냅샷 손상',
}
export function volumePoolLine(screen) {
  const r = screen?.volumePool?.reason
  if (!r) return null
  return `⚠️ 거래량 상위 풀 없음(${VOLUME_POOL_REASON_LINE[r] ?? r}) — 오늘 후보는 KOSPI100 에서만`
}

/**
 * 2단계 알림용 — 오늘 1단계 선발 출력에 `reason` 이 없으면(= 하락장 매핑 예외로 선발이 돌았다) true (CN R13 과 같은 원천).
 * ⛔ 던지지 않는다 — 알림 인자 구성이 던지면 계획이 저장된 날 "2단계 실패" 알림이 나간다(Y-7 규칙 10). 판독 실패는 옛 문구.
 */
function stage1DowntrendOn(today) {
  try {
    const screen = readJSON(stage1Path(today))
    return !!screen && typeof screen === 'object' && !screen.reason
  } catch {
    return false
  }
}

async function runStage1(today, ctx) {
  ctx.stageNo = 1
  // 0) 상태 동기화 (AU R4-1) — market-indicators **앞**. 결과와 무관하게 계속한다(runSyncStep 주석).
  //    간격은 KIS 때문이다 — 동기화가 잔고를 1회 조회하고 limiter 는 프로세스 스코프다.
  //    ⛔ 재시도 루프 **밖에서 1회**다(BH R4-2) — 안에 두면 시도마다 동기화 텔레그램이 나간다.
  runSyncStep()
  await sleep(STAGE_GAP_MS)

  // 시도 본문 (BH R4-3). 재실행 무해 근거: market-indicators 는 읽기 전용 · regime.json 은 원자 덮어쓰기 ·
  // stage1 파일은 **성공한 시도에서만** 쓴다 · screen-candidates 락은 exit 해제 · 캐시는 멱등.
  const screen = await retryStage1(
    async (attempt) => {
      // 실패한 앞 시도의 국면이 최종 실패 알림에 남지 않게 시도마다 비운다.
      ctx.regime = null
      // race — 재시도 창(~23분) 동안 데몬이 뜨고 계획이 생겼을 수 있다. main 첫머리 가드와 **같은
      // 술어**를 시도마다 다시 잰다(BG-2 규칙 27 · 판독 소유자 daemonPid.mjs 재사용). 영구 — 재시도 0.
      const livePidNow = runningDaemonPid()
      if (livePidNow && existsSync(todayPlanFile(today))) {
        fail('사전 점검', `데몬(pid ${livePidNow})이 가동 중이고 오늘 계획이 이미 있다 (${todayPlanFile(today)}) — 가동 중에는 계획을 교체하지 않는다.`, 'DAEMON_PLAN_EXISTS')
      }
      // 중간 산출물은 state/가 아니라 임시 디렉터리에 둔다. 상태가 아니라 파이프의 이음매다.
      const tmp = mkdtempSync(join(tmpdir(), 'premarket-'))
      try {
        // 1) 지표 → 국면. 지표가 부족하거나 오늘 것이 아니면 decide-regime이 exit 1이고
        //    기존 regime.json을 건드리지 않는다(§4 첫 행).
        const indicators = runStage('시장 지표', 'market-indicators.mjs', [], { capture: true, coded: true })
        parseStdout('시장 지표', indicators)
        const indPath = join(tmp, 'indicators.json')
        writeFileSync(indPath, indicators)
        await sleep(STAGE_GAP_MS)

        runStage('국면 판정', 'decide-regime.mjs', ['--indicators', indPath], { coded: true })

        const regimeData = readJSON(statePath('regime.json'))
        if (!regimeData || regimeData.asOfDate !== today || typeof regimeData.regime !== 'string') {
          fail('국면 판정', `regime.json이 오늘 판정이 아니다 (asOfDate=${regimeData?.asOfDate ?? '없음'})`, 'OUTPUT_INVALID')
        }
        ctx.regime = regimeData.regime
        await sleep(STAGE_GAP_MS)

        // 2) 후보. DOWNTREND면(하락장 전용 전략 비활성) screen-candidates가 KIS 호출 0건으로 빈 리스트를
        //    낸다 — "DOWNTREND면 건너뛴다"를 여기서 다시 판정하지 않는 이유다(규칙 두 벌 금지 · CN R4).
        //    `--indicators` — 지수 수익률(상대강도 기준 · CN R3-2)을 이미 받은 지표 파일에서 읽게 한다(KIS +0).
        const screen = parseStdout(
          '종목 선발',
          runStage('종목 선발', 'screen-candidates.mjs', ['--regime', ctx.regime, '--indicators', indPath], { capture: true, coded: true }),
        )
        // 2단계의 진입 조건(§2.3)이 이 파일의 `asOfDate`·`regime`을 본다. **쓰기 전에** 확인한다 —
        // 어긋난 파일을 남기면 09:03에 `stage1-missing`으로 뒤늦게 터지고 원인은 08:30에 있다.
        if (!Array.isArray(screen.candidates)) fail('종목 선발', '출력에 candidates 배열이 없다', 'OUTPUT_INVALID')
        if (screen.asOfDate !== today) {
          fail('종목 선발', `선발 산출물이 오늘 것이 아니다 (asOfDate=${screen.asOfDate ?? '없음'})`, 'OUTPUT_INVALID')
        }
        if (screen.regime !== ctx.regime) {
          fail('종목 선발', `선발 산출물의 국면이 다르다 (${screen.regime ?? '없음'} ≠ ${ctx.regime})`, 'OUTPUT_INVALID')
        }
        writeJSON(stage1Path(today), screen)

        // 후보 BK — 📊 정례 보고 · 국면은 사람 말(REGIME_KO 소유 · 원코드 미노출) · 시각 리터럴 없이 "개장 뒤 2단계".
        await notify([
          `📊 장전 1단계 완료 — ${regimeKo(ctx.regime)} · 후보 ${screen.candidates.length}종목`,
          // CN R13 — 판정 원천은 선발 출력(`reason` 유무)이다: DOWNTREND 에서 reason 이 없으면 하락장 매핑에
          //  활성 전략이 있어 선발이 돌았다는 뜻. 문구 생성자가 활성 여부를 다시 판정하지 않는다.
          //  CN-4 R14 — 이름만 P1 목록에서 읽는다(키 리터럴 금지 · 판독 실패면 이름 생략).
          regimeData.params?.allowNewEntry === true
            ? null
            : ctx.regime === 'DOWNTREND' && !screen.reason
              ? `하락장 — 하락장 매핑 전략${downtrendNames()}만 합계 최대 ${DOWNTREND_MAX_POSITIONS}종목 · 다른 전략 신규 진입 0.`
              : `신규 진입 금지 국면입니다 — 오늘 신규 진입 0.`,
          `가격선(진입·손절·익절)은 개장 뒤 2단계에서 정규장 체결가로 정합니다.`,
          volumePoolLine(screen),
          attempt >= 2 ? `(KIS 일시 장애로 ${attempt}회 시도 후 완료)` : null,
          ``,
          today.slice(5),
          `※ 정보 제공 목적이며 투자 자문이 아닙니다.`,
        ])

        emitResult({
          ok: true,
          stageNo: 1,
          stage: '완료',
          regime: ctx.regime,
          candidateCount: screen.candidates.length,
          ...(ctx.retryUntilMs !== null ? { attempts: attempt } : {}),
        })
        console.log(
          `\n✅ 장전 브리핑 1단계 완료 — 국면 ${ctx.regime} · 후보 ${screen.candidates.length}종목`,
        )
        return screen
      } finally {
        rmSync(tmp, { recursive: true, force: true })
      }
    },
    { deadlineMs: ctx.retryUntilMs },
  )
  // 후보 M R1 — 꼬리. 1단계 성공·알림·결과 줄이 전부 확정된 **뒤** 1회. 던지지 않는다.
  await enrichTail(today, screen.candidates, ctx.retryUntilMs)
  return screen
}

/**
 * 2단계 진입 조건 (§2.3) — **fail-closed.** 하나라도 어긋나면 아무 파일도 쓰지 않는다.
 *
 * 1단계가 실패했거나 앱이 08:30에 꺼져 있었으면 2단계는 **1단계를 대신 돌리지 않는다.**
 * 그러면 09:03에 국면 판정이 시작돼 종료 시각을 예측할 수 없고, 실패 원인도 한 화면에 섞인다.
 */
function checkStage2Preconditions(today) {
  let screen = null
  try {
    screen = readJSON(stage1Path(today))
  } catch (e) {
    // 깨진 파일은 "없는 것"과 같은 축이다 — 반쪽 산출물로 계획을 세우지 않는다.
    fail('사전 점검', `stage1-missing: 1단계 산출물을 읽지 못했다 (${e.message})`)
  }
  if (!screen || !Array.isArray(screen.candidates)) {
    fail('사전 점검', `stage1-missing: 1단계 산출물이 없다 (${stage1Path(today)})`)
  }
  if (screen.asOfDate !== today) {
    fail(
      '사전 점검',
      `stage1-missing: 1단계 산출물이 오늘 것이 아니다 (asOfDate=${screen.asOfDate ?? '없음'})`,
    )
  }

  // 두 스테이지 사이에 국면 파일이 다른 경로로 바뀐 상태에서 계획을 세우지 않는다.
  const regimeData = readJSON(statePath('regime.json'))
  if (!regimeData || regimeData.asOfDate !== today) {
    fail(
      '사전 점검',
      `regime-mismatch: regime.json이 오늘 판정이 아니다 (asOfDate=${regimeData?.asOfDate ?? '없음'})`,
    )
  }
  if (regimeData.regime !== screen.regime) {
    fail(
      '사전 점검',
      `regime-mismatch: 국면이 1단계와 다르다 (1단계 ${screen.regime} ≠ 현재 ${regimeData.regime})`,
    )
  }
  // 두 국면이 같음을 바로 위에서 단언했으므로 값은 하나다 — 소비자가 어느 쪽을 쓸지 고민하지 않게 한다.
  return { regime: screen.regime, regimeData }
}

/** 후보 EI §12.3 — 오늘 신호 스크립트를 부를 날인가(하락장 ∧ 하락장 매핑 활성 목록에 EI). 순수. */
export function eiSignalWanted(regime, regimeData, settings, strategies) {
  return regime === 'DOWNTREND' && resolveActiveStrategies(regimeData, settings, strategies).list.some((x) => x.key === DOWNTREND_SECOND_PULLBACK_KEY)
}

/** 소요 상한 — KRX 조회 2회(두 시장 · 재시도 0) + 기동·파일 여유 10초. 넘기면 kill = 그날 EI 입력 0. */
const eiSignalTimeoutMs = () => 2 * httpTimeoutMs('KRX_TIMEOUT_MS', 15_000) + 10_000

function spawnEiSignal() {
  process.stderr.write('\n▶ 재눌림 신호 — ei-signal.mjs\n')
  return spawnSync(process.execPath, [join(REPO_ROOT, 'scripts', 'ei-signal.mjs')], {
    cwd: REPO_ROOT,
    stdio: ['ignore', 'pipe', 'inherit'],
    encoding: 'utf8',
    timeout: eiSignalTimeoutMs(),
  })
}

/**
 * 후보 EI §12.3 — 2단계 머리 신호 단계. 알림 1줄(마커 본문) 또는 null. **던지지 않는다** — 예외·exit≠0·타임아웃은
 * stderr 1줄 + 그날 EI 입력 0 일 뿐이고 2단계 exit code·계획 생성은 그대로다(⛔ rethrow 금지).
 * 부르지 않는 날(하락장 아님·EI 비활성)은 KRX 0.
 */
export function runEiSignalStep(regime, regimeData, { run = spawnEiSignal, settings = loadSettings, strategies = loadStrategies } = {}) {
  try {
    if (!eiSignalWanted(regime, regimeData, settings(), strategies())) return null
    const r = run()
    if (r?.error || r?.status !== 0) {
      process.stderr.write(`[premarket] 재눌림 신호 실패(${r?.error?.code ?? r?.error?.name ?? `종료 코드 ${r?.status ?? 'null'}`}) — 오늘 EI 입력 0 · 2단계는 계속\n`)
    }
    const ls = String(r?.stdout ?? '').split(/\r?\n/).filter((l) => l.startsWith(EI_LINE_MARKER))
    return ls.length > 0 ? ls.at(-1).slice(EI_LINE_MARKER.length) : null
  } catch (e) {
    process.stderr.write(`[premarket] 재눌림 신호 예외(${e?.name ?? 'Error'}) — 오늘 EI 입력 0 · 2단계는 계속\n`)
    return null
  }
}

/** 후보 FT-E §12.3 — 오늘 투매 신호 스크립트를 부를 날인가(하락장 ∧ 하락장 매핑 활성 목록에 투매 키). 순수. */
export function panicSignalWanted(regime, regimeData, settings, strategies) {
  return regime === 'DOWNTREND' && resolveActiveStrategies(regimeData, settings, strategies).list.some((x) => x.key === DOWNTREND_PANIC_REBOUND_KEY)
}

// 소요 상한은 EI 와 같은 `eiSignalTimeoutMs()` 를 재사용한다(같은 KRX 2회 + 여유 · D7 — 최악 2 × 40초 지연).
function spawnPanicSignal() {
  process.stderr.write('\n▶ 투매 신호 — panic-signal.mjs\n')
  return spawnSync(process.execPath, [join(REPO_ROOT, 'scripts', 'panic-signal.mjs')], {
    cwd: REPO_ROOT,
    stdio: ['ignore', 'pipe', 'inherit'],
    encoding: 'utf8',
    timeout: eiSignalTimeoutMs(),
  })
}

/**
 * 후보 FT-E §12.3 — 2단계 머리 투매 신호 단계(`runEiSignalStep` 과 같은 계약). 알림 1줄 또는 null.
 * **던지지 않는다** — 예외·exit≠0·타임아웃은 stderr 1줄 + 그날 투매 입력 0 · 2단계는 계속(⛔ rethrow 금지).
 */
export function runPanicSignalStep(regime, regimeData, { run = spawnPanicSignal, settings = loadSettings, strategies = loadStrategies } = {}) {
  try {
    if (!panicSignalWanted(regime, regimeData, settings(), strategies())) return null
    const r = run()
    if (r?.error || r?.status !== 0) {
      process.stderr.write(`[premarket] 투매 신호 실패(${r?.error?.code ?? r?.error?.name ?? `종료 코드 ${r?.status ?? 'null'}`}) — 오늘 투매 입력 0 · 2단계는 계속\n`)
    }
    const ls = String(r?.stdout ?? '').split(/\r?\n/).filter((l) => l.startsWith(PANIC_LINE_MARKER))
    return ls.length > 0 ? ls.at(-1).slice(PANIC_LINE_MARKER.length) : null
  } catch (e) {
    process.stderr.write(`[premarket] 투매 신호 예외(${e?.name ?? 'Error'}) — 오늘 투매 입력 0 · 2단계는 계속\n`)
    return null
  }
}

/** 2단계 — 초안 → 검증. **여기서만 가격이 돈이 된다.** */
async function runStage2(today, ctx) {
  ctx.stageNo = 2
  const { regime, regimeData } = checkStage2Preconditions(today)
  ctx.regime = regime
  // 후보 EI §12.3 — 신호 파일은 build-plan **앞**(build-plan 이 같은 날 파일을 읽는다 · apply-plan 이 같은 파일로 대조한다).
  const eiLine = runEiSignalStep(regime, regimeData)
  // 후보 FT-E §12.3 — EI 바로 뒤(D7 · EI 가 J 를 받았으면 투매는 캐시만 읽는다 · KRX 0).
  const panicLine = runPanicSignalStep(regime, regimeData)

  // 3) 초안. 후보 0건·신규진입 금지 국면에도 빈 계획을 만든다(§2.1 규칙 2 — 데몬이
  //    baseEquity 산출에 쓴다).
  // 후보 K R5 — stdout 을 받아 공시 점검 줄(마커)만 읽고 **그대로 다시 쓴다**(CS-2 R4 `계획 검증` 과 같은 규약).
  //   ⛔ stderr 를 받아 파싱하지 마라(AV). 줄은 알림 문자열로만 간다(계획 경로 무접촉).
  let buildOut
  try {
    buildOut = runStage('계획 초안', 'build-plan.mjs', ['--candidates', stage1Path(today)], { capture: true })
  } catch (e) {
    process.stdout.write(e.stdout ?? '')
    throw e
  }
  process.stdout.write(buildOut)
  const disclosure = lineFromStdout(buildOut)

  // 후보가 있었는데 **하나도 남지 않았다면** 정상이 아니다. 게이트가 제 일을 한 것일 수도,
  // 동시호가 시세가 전부 이상치로 잡힌 것일 수도 있는데(§8-6) 산출물은 똑같이 빈
  // 계획이다. 성공으로 접으면 알림에 "완료 · 후보 0종목"만 뜨고 원인은 stderr에 묻힌다.
  // inputs === 0(DOWNTREND 등 애초에 후보 없음)은 정상이므로 통과시킨다 — 이때의 빈 계획은
  // 데몬이 baseEquity 산출에 쓴다(§2.1 규칙 2).
  const draft = readJSON(statePath(`plan-draft-${today}.json`))
  const screening = draft?.screening ?? null
  if (screening && screening.inputs > 0 && screening.accepted === 0) {
    fail('계획 초안', formatScreeningFailure(screening))
  }
  await sleep(STAGE_GAP_MS)

  // 4) 검증 게이트. 초안이 state/plan-*.json이 되는 유일한 경로다.
  // CS-2 R4 — stdout 만 받아(거부 집계 마커) **그대로 다시 쓴다**(✅ 계획 저장 줄이 GUI 로그에 남게).
  //   stderr 는 inherit 그대로 — ⛔ stderr 를 받아 파싱하지 마라(AV · 위반 문구가 금액을 품는다).
  try {
    process.stdout.write(runStage('계획 검증', 'apply-plan.mjs', [statePath(`plan-draft-${today}.json`)], { capture: true }))
  } catch (e) {
    process.stdout.write(e.stdout ?? '')
    e.message = formatApplyRejection(e.stdout, e.message)
    throw e
  }

  const plan = readJSON(todayPlanFile(today))
  if (!plan || !Array.isArray(plan.candidates)) {
    fail('계획 검증', `계획 파일을 읽지 못했다: ${todayPlanFile(today)}`)
  }
  const totalBudgetKRW = plan.candidates.reduce((s, c) => s + (Number(c.budgetKRW) || 0), 0)

  // 알림에는 국면·후보 수·총 예산만 싣는다. 예수금(cashKRW)·계좌번호는 싣지 않는다(`secret:`).
  //
  // ⚠️ 옛 문구 *"데몬은 자동으로 뜨지 않습니다"* 는 2026-08-18 자동 START 이후 **사실이 아니다**
  //    (§2.6) — 화면·알림이 사용자를 틀린 기대에 두면 거짓이 쌓인다(BG-2 이전에는 그 수동 START 가
  //    2단계를 막았다). 기동 **시각**은 `gui/main/daemonControl.ts::AUTO_START_TIMES`가 소유한다.
  //    여기에 숫자를 복사하면 그 상수가 움직이는 날(T3) 한쪽만 바뀌어 알림이 거짓말을 한다.
  // BG-2 규칙 33 — 데몬이 이미 떠 있으면(장중 복구·수동 조기 START) 그 데몬이 다음 tick 에 계획을 싣는다
  //    (매 tick 재적재 · P1). 그날 사용자에게 "GUI 가 띄운다" 고 말하면 거짓이다.
  const daemonUp = runningDaemonPid() > 0
  // Y-7 — block 경고는 같은 1건에 싣는다(발송 +0 · 규칙 7). 인자 구성은 여기(계획 판독 뒤 · emitResult 앞)이고
  //   두 함수는 던지지 않는다 — 던지면 계획이 저장된 날 "2단계 실패" 알림이 나간다(규칙 10).
  // 후보 M R7-S — 섀도 기록은 알림 문자열 1줄로만 들어간다(계획 경로 무접촉 · G-LX20). 둘 다 던지지 않는다.
  const shadowRead = readShadowEnrich(today)
  const shadow = shadowLine(shadowRead)
  await notify(
    stage2DoneLines({
      regimeLabel: regimeKo(ctx.regime),
      candidateCount: plan.candidates.length,
      allowNewEntry: regimeData.params?.allowNewEntry,
      totalBudgetKRW,
      skipped: screening?.skipped,
      daemonUp,
      today,
      blocks: planBlockWarnings(plan),
      shadow,
      disclosure,
      ei: eiLine,
      panic: panicLine,
      // CN-4 — 1단계 알림(CN R13)과 같은 원천: DOWNTREND 에서 선발 출력에 `reason` 이 없으면 매핑 예외가 켜진 날.
      downtrendNames: ctx.regime === 'DOWNTREND' && regimeData.params?.allowNewEntry !== true && stage1DowntrendOn(today) ? downtrendNames() : null,
    }),
  )

  emitResult({
    ok: true,
    stageNo: 2,
    stage: '완료',
    regime: ctx.regime,
    candidateCount: plan.candidates.length,
    // 채택 0건이 정상인 날(DOWNTREND)과 아닌 날을 화면에서도 가를 수 있게 함께 싣는다.
    skippedCount: screening?.skipped ?? 0,
    totalBudgetKRW,
  })
  console.log(
    `\n✅ 장전 브리핑 2단계 완료 — 국면 ${ctx.regime} · 후보 ${plan.candidates.length}종목 · ` +
      `총 예산 ${totalBudgetKRW.toLocaleString('ko-KR')}원`,
  )
}

async function main(stage) {
  // BG-1 규칙 3 — 자식(지표·선발·편성·검증·동기화)이 **guest** 로 KIS 한도를 임대받게 한다(env 상속).
  //   데몬이 없으면 guest 도 현행 버킷 그대로다. ⛔ 첫 runSyncStep/runStage 뒤로 옮기지 마라.
  //   이 프로세스 자신의 limiter 는 이미 import 됐으므로(exclusive) 영향받지 않는다 — KIS 를 부르지 않는다.
  process.env[LIMITER_ROLE_ENV] = 'guest'
  const today = kstParts().isoDate
  // `stageNo`(1·2)와 `stage`(단계명 문자열)는 **다른 축**이다. 결과 줄·실패 알림에 둘 다 싣는다 —
  // 어느 스테이지의 어느 단계에서 멈췄는지가 사용자의 복구 행동을 가른다.
  // ⚠️ 기존 `stage` 필드(문자열)는 GUI 파서가 이미 읽는다 — 숫자로 덮으면 실패 단계명이
  //    화면에서 사라진다(§2.1-6 "GUI 파서 회귀 금지"). 그래서 번호는 새 키로 싣는다.
  // `retryUntilMs` — 자동 1단계에만 GUI 가 넘기는 재시도 마감(BH R4-1 · 아니면 null = 재시도 0).
  const ctx = { stageNo: stage, regime: null, retryUntilMs: stage1RetryDeadline(stage) }
  try {
    // 0) 어떤 파일도 건드리기 전에 데몬·오늘 계획부터 확인한다. **스테이지와 무관하게 여기가 첫머리다.**
    //    뒤에 두면 앞 단계가 이미 regime.json을 갈아치운 뒤가 된다.
    //
    // BG-2 규칙 27 — 데몬 가동 중 브리핑은 **오늘 계획이 없을 때만** 돈다(guest · KIS 한도 임대).
    //    데몬은 틱마다 `plan-*.json` 을 다시 읽으므로 가동 중 계획은 *없음 → 생성* 한 방향만 허용한다
    //    (교체 = 장중에 진입 판정이 바뀐다). 국면 교체의 tick 소비자는 진입 판정뿐이고 계획이 없으면 진입 0 ·
    //    손실 한도는 데몬 규칙 31 이 1회 강화만 한다. ⛔ 데몬 가동만으로 거부를 되살리지 마라 ·
    //    ⛔ 거부 문구에 정지 지시를 넣지 마라(감시 공백으로 안내하게 된다).
    // **이 가드가 GUI가 아니라 여기 있는 이유:** GUI 의 `TODAY_PLAN` 만으로는 `node scripts/premarket.mjs`
    // 한 줄이 규칙을 통째로 우회한다 — 파일을 쓰는 쪽이 스스로를 지켜야 한다.
    const livePid = runningDaemonPid()
    if (livePid && existsSync(todayPlanFile(today))) {
      fail('사전 점검', `데몬(pid ${livePid})이 가동 중이고 오늘 계획이 이미 있다 (${todayPlanFile(today)}) — 가동 중에는 계획을 교체하지 않는다.`, 'DAEMON_PLAN_EXISTS')
    }

    // 전체 실행(인자 없음)은 **`--stage 1` → `--stage 2`를 같은 프로세스에서 순차 호출**하는
    // 것이다(§2.1-2). 분기를 두 벌로 만들지 않는다 — 전체 실행도 1단계 파일을 남긴다.
    if (stage === null || stage === 1) await runStage1(today, ctx)
    if (stage === null || stage === 2) {
      // 스테이지 경계도 프로세스 경계와 같은 이유로 벌린다(앞 단계의 마지막 KIS 호출).
      if (stage === null) await sleep(STAGE_GAP_MS)
      await runStage2(today, ctx)
    }
  } catch (e) {
    const failedStage = e.stage ?? '알 수 없음'
    // 조용한 실패가 "오늘은 후보가 없었나 보다"로 읽히면 안 된다(§3.1).
    // 후보 BK — 1줄 무엇(⚠️ · 감시 무영향) · 2줄 영향 · 원인/시도/사유 · 행동 · 꼬리(단계 · 국면 · 코드).
    await notify([
      `⚠️ 장전 브리핑 실패 — ${ctx.stageNo ?? '?'}단계 · 신규 진입 0`,
      `오늘 계획은 만들어지지 않았습니다. 보유 종목 손절 감시는 영향받지 않습니다.`,
      // BH R6-2 — 원인(사유 코드 라벨)·시도(재시도가 켜졌을 때). 상수 라벨·횟수·시각뿐이다.
      ...stage1FailureLines(e, ctx.retryUntilMs),
      // AV R6 — 텔레그램 사본만 경로를 치환한다. 원문은 stderr·PREMARKET_RESULT.reason 이 갖는다(로컬 진단).
      `사유: ${redactPaths(e.message, PATH_ROOTS)}`,
      // AV R5 — 전문의 위치만 말한다. ⛔ 로그 파일명·절대 경로를 싣지 마라(이름의 소유자는 GUI logSink).
      `→ 전문은 GUI 데이터 폴더 logs/ 의 오늘 장전 브리핑 로그에 있습니다(명령줄 실행이면 그 터미널)`,
      ``,
      [`단계 ${failedStage}`, ctx.regime ? `국면 ${regimeKo(ctx.regime)}` : null, e.reasonCode ? `코드 ${e.reasonCode}` : null]
        .filter(Boolean)
        .join(' · '),
      `※ 정보 제공 목적이며 투자 자문이 아닙니다.`,
    ])
    emitResult({
      ok: false,
      stageNo: ctx.stageNo,
      stage: failedStage,
      regime: ctx.regime,
      reason: e.message,
      // BH R6-4 — 선택 필드. GUI parseResult 는 모르는 키를 버린다(파서 회귀 0).
      ...(e.reasonCode ? { reasonCode: e.reasonCode } : {}),
      ...(ctx.retryUntilMs !== null ? { attempts: e.attempts ?? 0 } : {}),
    })
    process.stderr.write(`\n❌ 장전 브리핑 실패 (${ctx.stageNo ?? '?'}단계 · ${failedStage}): ${e.message}\n`)
    process.exitCode = 1
  }
}

// CLI로 직접 실행할 때만 main() — test-gate가 이 파일을 import하는 순간 KIS 파이프라인이
// spawn되지 않게 한다(`screen-candidates.mjs`와 같은 규약).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let stageArg = null
  try {
    stageArg = parseStageArg(process.argv.slice(2))
  } catch (e) {
    process.stderr.write(`[premarket] ${e.message}\n`)
    process.exit(1)
  }
  main(stageArg).catch((e) => {
    // main은 스스로 실패를 처리한다. 여기 오는 것은 알림·정리 단계의 예외뿐이다.
    process.stderr.write(`[premarket] ${e.message}\n`)
    process.exit(1)
  })
}
