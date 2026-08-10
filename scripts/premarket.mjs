#!/usr/bin/env node
/**
 * 장전 브리핑 오케스트레이터 (docs/WORK-2026-08-06-rule-based-premarket.md §1·§3·§4)
 *
 * 워크플로우 A를 순차 실행한다:
 *   market-indicators → decide-regime → screen-candidates → build-plan → apply-plan → 카톡 1건
 *
 * **GUI가 spawn하는 프로세스는 이것 하나다**(§1 A-5′). 단계 분기를 GUI가 판단하면 "DOWNTREND면
 * 건너뛴다" 같은 규칙이 TypeScript와 Node 양쪽에 생겨 조용히 갈라진다.
 *
 * **주문 API를 부르지 않는다**(§3.1 `order:`). 이 파이프라인은 시세·잔고 조회 전용이고,
 * 주문을 낼 수 있는 프로세스(데몬)는 사용자가 버튼을 눌러야만 뜬다 — 그 경계가 인간 관문이다.
 *
 * 실패는 전부 "그날 신규 진입 0"으로 수렴한다(§4). 어느 단계든 exit≠0이면 그 자리에서 멈추고
 * 실패 단계를 카톡으로 알린 뒤 exit 1. **자동 재시도는 없다** — 재시도는 예측 불가능한 시각에
 * 계획을 만든다(§3.2). 사용자가 버튼으로 다시 돌린다.
 *
 * 사용: node --env-file=.env scripts/premarket.mjs
 */

import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { kstParts } from '../engine/calendar.mjs'
import { sendText } from '../engine/notify/kakao.mjs'
import { REPO_ROOT } from '../engine/paths.mjs'
import { readJSON, statePath } from '../engine/state.mjs'

/** GUI(`gui/main/premarket.ts`)가 stdout에서 이 접두어가 붙은 마지막 줄을 결과로 읽는다. */
const RESULT_MARKER = 'PREMARKET_RESULT'

/**
 * 단계 사이 간격. rate limiter(`engine/kis/limiter.mjs`)는 **프로세스 스코프**라 프로세스
 * 경계에는 간격이 없다 — 앞 단계의 마지막 호출과 다음 단계의 첫 호출이 같은 1초에 겹치면
 * EGW00201(초당 거래건수 초과)이 나고, 그 종목 하나가 계획에서 통째로 빠진다.
 * 기본 한도 0.8건/초(=1,250ms)에 여유를 둔 값이다.
 */
const STAGE_GAP_MS = 1500
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * 가동 중인 데몬의 pid. 없으면 0.
 *
 * **이 가드가 GUI가 아니라 여기 있는 이유:** 데몬은 틱마다 `plan-*.json`·`regime.json`을 다시
 * 읽는다. 가동 중에 갈아치우면 **장중에 진입 판정과 손절폭이 바뀐다.** GUI(`premarket.ts`)에도
 * 같은 검사가 있지만, 그것만으로는 `node scripts/premarket.mjs` 한 줄이 규칙을 통째로
 * 우회한다 — 파일을 쓰는 쪽이 스스로를 지켜야 한다.
 *
 * `EPERM`은 "다른 사용자 소유로 **존재함**"이므로 살아 있는 것이다. `ESRCH`만 stale로 본다.
 */
function runningDaemonPid() {
  const pidFile = statePath('daemon.pid')
  if (!existsSync(pidFile)) return 0
  const pid = Number(String(readFileSync(pidFile, 'utf8')).trim())
  if (!Number.isInteger(pid) || pid <= 0) return 0
  try {
    process.kill(pid, 0) // 존재 확인만 (신호 X)
    return pid
  } catch (e) {
    return e?.code === 'EPERM' ? pid : 0
  }
}

/** 실패 지점을 카톡·GUI에 그대로 싣기 위해 단계명을 예외에 붙인다. */
function fail(stage, detail) {
  const e = new Error(detail)
  e.stage = stage
  throw e
}

/**
 * 하위 스크립트 1개를 동기 실행한다.
 *
 * `--env-file`로 부모에 로드된 KIS·카카오 자격증명은 `process.env`에 있고 자식이 그대로
 * 상속한다(GUI가 넣는 `ELECTRON_RUN_AS_NODE`도 함께). 그래서 자식에 `--env-file`을 다시
 * 붙이지 않는다 — 붙이면 GUI 실행 시 경로가 두 벌이 된다.
 *
 * stderr는 흘려보낸다(`inherit`): GUI가 파이프로 받아 실패 사유를 화면에 싣는다.
 */
function runStage(stage, script, args, { capture = false } = {}) {
  process.stderr.write(`\n▶ ${stage} — ${script} ${args.join(' ')}\n`)
  const r = spawnSync(process.execPath, [join(REPO_ROOT, 'scripts', script), ...args], {
    cwd: REPO_ROOT,
    stdio: ['ignore', capture ? 'pipe' : 'inherit', 'inherit'],
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  })
  if (r.error) fail(stage, `실행 실패: ${r.error.message}`)
  if (r.status !== 0) {
    fail(stage, `종료 코드 ${r.status ?? 'null'}${r.signal ? ` (신호 ${r.signal})` : ''}`)
  }
  return r.stdout ?? ''
}

/** 하위 스크립트의 stdout도 외부 입력으로 다룬다 — 깨진 출력을 다음 단계로 넘기지 않는다. */
function parseStdout(stage, text) {
  let j
  try {
    j = JSON.parse(text)
  } catch (e) {
    fail(stage, `출력 JSON 파싱 실패: ${e.message}`)
  }
  if (!j || typeof j !== 'object') fail(stage, '출력이 JSON 객체가 아니다')
  return j
}

function emitResult(obj) {
  process.stdout.write(`${RESULT_MARKER} ${JSON.stringify(obj)}\n`)
}

/** 카톡은 best-effort다 — 전송 실패가 계획 결과를 바꾸지 않는다(§7 부수 규칙). */
async function notify(lines) {
  try {
    const r = await sendText(lines.filter((l) => l !== null).join('\n'))
    if (!r.ok) {
      process.stderr.write(
        `[premarket] 카톡 전송 실패: ${r.reason ?? r.error ?? r.status ?? '알 수 없음'}\n`,
      )
    }
  } catch (e) {
    process.stderr.write(`[premarket] 카톡 전송 예외: ${e.message}\n`)
  }
}

async function main() {
  const today = kstParts().isoDate
  // 중간 산출물은 state/가 아니라 임시 디렉터리에 둔다. 상태가 아니라 파이프의 이음매다.
  const tmp = mkdtempSync(join(tmpdir(), 'premarket-'))
  let regime = null
  try {
    // 0) 어떤 파일도 건드리기 전에 데몬부터 확인한다. 뒤에 두면 앞 단계가 이미
    //    regime.json을 갈아치운 뒤가 된다.
    const livePid = runningDaemonPid()
    if (livePid) {
      fail('사전 점검', `데몬이 가동 중이다 (pid ${livePid}). 정지한 뒤 다시 실행하십시오.`)
    }

    // 1) 지표 → 국면. 지표가 부족하거나 오늘 것이 아니면 decide-regime이 exit 1이고
    //    기존 regime.json을 건드리지 않는다(§4 첫 행).
    const indicators = runStage('시장 지표', 'market-indicators.mjs', [], { capture: true })
    parseStdout('시장 지표', indicators)
    const indPath = join(tmp, 'indicators.json')
    writeFileSync(indPath, indicators)
    await sleep(STAGE_GAP_MS)

    runStage('국면 판정', 'decide-regime.mjs', ['--indicators', indPath])

    const regimeData = readJSON(statePath('regime.json'))
    if (!regimeData || regimeData.asOfDate !== today || typeof regimeData.regime !== 'string') {
      fail('국면 판정', `regime.json이 오늘 판정이 아니다 (asOfDate=${regimeData?.asOfDate ?? '없음'})`)
    }
    regime = regimeData.regime
    await sleep(STAGE_GAP_MS)

    // 2) 후보. DOWNTREND면 screen-candidates가 KIS 호출 0건으로 빈 리스트를 낸다 —
    //    "DOWNTREND면 건너뛴다"를 여기서 다시 판정하지 않는 이유다(규칙 두 벌 금지).
    const candidates = runStage('종목 선발', 'screen-candidates.mjs', ['--regime', regime], {
      capture: true,
    })
    parseStdout('종목 선발', candidates)
    const candPath = join(tmp, 'candidates.json')
    writeFileSync(candPath, candidates)
    await sleep(STAGE_GAP_MS)

    // 3) 초안. 후보 0건·신규진입 금지 국면에도 빈 계획을 만든다(§2.1 규칙 2 — 데몬이
    //    baseEquity 산출에 쓴다).
    runStage('계획 초안', 'build-plan.mjs', ['--candidates', candPath])

    // 후보가 있었는데 **하나도 남지 않았다면** 정상이 아니다. 게이트가 제 일을 한 것일 수도,
    // 08:30 동시호가 시세가 전부 이상치로 잡힌 것일 수도 있는데(§8-6) 산출물은 똑같이 빈
    // 계획이다. 성공으로 접으면 카톡에 "완료 · 후보 0종목"만 뜨고 원인은 stderr에 묻힌다.
    // inputs === 0(DOWNTREND 등 애초에 후보 없음)은 정상이므로 통과시킨다 — 이때의 빈 계획은
    // 데몬이 baseEquity 산출에 쓴다(§2.1 규칙 2).
    const draft = readJSON(statePath(`plan-draft-${today}.json`))
    const screening = draft?.screening ?? null
    if (screening && screening.inputs > 0 && screening.accepted === 0) {
      fail(
        '계획 초안',
        `후보 ${screening.inputs}종목이 전부 제외됐다 (제외 ${screening.skipped}건). ` +
          `제외 사유는 위 stderr의 "제외:" 줄을 확인하십시오.`,
      )
    }
    await sleep(STAGE_GAP_MS)

    // 4) 검증 게이트. 초안이 state/plan-*.json이 되는 유일한 경로다.
    runStage('계획 검증', 'apply-plan.mjs', [statePath(`plan-draft-${today}.json`)])

    const plan = readJSON(statePath(`plan-${today}.json`))
    if (!plan || !Array.isArray(plan.candidates)) {
      fail('계획 검증', `계획 파일을 읽지 못했다: ${statePath(`plan-${today}.json`)}`)
    }
    const totalBudgetKRW = plan.candidates.reduce((s, c) => s + (Number(c.budgetKRW) || 0), 0)

    // 카톡에는 국면·후보 수·총 예산만 싣는다. 예수금(cashKRW)·계좌번호는 싣지 않는다(`secret:`).
    await notify([
      `📋 장전 브리핑 완료 — ${today}`,
      ``,
      `국면: ${regime}${regimeData.params?.allowNewEntry === true ? '' : ' (신규 진입 금지)'}`,
      `후보: ${plan.candidates.length}종목${screening?.skipped ? ` (제외 ${screening.skipped}건)` : ''}`,
      `총 예산: ${totalBudgetKRW.toLocaleString('ko-KR')}원`,
      ``,
      `데몬은 자동으로 뜨지 않습니다 — 계획을 확인하고 직접 기동하십시오.`,
      ``,
      `※ 정보 제공 목적이며 투자 자문이 아닙니다.`,
    ])

    emitResult({
      ok: true,
      stage: '완료',
      regime,
      candidateCount: plan.candidates.length,
      // 채택 0건이 정상인 날(DOWNTREND)과 아닌 날을 화면에서도 가를 수 있게 함께 싣는다.
      skippedCount: screening?.skipped ?? 0,
      totalBudgetKRW,
    })
    console.log(
      `\n✅ 장전 브리핑 완료 — 국면 ${regime} · 후보 ${plan.candidates.length}종목 · ` +
        `총 예산 ${totalBudgetKRW.toLocaleString('ko-KR')}원`,
    )
  } catch (e) {
    const stage = e.stage ?? '알 수 없음'
    // 조용한 실패가 "오늘은 후보가 없었나 보다"로 읽히면 안 된다(§3.1).
    await notify([
      `⚠️ 장전 브리핑 실패 — 단계: ${stage}`,
      ``,
      `사유: ${e.message}`,
      regime ? `국면: ${regime}` : null,
      ``,
      `오늘 계획은 만들어지지 않았습니다(신규 진입 0). 보유 종목 손절 감시는 영향받지 않습니다.`,
      ``,
      `※ 정보 제공 목적이며 투자 자문이 아닙니다.`,
    ])
    emitResult({ ok: false, stage, regime, reason: e.message })
    process.stderr.write(`\n❌ 장전 브리핑 실패 (${stage}): ${e.message}\n`)
    process.exitCode = 1
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}

main().catch((e) => {
  // main은 스스로 실패를 처리한다. 여기 오는 것은 카톡·정리 단계의 예외뿐이다.
  process.stderr.write(`[premarket] ${e.message}\n`)
  process.exit(1)
})
