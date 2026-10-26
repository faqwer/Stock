#!/usr/bin/env node
/**
 * 익일 손절·익절선 재배치 (docs/ARCHITECTURE.md §6.4)
 *
 * 장후 정산 후 실행. 당일 미청산 포지션의 손절·익절을 룰 기반으로 재배치한다.
 * **LLM 토큰 0.** trade-strategist는 국면 변경·룰 처리 불가 케이스가 있을 때만 별도 호출.
 *
 * 불변식(§6.4):
 *   1) 손절선은 절대 아래로 내리지 않는다 — 상향만 허용
 *   2) 종가가 이미 손절선 이하면 익일 시초가 즉시 청산 예약
 *
 * 재배치 규칙:
 *   | 수익 +6% 이상          | 손절→평단(본전) 상향, 트레일링 활성            |
 *   | 수익 0~+6%             | 종가 기준 국면 손절% 재계산, 하향 금지         |
 *   | 손실 0~-2%             | 손절 유지, 익절 국면값으로 재계산              |
 *   | 손실 -2% 이하          | 손절 유지, 1차 익절 낮춰 탈출 우선            |
 *   | 보유 5일 초과 & 수익 <2% | eodExit 플래그 설정 (익일 시초가 청산 예약)  |
 *   | 손절선 무효(코어 제외)  | eodExit=UNARMED_STOPLOSS 예약 — 무감시 상한 1거래일 (후보 F) |
 *   | 월간 보유 & 새 스냅샷 탈락 | eodExit=CORE_REBALANCE_OUT 예약 (후보 CA) |
 *   | 월간 보유 & 배율<1 이 N거래일 연속 & 노출 > 상한×1.2 | eodExit=CORE_REGIME_SHRINK — 팩터 하위부터 종목 단위 (후보 Y-2) |
 *
 * 사용:
 *   node --env-file=.env scripts/rollover-lines.mjs [--dry-run] [--preview]
 *
 *   --dry-run  드라이런 포지션(positions.dryrun.json)을 대상으로 한다. daemon·settle-day의
 *              같은 플래그와 의미가 같다. 붙이지 않으면 실거래 포지션을 재배치한다.
 *   --preview  계산 결과만 출력하고 저장하지 않는다. (구 --dry-run의 동작)
 *   --force    같은 날 재실행 금지를 푼다. 기본은 거부다 — 이 스크립트는 멱등이 아니라
 *              실행할 때마다 holdingDays가 +1이고, 그것이 익일 시초가 청산을 앞당긴다.
 *
 * 종료 코드: 0=정상 · 1=실패(저장 안 됨) · **2=저장됨 + 사람이 볼 것(무감시 예약 · 잔여 무감시 · 세대 미상 월간 보유
 *   · ㈑ 월간 보유 축소 판정 불가(시세 미상 · 국면 이력 미지))**.
 * 월간 보유 탈락 예약(후보 CA)·국면 축소 예약(후보 Y-2)만으로는 2 가 아니다 — 정상 운영이다.
 * 2를 1과 뭉치면 호출부가 "실패"로 접고 사용자가 다시 눌러 holdingDays를 또 올린다.
 *
 * ⚠️ --dry-run은 2026-08-03에 의미가 바뀌었다. 이전에는 "저장 안 함"이었으나, 같은 플래그가
 * 스크립트마다 다르게 해석되면 드라이런 테스트 후 이 스크립트를 플래그 없이 돌려 실거래
 * 포지션의 손절선을 재배치하는 사고가 난다. 저장 억제는 --preview로 분리했다.
 */

import { acquireRolloverLock, runningDaemonPid } from '../engine/daemonPid.mjs'
import { kstParts } from '../engine/calendar.mjs'
import { notifyBlock } from '../engine/notify/telegram.mjs'
import { REGIME_KO } from '../engine/notify/templates.mjs'
import { bollinger, low10, sma } from '../engine/indicators.mjs'
import { ceilToTick, floorToTick } from '../engine/pricing.mjs'
import { strategyRules } from '../engine/strategyRules.mjs'
import { isStopLossArmed, isValidStopPrice, isValidTakeProfitPrice } from '../engine/risk.mjs'
import { candleFilePath } from './fetch-candles.mjs'
import { coreRebalanceVerdict, factorsLatestPath } from './core-monthly.mjs'
import {
  appendMonthlyTrackLog,
  coreShrinkPlan,
  regimeShrinkStreak,
  SHRINK_STREAK_DAYS,
  SHRINK_TRIGGER_RATIO,
} from './core-monthly.mjs'
import { CLOSE_REASON_KO, closeOf } from '../engine/summary.mjs'
import {
  loadStrategies,
  positionsPath,
  readJSON,
  statePath,
  strategyToParams,
  writeJSON,
} from '../engine/state.mjs'

const args = process.argv.slice(2)
// 오타(`--dryrun`, `--dry-run=1`)를 조용히 무시하면 실거래 포지션이 재배치된다 —
// holdingDays 증가와 eodExit 예약은 익일 시초가 매도로 이어진다. 모르는 인자는 즉시 거부.
const KNOWN_ARGS = new Set(['--dry-run', '--preview', '--force'])
const unknown = args.filter((a) => !KNOWN_ARGS.has(a))
if (unknown.length) {
  process.stderr.write(
    `알 수 없는 인자: ${unknown.join(' ')}\n사용 가능: --dry-run, --preview, --force\n`,
  )
  process.exit(1)
}

const DRY_RUN = args.includes('--dry-run')
const PREVIEW = args.includes('--preview')
const FORCE = args.includes('--force')
const POSITIONS_FILE = positionsPath(DRY_RUN)

// 데몬 가동 중 재배치 금지. 데몬은 틱마다 positions를 read-modify-write 하므로 여기서 저장하면
// 재배치가 통째로 유실되거나 데몬의 갱신을 덮는다. GUI 버튼 경로는 단계 2.5 S5에서 닫혔지만
// `node scripts/rollover-lines.mjs` 한 줄은 아무도 막지 않았다 — 파일을 쓰는 쪽이 스스로를 지킨다.
// --force로 뚫리지 않는다: 그 플래그는 "같은 날 재실행"을 푸는 것이지 동시 쓰기 허용이 아니다.
// 모드로 가르지 않는다 — daemon.pid는 원래 모드를 공유하고, 드라이런 데몬도 같은 방식으로 쓴다.
//
// **자기 락을 먼저 쓰고 상대를 확인한다(write-then-check).** 반대로 하면 두 쪽이 "상대가
// 없다" 고 동시에 판단하는 창이 남는다 — 데몬도 같은 순서다(`daemon.mjs` 의 `acquireLock()`
// 다음에 `runningRolloverPid()`). `--preview` 는 저장하지 않으므로 락을 쓰지 않는다.
let releaseLock = null
if (!PREVIEW) {
  try {
    releaseLock = acquireRolloverLock()
  } catch (e) {
    // 다른 재배치가 이미 돌고 있다. 둘이 같은 파일을 쓰면 나중 것이 앞 것을 덮는다.
    process.stderr.write(`${e.message}${String.fromCharCode(10)}`)
    process.exit(1)
  }
}
const daemonPid = runningDaemonPid()
if (daemonPid) {
  releaseLock?.() // 우리가 물러난다 — 데몬이 이 락을 보고 기동을 포기하면 안 된다
  if (PREVIEW) {
    // 저장하지 않으므로 경합은 없다. 다만 데몬이 곧 값을 바꾸므로 미리보기가 실제와 어긋날 수 있다.
    process.stderr.write(`⚠️ 데몬(pid ${daemonPid}) 가동 중 — 미리보기 값이 실제 재배치와 달라질 수 있습니다.\n`)
  } else {
    process.stderr.write(
      `데몬이 가동 중입니다 (pid ${daemonPid}). 재배치는 데몬 종료 후 실행하세요.\n` +
        `계산만 보려면 --preview 를 붙이세요.\n`,
    )
    process.exit(1)
  }
}

const positionsData = readJSON(POSITIONS_FILE)
if (!positionsData?.positions?.length) {
  // 어느 파일을 봤는지 밝힌다 — 플래그를 잘못 줘서 빈 파일을 읽은 것과 진짜 무포지션이 구분된다.
  console.log(`보유 포지션 없음 — rollover 스킵 (${DRY_RUN ? '드라이런' : '실거래'}: ${POSITIONS_FILE})`)
  process.exit(0)
}

// ---------- 멱등성 가드 (하루 1회) ----------
//
// ★★ **이 스크립트는 멱등이 아니다.** 실행할 때마다 `holdingDays`가 +1이고, 그 값이
//    `holdingDays > 5 && pnlPct < 2` 조건으로 **익일 시초가 전량 청산(eodExit)** 을 예약한다.
//    두 번 돌면 보유 4일 포지션이 6일이 되어 팔리지 않아야 할 종목이 팔린다.
//
//    CLI 시절에는 명령을 두 번 타이핑해야 했지만, 단계 2.5 S5가 이 경로를 **원클릭**으로
//    만들었다 — 게다가 손절선 없는 포지션 경보가 exit≠0으로 나가면 화면이 "실패"로 보여
//    사용자가 다시 누르기 쉽다. 저장된 `rolledOverAt`을 읽어 같은 날 재실행을 막는다.
//    (그 필드는 지금까지 쓰기만 하고 읽는 곳이 없었다.)
//
//    `--force`는 의도적 재실행용이다. 날짜가 바뀌면 자동으로 풀린다.
const rolledOverAt = positionsData.rolledOverAt
if (!PREVIEW && !FORCE && rolledOverAt) {
  const p = kstParts(new Date(rolledOverAt))
  const t = kstParts()
  if (p.y === t.y && p.m === t.m && p.d === t.d) {
    process.stderr.write(
      `오늘 이미 재배치했다 (${rolledOverAt}). 다시 돌리면 holdingDays가 또 +1 되어\n` +
        `보유일 조건(>5일)이 앞당겨지고 익일 시초가 청산이 잘못 예약된다.\n` +
        `→ 계산만 보려면 --preview, 의도적 재실행이면 --force.\n`,
    )
    process.exit(1)
  }
}

const regime = readJSON(statePath('regime.json'))
if (!regime?.params) {
  process.stderr.write('state/regime.json 이 없거나 params 누락 — market-regime-analyst 먼저 실행\n')
  process.exit(1)
}
const params = regime.params

// params 객체가 있다고 끝이 아니다. 개별 키가 없으면 `undefined / 100` → NaN이 손절선까지
// 흘러가고, JSON.stringify가 이를 null로 저장한다. 그러면 risk.mjs의 `stopLoss?.price &&`가
// falsy로 건너뛰어 **손절 감시가 조용히 사라진다**(§6.1). 이 스크립트가 쓰는 키만 검증한다.
// 부호까지 본다. 숫자이기만 하면 통과시키면 stopLossPct가 양수일 때 손절선이 종가 **위**에
// 놓이고, 익일 첫 틱에 `price <= stopLoss.price`로 전량 시장가 청산된다 — CLAUDE.md 운영규칙 1이
// 경고하는 사고다. apply-plan.mjs가 진입 경로에 거는 불변식(pct<0, price<현재가)을 재배치
// 경로에도 똑같이 건다. 익절은 반대로 양수여야 평단 위에 놓인다.
const PARAM_RULES = {
  stopLossPct: { ok: (v) => Number.isFinite(v) && v < 0, want: '음수(예: -4)' },
  takeProfit1Pct: { ok: (v) => Number.isFinite(v) && v > 0, want: '양수(예: 6)' },
}
const badParams = Object.entries(PARAM_RULES)
  .filter(([k, r]) => !r.ok(params[k]))
  .map(([k, r]) => `${k}=${JSON.stringify(params[k])} (${r.want} 필요)`)
if (badParams.length) {
  process.stderr.write(
    `state/regime.json 의 params가 손절·익절 재계산에 쓸 수 없다:\n` +
      badParams.map((s) => `  - ${s}\n`).join('') +
      `현재 params: ${JSON.stringify(params)}\n` +
      `→ market-regime-analyst를 다시 실행해 국면 파라미터를 채운다(ARCHITECTURE §4.1).\n` +
      `  잘못된 값으로 재배치하면 손절선이 사라지거나 종가 위에 놓여 익일 즉시 청산된다.\n`,
  )
  process.exit(1)
}

// 층 2의 판정은 risk.mjs가 소유한다 — 손절·익절 계약을 한 곳에 두어야 판정(엔진)과
// 쓰기(재배치)가 어긋나지 않고, 순수 함수라 test-gate가 회귀로 잠글 수 있다.
const isValidStop = isValidStopPrice
const isValidTp = isValidTakeProfitPrice

// ④ §11 — 새틀라이트 라인의 원천은 **진입 당시 전략**이다(SystemDesign §5.2.1 의 rollover 축).
// ⚠️ 로드 실패는 exit 하지 않는다(§11.5). 여기서 멈추면 그날 손절선 재배치가 통째로 유실되고
//    전일 값이 그대로 남아 갭 대응이 불가능해진다 — 국면값 fallback 이 덜 위험하다.
const strategies = loadStrategies()
if (!strategies) {
  process.stderr.write(
    `⚠️ state/strategies.json 로드 실패 — 전 포지션을 국면값(층 2)으로 재배치한다 (④ §11.5)\n`,
  )
  // PREVIEW 에서는 마커를 쓰지 않는다 — 계산만 보는 실행이 그날의 경보 1회를 먹으면
  // 정작 저장하는 실행이 조용해진다.
  if (!PREVIEW) {
    await notifyBlock({
      title: '손절·익절선 재배치 — 전략 조회 실패',
      cause: '전략 기록을 읽지 못해 익일 손절·익절선을 국면 기본값으로 재배치했습니다.',
      guide: 'state/strategies.json 을 확인한 뒤 GUI 의 재배치 버튼으로 다시 실행하세요',
      marker: 'rollover-strategies-fail',
    })
  }
}

/**
 * 재배치에 쓸 손절·익절 파라미터의 원천 (④ §11.1 · §11.4 층 1·2).
 *
 * 층 1: `pos.strategy_key` 로 조회한 진입 당시 전략. 층 2: 국면값 fallback + 경고.
 * 층 3(계산 결과 검증)은 호출부의 `isValidStop`/`isValidTp` 가 그대로 소유한다.
 *
 * `trailingStopPct` 는 반환하지 않는다 — 재배치는 `pos.trailingStop` 을 스프레드할 뿐
 * 파라미터를 참조하지 않는다(소비자 0건).
 */
function rolloverParamsFor(pos, strategyMap) {
  const key = pos.strategy_key
  if (typeof key === 'string' && key.length > 0 && strategyMap?.[key]) {
    const p = strategyToParams(strategyMap[key])
    return { source: `strategy:${key}`, stopLossPct: p.stopLossPct, takeProfit1Pct: p.takeProfit1Pct }
  }
  // 옛 포지션(② 이전 · strategy_key 사람 문자열/null)·미러 이월에서 발생한다. 국면값은
  // ④ 이전 동작 그대로라 급변이 아니고, 이 포지션은 eodExit 나 손절로 자연 회수된다.
  process.stderr.write(
    `⚠️ ${pos.ticker} rollover: strategy_key=${JSON.stringify(key)} 조회 실패 — 국면값으로 fallback\n`,
  )
  return {
    // 층 2 로 상향이 발생하면 사용자는 "왜 손절선이 조여졌나" 를 추적할 수 있어야 한다(§11.4 P5).
    source: `regime-fallback:${regime.regime} · 진입 전략 미상`,
    stopLossPct: regime.params.stopLossPct,
    takeProfit1Pct: regime.params.takeProfit1Pct,
  }
}

// ---------------------------------------------------------------------------
// ⑤ S5 §6.3.2 — rollover 축의 청산선 파생 (**이 절이 rollover 축의 유일한 소유자다**)
//
// 계획 축(`build-plan`)과 세 가지가 다르다:
//   (1) 적용 층은 **L1·L2 만**이다. ⛔ L3·L4 는 적용하지 않는다 —
//       L3 로 기각하면 **어제의 더 느슨한 손절선이 남는다**(익절 메커니즘을 위해 손실 방어를
//       포기하는 것이라 운영규칙 2 와 반대다). L4 의 R:R 은 **진입 판단**이라 보유 포지션에
//       의미가 없다. 최종 방어는 아래 **상향만 허용** 게이트(④ 불변식 19)가 그대로 한다.
//   (2) 신선도는 **마지막 D봉의 `date`** 로 잰다. ⛔ `asOfDate` 는 **캔들 파일에 없는 필드**이고
//       (키는 `ticker`·`name`·`updatedAt`·`periods`), ⛔ `updatedAt` 은 *"언제 수집했나"* 이지
//       *"어느 날 봉까지 있나"* 가 아니다 — `fetch-candles.mjs` 의 skip 조건이 **전부 실패**라
//       D 만 실패한 부분 실패는 파일을 쓴다(`updatedAt` 갱신 + 옛 D봉 유지).
//   (3) ⛔ **자르지 않는다.** 저녁에 도는 이 스크립트는 마지막 봉이 **이미 익일 관점의 `t-1`** 이라
//       자르면 `t-2` 를 본다(CLAUDE.md 계약 ②). (2) 의 신선도 검사가 바로 그 전제를 보증한다.
// ---------------------------------------------------------------------------

/** 오늘(KST)의 `YYYYMMDD`. 캔들 봉의 `date` 형식과 맞춘다. */
function todayYmd() {
  return kstParts().isoDate.replaceAll('-', '')
}

/**
 * rollover 축 지표. ⛔ **배열을 자르지도 뒤집지도 않는다** (§6.3.2-(3)).
 * 값이 모자라면 각 함수가 `null` 을 내고, `deriveLines` 가 그 축을 조용히 건너뛴다.
 */
function rolloverIndicators(candles) {
  const closes = candles.map((c) => c.close)
  const bb = bollinger(closes, 20, 2)
  return {
    low10: low10(candles),
    sma5: sma(closes, 5),
    sma20: sma(closes, 20),
    bbMiddle: bb ? bb.middle : null,
    bbUpper: bb ? bb.upper : null,
  }
}

/**
 * 진입 당시 전략의 파생 후보. 캔들이 없거나 **오늘 것이 아니면 `{}`** 를 낸다(fail-safe).
 *
 * ⚠️ **정상적으로 stale 이 되는 날이 있다** — `--no-candles`·수집 실패·**데몬 생존일**
 *    (워크플로우 C 가 수집을 건너뛴다). **그날은 파생이 안 도는 것이 옳다.**
 *    ⛔ *"파생이 자주 안 돈다"* 를 이유로 이 검사를 느슨하게 만들지 마라 — 그러면 **며칠 전
 *    지표로 오늘의 손절선을 만든다.**
 */
function derivedCandidatesFor(pos) {
  const rule = strategyRules[pos.strategy_key]
  if (!rule?.deriveLines) return {}
  let json
  try {
    json = readJSON(candleFilePath(pos.ticker))
  } catch {
    json = null
  }
  const D = json?.periods?.D
  if (!Array.isArray(D) || D.length === 0) {
    process.stderr.write(`   ${pos.ticker} 캔들 없음 — 청산선 파생 건너뜀 (derived:none)\n`)
    return {}
  }
  const last = D[D.length - 1]?.date
  if (String(last) !== todayYmd()) {
    process.stderr.write(
      `   ${pos.ticker} 캔들이 오늘 것이 아니다 (마지막 봉 ${last ?? '없음'}, 오늘 ${todayYmd()}) — 청산선 파생 건너뜀 (derived:none)\n`,
    )
    return {}
  }
  // ⚠️ 봉 원소 불량(`null`·필드 결측)은 지표 계산에서 throw 한다 — 그 하나가 **그날 전
  //    포지션의 선 재배치를 유실시킨다.** 파일 부재와 같은 처리로 떨어뜨린다(§11.5 와 같은 축).
  //    ⛔ **`deriveLines` 는 try 밖이다** — 규칙 본문의 버그까지 삼키면 조용한 `{}` 가 된다.
  let ind
  try {
    ind = rolloverIndicators(D)
  } catch (e) {
    process.stderr.write(`   ${pos.ticker} 캔들 계산 실패 (${e.message}) — 청산선 파생 건너뜀 (derived:none)
`)
    return {}
  }
  return rule.deriveLines(ind) ?? {}
}

function rollover(pos, strategyMap) {
  const closingPrice = closeByPos.get(pos).price
  const pnlPct = ((closingPrice - pos.avgPrice) / pos.avgPrice) * 100
  const changes = []

  // 종가가 손절선 이하면 익일 시초가 청산 예약 (불변식 2)
  if (pos.stopLoss?.price && closingPrice <= pos.stopLoss.price) {
    return {
      ...pos,
      eodExit: { reason: 'STOP_BELOW_CLOSE', scheduledAt: 'NEXT_OPEN' },
      rolloverChanges: ['종가 <= 손절선 → 익일 시초가 청산 예약'],
    }
  }

  // 보유 5일 초과 & 수익 <+2% → 청산 예약
  //
  // ★ **코어(월간 트랙)는 이 룰에서 제외한다** (③ §8 · ② §11-D-0 · ⚠️ 리스크 로직).
  //   코어는 월 단위 보유가 목적이라 5일 룰을 그대로 두면 **월간 전략이 성립하지 않는다** —
  //   편성한 다음 주에 전량 청산된다. 손절선(-8%)·일일손실 청산은 그대로 살아 있으므로
  //   감시가 사라지는 것이 아니라 "시간 기반 강제 청산" 하나만 빠진다.
  //   `capitalBucket` 이 `null` 인 옛 포지션은 `null !== 'core'` → **룰이 그대로 적용된다**
  //   (② §6.2 — 옛 포지션은 새틀라이트로 취급).
  // ⑤ S5 §6.6 — 전략별 보유기간 상한(LW = 1 = 원전의 익일 시가 청산)을 **OR 로 얹는다.**
  //   ⛔ 위 `holdingDays > 5 && pnlPct < 2` 항을 지우거나 고치지 마라 — 동작 변경 금지다.
  //   ⚠️ **두 항의 기준이 다르다.** 기존 항은 **증가 전** 값을 쓰고(`:346` 이 나중에 +1 한다),
  //      신설 항은 **증가 후** 값을 쓴다 — 안 그러면 D+2 청산이 되어 원전(D+1 시가)보다
  //      하룻밤+하루가 더 노출된다(4회차 차단 2).
  //   ⚠️ **OR 전체가 `capitalBucket !== 'core'` 항 안쪽**이다. 아래 `:269` 코어 조기 return 은
  //      이 분기보다 **뒤**라 방어가 되지 않는다 — "선행 가드가 있으니 코어는 도달하지 않는다"
  //      는 모델을 만들지 마라(4회차 차단 1 이 정확히 그것이었다).
  //   ⚠️ `pendingOrder` 예외 — §8.2.1 이 미체결을 정상 경로로 인정했으므로 진입일 장후에 매수가
  //      미체결로 남는 일은 드물지 않다. 그 상태에서 예약하면 **익일 시초에 산 즉시 팔린다.**
  //      건너뛰어도 하루 늦어질 뿐이고, 체결되면 다음 rollover 가 다시 본다.
  const maxHold = strategyRules[pos.strategy_key]?.maxHoldingDays ?? null
  const holdingDaysAfter = (pos.holdingDays ?? 0) + 1
  const maxHoldDue = Number.isInteger(maxHold) && !pos.pendingOrder && holdingDaysAfter >= maxHold
  const staleDue = (pos.holdingDays ?? 0) > 5 && pnlPct < 2
  if (
    pos.capitalBucket !== 'core' &&
    (staleDue || maxHoldDue)
  ) {
    return {
      ...pos,
      // ⚠️ **두 조건이 동시에 참일 수 있다.** 그때 `reason` 과 `rolloverChanges` 가 갈리면
      //    사후 감사에서 사유가 어긋난다 — 한 변수로 판정해 둘이 항상 같은 축을 가리키게 한다.
      //    **기존 룰이 우선**이다(⑤ 가 만든 축이 아니라 먼저 있던 축이다).
      eodExit: {
        // `eodExitLabel` 이 모르는 값이면 일반 문구로 폴백하므로 새 값이 안전하다
        // (라벨은 `daemon.mjs` 가 1줄로 갖는다).
        reason: staleDue ? 'STALE_POSITION' : 'MAX_HOLDING_DAYS',
        scheduledAt: 'NEXT_OPEN',
      },
      rolloverChanges: [
        staleDue
          ? `보유 ${pos.holdingDays}일 & 수익 ${pnlPct.toFixed(2)}% → 익일 시초가 청산`
          : `보유 상한 ${maxHold}일 도달(익일 ${holdingDaysAfter}일차) → 익일 시초가 청산`,
      ],
    }
  }

  // ★ **코어의 라인은 rollover 가 건드리지 않는다** (③ §4.5.1 · ⚠️ 리스크 로직).
  //
  //   §4.5 가 코어의 청산 경로를 셋으로 못 박았다 — **㈎ 월간 리밸런싱(팩터) 탈락 ㈏ -8%
  //   손절선(바로 위 `STOP_BELOW_CLOSE` 분기) ㈐ 일일손실 청산.** 아래 patch 체인이 하는
  //   일(국면 손절% 재계산 · 본전 상향 · 트레일링 활성 · 익절선 재계산)은 전부 그 셋 밖의
  //   **네 번째 경로**다. 특히 본전 상향 뒤에는 평단 대비 -0.1% 되돌림 한 번에 청산되는데,
  //   대형주가 한 달 안에 +6% 갔다 진입가로 돌아오는 것은 정상 변동이다 — 월 단위 보유를
  //   위해 -8% 를 넓게 잡은 §4.5 의 취지가 이 분기 하나로 무효가 된다. 게다가 청산되면
  //   §7.3 게이트(그 달 1~5번째 거래일) 때문에 **그 달 안에 되살 수 없고**, 코어 예산이라
  //   새틀라이트가 쓰지도 못한다(② 예산 분리).
  //
  //   ⚠️ **위치가 규칙의 일부다.** 위 `STOP_BELOW_CLOSE` 분기 **뒤**여야 한다 — 앞에 두면
  //   코어의 -8% 손절선이 발화하지 않는다(G-M44 가 그 축을 잠근다).
  //   `capitalBucket` 이 null 인 옛 포지션은 걸리지 않는다 → 현행 룰 그대로(② §6.2).
  //
  //   ℹ️ **손절선이 비어 있는 코어도 여기서 채워 주지 않는다 — 의도된 결과다**(리뷰 2회차
  //   확인 항목). 가드 이전에는 `pnlPct >= 0` 분기가 국면값(-2.5~-4%)으로 채웠는데, 그것은
  //   §4.5 가 코어에 허용하지 않은 폭이다(-8% 아니면 채우지 않는 것이 맞다). 무감시로
  //   남지도 않는다 — 아래 `unarmed` 검사가 그 포지션을 잡아 경고 + exit 2 로 **시끄럽게**
  //   끝낸다. 조용히 틀린 값을 넣는 것보다 낫다.
  if (pos.capitalBucket === 'core') {
    return { ...pos, rolloverChanges: ['코어 — 라인 재배치 없음 (③ §4.5.1)'] }
  }

  // ④ §11.1 — 모듈 스코프의 국면 `params` 를 **지역 선언으로 가린다.** 아래 네 지점의 표현식은
  // 한 글자도 바뀌지 않는다. ⚠️ 모듈 스코프 쪽을 지우면 `PARAM_RULES` 검증이 `ReferenceError`
  // 로 죽어 그날 재배치가 통째로 유실된다(층 2 fallback 의 원천이기도 하다).
  const params = rolloverParamsFor(pos, strategyMap)

  const patch = {}

  if (pnlPct >= 6) {
    // 손절을 평단가(본전)로 상향
    const newStop = pos.avgPrice
    if (!isValidStop(newStop, closingPrice)) {
      changes.push(`⚠️ 손절 본전 상향 실패(avgPrice=${newStop}, 종가=${closingPrice}) — 기존 값 유지`)
    } else if (!pos.stopLoss?.price || newStop > pos.stopLoss.price) {
      patch.stopLoss = { price: floorToTick(newStop, pos.market), pct: 0, rolledOver: true }
      changes.push(`손절 ${pos.stopLoss?.price ?? '-'} → ${floorToTick(newStop, pos.market)} (본전 상향)`)
    }
    // 트레일링 활성화
    if (pos.trailingStop && !pos.trailingStop.active) {
      patch.trailingStop = { ...pos.trailingStop, active: true, peakPrice: closingPrice }
      changes.push('트레일링 활성')
    }
  } else if (pnlPct >= 0) {
    // 국면 손절% 재계산, 하향 금지
    //
    // ★ 코어 제외 조건(리뷰 차단 B3)은 **위 §4.5.1 선행 가드가 흡수한다** — 같은 규칙의
    //   소유자를 둘로 두지 않는다. 검산(78,500 진입 · 익일 종가 78,600 → 75,400 상향 =
    //   평단 대비 -3.95%)은 그대로 막힌다(G-M4b).
    const newStop = closingPrice * (1 + params.stopLossPct / 100)
    // 층 2: 계산이 어긋났으면 손절선을 건드리지 않는다. null을 쓰면 감시가 사라지므로
    // 기존 값(없으면 없는 대로)을 남기고 경고한다 — 잘못된 값보다 변경 없음이 안전하다.
    // 종가 위에 놓이면 익일 첫 틱에 전량 청산된다 — 값이 유한하다고 안전한 게 아니다.
    if (!isValidStop(newStop, closingPrice)) {
      changes.push(`⚠️ 손절 재계산 실패(${newStop}, 종가=${closingPrice}) — 기존 값 유지`)
    } else if (!pos.stopLoss?.price || newStop > pos.stopLoss.price) {
      patch.stopLoss = { price: floorToTick(newStop, pos.market), pct: params.stopLossPct, rolledOver: true }
      changes.push(`손절 ${pos.stopLoss?.price ?? '-'} → ${floorToTick(newStop, pos.market)} (${params.source})`)
    }
  } else if (pnlPct >= -2) {
    // 익절만 국면값으로 재계산 (아직 미체결 익절 단계만)
    if (pos.takeProfit?.[0] && !pos.takeProfit[0].filled) {
      const newTp1 = pos.avgPrice * (1 + params.takeProfit1Pct / 100)
      // 평단 아래면 다음 틱에 즉시 익절이 터진다.
      if (!isValidTp(newTp1, pos.avgPrice)) {
        changes.push(`⚠️ 익절1 재계산 실패(${newTp1}, 평단=${pos.avgPrice}) — 기존 값 유지`)
      } else {
        patch.takeProfit = pos.takeProfit.map((t, i) =>
          i === 0 ? { ...t, price: ceilToTick(newTp1, pos.market), pct: params.takeProfit1Pct, rolledOver: true } : t,
        )
        changes.push(`익절1 → ${ceilToTick(newTp1, pos.market)} (${params.source})`)
      }
    }
  } else {
    // 손실 -2% 이하: 1차 익절을 낮춰 탈출 우선 (평단 + 2%)
    if (pos.takeProfit?.[0] && !pos.takeProfit[0].filled) {
      const escapeTp = pos.avgPrice * 1.02
      // 현재 익절가보다 낮을 때만 조정 (임의로 올리지 않음)
      if (!isValidTp(escapeTp, pos.avgPrice)) {
        changes.push(`⚠️ 익절1 탈출가 계산 실패(${escapeTp}, 평단=${pos.avgPrice}) — 기존 값 유지`)
      } else if (escapeTp < pos.takeProfit[0].price) {
        patch.takeProfit = pos.takeProfit.map((t, i) =>
          i === 0 ? { ...t, price: ceilToTick(escapeTp, pos.market), pct: 2, rolledOver: true, escape: true } : t,
        )
        changes.push(`익절1 → ${ceilToTick(escapeTp, pos.market)} (탈출 우선, +2%)`)
      }
    }
  }

  // ⑤ S5 §6.3.2 — 파생 청산선 사영. **patch 체인 뒤**에 온다 — 위 네 분기를 0줄 고치고,
  //   그 산출물 위에 **더 엄격한 쪽만** 얹는다.
  //   손절: `max` 사영이지만 rollover 에서는 **상향만 허용 게이트(④ 불변식 19)가 그 역할**을 한다.
  //   익절: `min` 사영 — 더 낮은 쪽 = 더 빨리 실현. 뒤로 미는 방향은 구조적으로 불가능하다.
  //   ⛔ L3·L4 를 여기에 넣지 마라 (§6.3.2-(1)).
  const derived = derivedCandidatesFor(pos)

  if (Number.isFinite(derived.stopCandidate)) {
    const cand = floorToTick(derived.stopCandidate, pos.market)
    const cur = patch.stopLoss?.price ?? pos.stopLoss?.price
    // L2 — 종가 위 손절선은 익일 첫 틱 전량 청산이다. `isValidStop` 이 그 축을 이미 소유한다.
    if (!isValidStop(cand, closingPrice)) {
      changes.push(`⚠️ 손절 파생 기각(${cand}, 종가=${closingPrice}) — 기존 값 유지`)
    } else if (!cur || cand > cur) {
      patch.stopLoss = {
        ...(patch.stopLoss ?? pos.stopLoss ?? {}),
        price: cand,
        // 기존 4분기가 전부 pct 를 함께 갱신한다 — 파생만 빼면 price 와 pct 가 갈린다.
        pct: Number((((cand - pos.avgPrice) / pos.avgPrice) * 100).toFixed(2)),
        rolledOver: true,
      }
      changes.push(`손절 ${cur ?? '-'} → ${cand} (파생 · strategy:${pos.strategy_key})`)
    }
  }

  if (Number.isFinite(derived.tp1Candidate) && pos.takeProfit?.[0] && !pos.takeProfit[0].filled) {
    const cand = ceilToTick(derived.tp1Candidate, pos.market)
    const cur = patch.takeProfit?.[0]?.price ?? pos.takeProfit[0].price
    // L2 대칭 — 평단 아래 익절선은 다음 틱에 즉시 발동한다(기존 분기와 같은 기준을 쓴다).
    if (!isValidTp(cand, pos.avgPrice)) {
      changes.push(`⚠️ 익절1 파생 기각(${cand}, 평단=${pos.avgPrice}) — 기존 값 유지`)
    } else if (Number.isFinite(cur) && cand < cur) {
      const base = patch.takeProfit ?? pos.takeProfit
      patch.takeProfit = base.map((t, i) =>
        i === 0
          ? {
              ...t,
              price: cand,
              pct: Number((((cand - pos.avgPrice) / pos.avgPrice) * 100).toFixed(2)),
              rolledOver: true,
            }
          : t,
      )
      changes.push(`익절1 ${cur} → ${cand} (파생 · strategy:${pos.strategy_key})`)
    }
  }

  return { ...pos, ...patch, rolloverChanges: changes.length ? changes : ['변경 없음'] }
}

// 후보 `BR-2` R3 — 종가 원천 = 오늘 D봉 close(`closeOf`). 포지션마다 캔들 파일을 1회 읽어 판정을 고정하고
// `rollover()` 가 그 결과의 price 를 쓴다(판정과 경고가 같은 판독을 본다).
// `derivedCandidatesFor` 의 판독과 합치지 않는다 — 리스크 로직 diff 최소화(스펙 R3-1).
// ⛔ 경고만 한다 — 이걸 근거로 재배치를 건너뛰거나 exit code 를 바꾸지 마라(어제 손절선이 남는 쪽이 더 나쁘다).
// ⛔ pos.lastPrice·lastPriceAt 을 고쳐 쓰지 마라 — 데몬의 관측값·관측 시각 짝이다(Q3).
const closeByPos = new Map()
for (const p of positionsData.positions) {
  let candle = null
  try {
    candle = readJSON(candleFilePath(p.ticker))
  } catch {
    candle = null // 손상 = 부재와 같은 처리(derivedCandidatesFor 와 같은 축) — 관측값 + 경고로 간다
  }
  const c = closeOf(p, candle?.periods?.D ?? null, todayYmd(), candle?.updatedAt)
  closeByPos.set(p, c)
  if (c.source === 'OBSERVED') {
    const t = typeof p.lastPriceAt === 'string' ? Date.parse(p.lastPriceAt) : NaN
    const k = Number.isNaN(t) ? null : kstParts(new Date(t))
    const at = k ? `${k.isoDate} ${String(k.hh).padStart(2, '0')}:${String(k.mm).padStart(2, '0')} KST` : '없음'
    process.stderr.write(`⚠️ 종가 미검증 — 장중 관측값으로 재배치한다: ${p.ticker}(lastPriceAt ${at}) · ${CLOSE_REASON_KO[c.reason]}\n`)
  } else if (c.mismatch) {
    process.stderr.write(`ℹ️ 관측값 ≠ 종가 — 종가로 재배치한다: ${p.ticker} 관측 ${c.observed} · 종가 ${c.price}\n`)
  }
}

const now = new Date().toISOString()
const rolled = positionsData.positions.map((p) => ({
  ...rollover(p, strategies),
  holdingDays: (p.holdingDays ?? 0) + 1,
}))

// ---------- 후보 F — 무감시 포지션의 지속 시간 상한 (최대 1거래일) ----------
//
// 손절선이 없는 포지션은 가격이 얼마가 되든 자동 손절되지 않는다. 데몬은 경보만 하고 멈추므로
// (장중 임의 청산은 새 리스크다), 그대로 두면 무감시가 **무한정** 이어진다. 여기서 익일 시초가
// 청산을 예약해 상한을 건다 — 새 매도 경로를 만드는 것이 아니라 기존 `eodExit: NEXT_OPEN`
// 메커니즘을 그대로 쓴다.
//
// ⛔ `rollover()` 본문 안으로 옮기지 마라. 그 함수는 코어 조기 return·4분기·파생 사영을 가지고
//    있어, 안쪽에 넣으면 어느 분기에서 심어야 하는지가 분기마다 갈린다. 여기는 **네 분기와 코어
//    return 이 전부 끝난 뒤**라 판정 입력이 최종 상태 하나뿐이다.
// ⛔ 코어는 제외한다 (③ §4.5). 코어 청산 경로는 셋으로 못 박혀 있고, 한 번 팔면 §7.3 게이트
//    때문에 그 달 안에 되살 수 없으며 그 예산은 새틀라이트가 쓰지 못한다 — 오판정 1건의 대가가
//    한 달치 코어 트랙이다. 무감시 코어는 데이터 드리프트가 아니라 `core-monthly` 진입 경로의
//    회귀 신호이므로, 고칠 곳은 매도가 아니다. 아래 `unarmed` 경보(exit 2)로 계속 시끄럽게 남는다.
// ⛔ 이미 `eodExit` 이 있으면 덮어쓰지 마라 — 사유가 바뀌면 사후 감사가 어긋난다.
// ⚠️ `capitalBucket` 이 null·undefined 인 옛 포지션은 **대상이다**(② §6.2 새틀라이트 취급).
// 멱등: 재실행 시 대상은 이미 `eodExit` 을 가져 제외된다. `holdingDays` 는 읽지도 쓰지도 않는다.
// --preview 에서도 심는다(메모리에서만) — 미리보기는 "저장하면 무슨 일이 일어나는가" 를 보여야 한다.
const reserved = []
for (let i = 0; i < rolled.length; i++) {
  const p = rolled[i]
  if (p.eodExit || isStopLossArmed(p) || p.capitalBucket === 'core') continue
  rolled[i] = { ...p, eodExit: { reason: 'UNARMED_STOPLOSS', scheduledAt: 'NEXT_OPEN' } }
  reserved.push(rolled[i])
}

// ---------- 후보 CA — 월간 보유 리밸런싱 탈락 예약 (③ §4.5 ㈎) ----------
//
// 새 팩터 스냅샷 상위에서 빠진 월간 보유를 기존 `eodExit: NEXT_OPEN` 메커니즘으로 익일 시가에 전량 매도한다
// (⑤ 판정 ② — 새 매도 경로·새 REASON 없음 · 데몬이 EOD_LIQUIDATE 로 판다).
// ⛔ `rollover()` 안쪽·앞쪽으로 옮기지 마라 — 앞에 두면 같은 종목의 `STOP_BELOW_CLOSE`(손절) 예약을 덮는다.
// ⛔ 위 F 패스 루프에 합치지 마라 — F 는 코어 제외가 규칙이다(F 조항).
// ⛔ 이미 `eodExit` 이 있으면 덮지 않는다(사후 감사 · F 와 같은 규칙) · `pendingOrder` 는 보지 않는다(데몬
//    `hasPendingOrder` 가드가 pending 해소 뒤 발동시킨다) · 손절선 유무와 무관하다(매도 방향이라 보수적이다).
// 판정은 `coreRebalanceVerdict` 한 벌(편성 보류 게이트와 같은 함수) · 세대 비교는 `factorGenCmp` 하나.
// 스냅샷은 시장 사실이라 드라이런·실거래가 같은 파일을 읽고, 쓰는 것은 자기 파티션 파일뿐이다.
// 멱등: 하루 1회는 위 `rolledOverAt` 가드 · 재실행해도 이미 `eodExit` 보유라 늘지 않는다 · 매도가 만료·거부로
// 남으면 다음 장후에 다시 예약된다(복구 경로).
let factorSnap = null
try {
  factorSnap = readJSON(factorsLatestPath())
} catch (e) {
  process.stderr.write(`⚠️ 팩터 스냅샷 판독 실패 — 월간 보유 탈락 판정을 건너뛴다: ${e.message}
`)
}
const rebalanceOut = []
const coreGenUnknown = []
if (!factorSnap) {
  console.log('팩터 스냅샷 없음 — 월간 보유 탈락 판정 건너뜀')
} else {
  for (let i = 0; i < rolled.length; i++) {
    const p = rolled[i]
    const v = coreRebalanceVerdict(p, factorSnap)
    if (v === 'UNKNOWN') {
      coreGenUnknown.push(p)
      continue
    }
    if (p.eodExit || v !== 'OUT') continue
    rolled[i] = { ...p, eodExit: { reason: 'CORE_REBALANCE_OUT', scheduledAt: 'NEXT_OPEN' } }
    rebalanceOut.push(rolled[i])
  }
}

// ---------- 후보 Y-2 — 월간 보유 국면 배율 축소 예약 (③ §9) ----------
//
// 국면 배율 <1 이 N 거래일 연속이고 월간 보유 노출이 상한×1.2 를 넘으면 팩터 하위부터 종목 단위로 기존
// `eodExit: NEXT_OPEN` 에 예약한다(새 매도 경로·새 REASON 없음 · 데몬이 EOD_LIQUIDATE 로 판다).
// ⛔ CA 패스 **뒤**다 — 앞이면 CA 탈락 종목(스냅샷 밖 = 순위 null)을 축소가 먼저 집어 사유가 바뀐다.
// ⛔ `rollover()` 안쪽·앞쪽·F·CA 루프에 합치지 마라 · ⛔ 데몬 tick 으로 옮기지 마라(판정은 하루 1회 · 여기 1곳).
// ⚠️ 날짜는 `kstParts().isoDate`(YYYY-MM-DD) — 이 파일의 YYYYMMDD 헬퍼를 쓰면 계획·1단계 파일을 영원히 못 찾는다(E1).
// 멱등: 상태 기반 · 새 기록 0. `--force` 재실행은 예약분이 eodExit 보유라 노출에서 빠져 UNDER_BAND 가 된다.
// 계획·1단계 파일·스냅샷은 파티션이 없는 공유 파일이고, 쓰는 것은 자기 파티션 포지션 파일뿐이다.
const shrinkToday = kstParts().isoDate
let shrinkPlanDoc = null
try {
  shrinkPlanDoc = readJSON(statePath(`plan-${shrinkToday}.json`))
} catch (e) {
  process.stderr.write(`⚠️ 오늘 계획 판독 실패 — 월간 보유 축소 판정을 건너뛴다: ${e.message}
`)
}
// 판독 예외·JSON 손상은 null(= 그날 미지)로 접는다 — 손상이 축소를 켜지 않는다.
const readStage1Safe = (d) => {
  try {
    return readJSON(statePath(`premarket-stage1-${d}.json`))
  } catch {
    return null
  }
}
const shrinkStreak = regimeShrinkStreak({
  today: shrinkToday,
  planRegime: shrinkPlanDoc?.regime,
  n: SHRINK_STREAK_DAYS,
  readStage1: readStage1Safe,
})
const shrink = coreShrinkPlan({ positions: rolled, capitalPlan: shrinkPlanDoc?.capitalPlan, snap: factorSnap, streak: shrinkStreak })
const shrinkReserved = []
// exit 2 사유(㈑) — 팔았을 수도 있는 날인데 판정할 수 없었다.
const shrinkBlocked = shrink.status === 'HISTORY_UNKNOWN' || shrink.status === 'UNKNOWN_PRICE'
if (shrink.status === 'RESERVE') {
  for (let i = 0; i < rolled.length; i++) {
    const p = rolled[i]
    if (!shrink.targets.includes(p)) continue
    if (p.eodExit) continue // 방어 — coreShrinkPlan 이 이미 뺐다(사유를 덮지 않는다)
    rolled[i] = { ...p, eodExit: { reason: 'CORE_REGIME_SHRINK', scheduledAt: 'NEXT_OPEN' } }
    shrinkReserved.push(rolled[i])
  }
} else if (shrink.status === 'HISTORY_UNKNOWN') {
  process.stderr.write(
    `⚠️ 국면 이력 미지(${shrink.streak?.missing ?? '날짜 미상'}) — 배율 <1 · 노출이 밴드를 넘었지만 ${SHRINK_STREAK_DAYS}거래일 연속을 확인할 수 없어 축소하지 않았다
`,
  )
} else if (shrink.status === 'UNKNOWN_PRICE') {
  process.stderr.write(
    `⚠️ 시세(lastPrice)를 모르는 월간 보유 — 축소 판정을 하지 않았다: ${shrink.tickers.join(', ')}
`,
  )
} else if (shrink.status === 'NOT_PERSISTENT') {
  // ⛔ 텔레그램 금지 — DOWNTREND 첫날마다 울린다.
  console.log(`배율 <1 · 노출 초과지만 연속 ${shrink.streak?.days ?? 0}/${SHRINK_STREAK_DAYS}거래일 — 축소 보류`)
} else {
  console.log(`월간 보유 국면 축소 판정: ${shrink.status} — 예약 없음`)
}

const summary = rolled.map((p) => ({
  ticker: p.ticker,
  name: p.name,
  changes: p.rolloverChanges,
  stopLoss: p.stopLoss?.price,
  tp1: p.takeProfit?.[0]?.price,
  eodExit: p.eodExit ?? null,
}))

console.log('재배치 결과:')
for (const s of summary) {
  console.log(`  [${s.ticker}] ${s.name ?? ''}`)
  for (const c of s.changes) console.log(`    - ${c}`)
  console.log(`    현재 손절 ${s.stopLoss ?? '-'} / 익절1 ${s.tp1 ?? '-'}${s.eodExit ? ` / eodExit=${s.eodExit.reason}` : ''}`)
}

if (PREVIEW) {
  console.log('\n--preview: 저장하지 않음')
  process.exit(0)
}

// 층 2가 손절선 설정을 건너뛴 포지션은 무감시로 남는다. 그대로 exit 0으로 끝내면
// 원 결함("NaN 출력 후 ✅ 재배치 완료")과 같은 형태의 조용한 실패다 — 운영자도 자동화도
// 성공으로 읽는다. eodExit이 예약된 포지션은 익일 시초가에 청산되므로 제외한다.
// 후보 F 이후 여기 남는 것은 **무감시 코어뿐**이다(위 예약 패스가 새틀라이트를 흡수한다).
const unarmed = rolled.filter((p) => !p.eodExit && !isStopLossArmed(p))

// 저장 (rolloverChanges 필드는 저장하지 않음 — 요약용)
const cleaned = rolled.map(({ rolloverChanges, ...rest }) => rest)
writeJSON(POSITIONS_FILE, {
  updatedAt: now,
  rolledOverAt: now,
  positions: cleaned,
})
// **어느 파일에 썼는지 밝힌다** (단계 2.5 S5). 포지션 0건일 때만 경로를 찍고 있었는데,
// 설치본에서는 코드 루트와 데이터 루트가 갈라져 `STOCK_ROOT`를 빠뜨리면 **엉뚱한 루트의
// state/를 재배치하고도 성공으로 끝난다.** 정상 실행에서도 보여야 사용자가 알아챈다.
console.log(
  `\n✅ ${cleaned.length}개 포지션 재배치 완료 → ${DRY_RUN ? '드라이런' : '실거래'}\n   ${POSITIONS_FILE}`,
)

// 후보 F — 예약 목록은 기존 무감시 경보와 같은 형식으로 찍는다(운영자가 한 눈에 비교한다).
// PREVIEW 는 위에서 이미 exit 0 으로 나갔으므로 여기는 저장한 실행뿐이다 — 마커 가드와 같은 이유로
// 미리보기가 그날의 알림 1회를 먹으면 정작 저장하는 실행이 조용해진다.
if (reserved.length) {
  process.stderr.write(
    `\n⏳ 손절선 미확정 ${reserved.length}건 — 익일 시초가 청산을 예약했다:\n` +
      reserved.map((p) => `  - ${p.ticker} ${p.name ?? ''} (손절선: ${JSON.stringify(p.stopLoss ?? null)})\n`).join('') +
      `→ 손절선을 확정하면 이 예약은 자동으로 무효가 된다(팔지 않는다). 그대로 두면 익일 시초가에 전량 매도한다.\n`,
  )
  await notifyBlock({
    title: `손절선 미확정 ${reserved.length}건 — 익일 시초가 청산 예약`,
    cause: reserved.map((p) => `${p.name ?? p.ticker}(${p.ticker}) ${p.qty}주`).join(', '),
    guide:
      '손절선을 확정하면 예약은 자동으로 무효가 됩니다(다시 비우면 예약이 되살아납니다). ' +
      '그대로 두면 익일 시초가에 전량 시장가 매도합니다.',
    marker: 'rollover-unarmed-exit',
    head: '⚠️', // 후보 BK Q5 — 차단이 아니라 예약 통지다(마커·하루 1회 규약 무변경)
  })
}

// 후보 CA — 탈락 예약 알림(정상 운영 · exit code 무영향). 미리보기는 위에서 이미 나갔다(알림 없음).
// 알림 실패가 저장을 막지 않는다 — 저장은 위에서 끝났고 `notifyBlock` 은 best-effort 다.
if (rebalanceOut.length) {
  const gen = `${factorSnap.monthKey} · ${factorSnap.coreScoring?.asOfDate}`
  console.log(
    `
🔵 월간 보유 리밸런싱 탈락 ${rebalanceOut.length}건 — 익일 시초가 매도 예약 (스냅샷 ${gen}):
` +
      rebalanceOut.map((p) => `  - ${p.ticker} ${p.name ?? ''} ${p.qty}주
`).join(''),
  )
  await notifyBlock({
    // 후보 BK — 모드 표기(테스트)는 제목 끝이 아니라 꼬리 줄이다(제목 끝이면 30자를 넘겨 하필 그 표기가 접힌다).
    title: `월간 보유 탈락 ${rebalanceOut.length}건 — 익일 시초가 매도 예약`,
    cause: rebalanceOut.map((p) => `${p.name ?? p.ticker}(${p.ticker}) ${p.qty}주`).join(', '),
    guide:
      `새 팩터 스냅샷(${gen})의 상위 종목에서 빠진 리밸런싱 탈락입니다. 익일 첫 정규장 감시 주기에 전량 시장가 매도합니다.` +
      (DRY_RUN ? '\n\n테스트' : ''),
    head: '⚠️', // 후보 BK Q5 — 예약 통지
    // 파티션별 마커 — 같은 날 드라이런이 먼저 돌아도 실거래 예약 알림이 생략되지 않는다(CA 리뷰 권고).
    marker: `rollover-core-rebalance-out${DRY_RUN ? '-dryrun' : ''}`,
  })
}

// 후보 Y-2 — 축소 예약 알림·계측(정상 운영 · exit code 무영향). 저장 뒤라 크래시가 거짓 알림·기록을 남기지 않는다.
if (shrinkReserved.length) {
  const krw = (v) => Math.round(v).toLocaleString('ko-KR')
  const regimeName = shrinkPlanDoc?.regime
  const mult = shrinkPlanDoc?.capitalPlan?.regimeMultiplier
  console.log(
    `
🔵 월간 보유 국면 축소 ${shrinkReserved.length}건 — 익일 시초가 매도 예약 (노출 ${krw(shrink.exposureKRW)}원 · 상한 ${krw(shrink.capKRW)}원):
` +
      shrinkReserved.map((p) => `  - ${p.ticker} ${p.name ?? ''} ${p.qty}주
`).join(''),
  )
  await notifyBlock({
    title: `월간 보유 축소 ${shrinkReserved.length}건 — 익일 시초가 매도 예약`, // 모드 표기는 꼬리 줄(위 탈락 알림과 같은 이유)
    head: '⚠️', // 후보 BK Q5 — 예약 통지
    cause: shrinkReserved.map((p) => `${p.name ?? p.ticker}(${p.ticker}) ${p.qty}주`).join(', '),
    guide:
      `${REGIME_KO[regimeName] ?? regimeName}(배율 ${mult})이 ${SHRINK_STREAK_DAYS}거래일 연속입니다. 월간 보유 노출 ${krw(shrink.exposureKRW)}원이 ` +
      `상한 ${krw(shrink.capKRW)}원의 ${SHRINK_TRIGGER_RATIO}배를 넘어 팩터 하위 종목부터 상한까지 정리합니다. ` +
      '익일 첫 정규장 감시 주기에 전량 시장가 매도합니다. 국면이 회복돼도 예약은 그대로 발동합니다.' +
      (DRY_RUN ? '\n\n테스트' : ''),
    marker: `rollover-core-shrink${DRY_RUN ? '-dryrun' : ''}`,
  })
  // ③ §9.2 계측 — **장후 예약 기록**이고 krw 는 종가 추정치다(매도가 만료돼 재예약되면 행이 하나 더 생긴다 · 과대 쪽 오차 수용).
  // 드라이런은 기록하지 않는다(로그는 파티션이 없다). 실패는 appendMonthlyTrackLog 가 삼킨다.
  if (!DRY_RUN) {
    for (const p of shrinkReserved) {
      appendMonthlyTrackLog({
        kind: 'trade',
        trade: { ticker: p.ticker, side: 'SELL', qty: p.qty, krw: p.qty * p.lastPrice, reason: 'CORE_REGIME_SHRINK' },
      })
    }
  }
}

// 세대(`coreGen`)를 모르는 월간 보유 — 팔지 않는다(탈락인지 판정할 수 없다). 시끄럽게 남긴다(exit 2).
// 원인은 옛 빌드 데몬이 산 포지션(coreGen 미기록)이거나 손편집이다.
if (coreGenUnknown.length) {
  process.stderr.write(
    `
⚠️ 세대(coreGen)를 모르는 월간 보유 ${coreGenUnknown.length}건 — 리밸런싱 탈락 여부를 판정하지 못해 예약하지 않았다:
` +
      coreGenUnknown.map((p) => `  - ${p.ticker} ${p.name ?? ''} (coreGen: ${JSON.stringify(p.coreGen ?? null)})
`).join('') +
      `→ 이 종목은 손절(−8%)·일일 손실 청산 전까지 팔리지 않는다. 포지션의 coreGen 을 확인한다.
`,
  )
}

if (unarmed.length) {
  process.stderr.write(
    `\n🚨 손절선 없이 남은 포지션 ${unarmed.length}건 — 이 종목들은 손절이 발동하지 않는다:\n` +
      unarmed.map((p) => `  - ${p.ticker} ${p.name ?? ''} (손절선: ${JSON.stringify(p.stopLoss ?? null)})\n`).join('') +
      `→ state/regime.json 파라미터를 확인하고 손절선을 직접 설정하거나 trade-strategist를 호출한다.\n` +
      `  (재배치 자체는 저장됐다. 데몬도 기동 시 같은 종목을 경보한다.)\n` +
      `  ⚠️ 코어는 시간 제한(익일 시초가 청산) 대상이 아니다 — 진입 경로(core-monthly)를 확인한다.\n`,
  )
}

if (reserved.length || unarmed.length || coreGenUnknown.length || shrinkBlocked) {
  // ★ **exit 1이 아니라 2다.** 1로 나가면 호출부(단계 2.5 S5의 GUI)가 "재배치 실패"로 접고,
  //   사용자는 저장이 안 된 줄 알고 **다시 누른다** — 그러면 위 멱등성 가드가 막아 주긴 하지만
  //   그 전에는 holdingDays가 또 올라갔다. "저장은 됐고 경보가 있다"는 세 번째 상태이므로
  //   코드도 세 번째 값이어야 한다. 0=정상 · 1=실패(저장 안 됨) · 2=저장됨+경보.
  //   후보 F 로 **의미가 넓어졌다**: 2 = 저장됨 + 손절 감시 경보(㈎ 예약을 걸었다 ㈏ 무감시가
  //   남았다=코어). 둘 다 "저장은 됐고 사람이 볼 것이 있다" 는 같은 상태다.
  //   후보 CA — ㈐ 세대를 모르는 월간 보유도 같은 상태다(탈락 예약 자체는 정상 운영이라 여기 없다).
  //   후보 Y-2 — ㈑ 노출이 밴드를 넘었는데 시세·국면 이력을 몰라 축소를 판정하지 못했다(축소 예약은 정상 운영).
  process.exit(2)
}
