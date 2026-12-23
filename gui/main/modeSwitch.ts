import { accessSync, appendFileSync, constants, copyFileSync, cpSync, existsSync, mkdirSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { analysisBusy } from './analysisBusy'
import { loadMaskTargets } from './childProc'
import type { Roots } from './config'
import {
  daemonRunning,
  liveBuildPlanPidFromFile,
  liveRolloverPidFromFile,
  postmarketRunning,
  premarketRunning,
  rolloverRunning,
  sendAutoStartNotification,
  syncRunning,
} from './daemonControl'
import {
  clearPendingSwitch,
  envPath,
  expiryStatus,
  KIS_VAULT_KEYS,
  kisFieldReason,
  modeProblemOf,
  modeUpdates,
  parseExpiry,
  pendingSwitchReason,
  readEnvText,
  strictModeOf,
  valueOf,
  vaultConflicts,
  vaultMaterializeUpdates,
  writeEnvKeys,
  writePendingSwitch,
  type TradingMode,
} from './envFile'
import { kstDate, logDir } from './logSink'
import { readPostmarketMarker, settledBeforeSwitchDate, writeSettledBeforeSwitch } from './postmarket'
import { heartbeatUnreadable, readPositionsPartition, rolloverStatus } from './rollover'
import { readConfig, selectRows } from './supabaseRead'

/**
 * 후보 GO-2 C3 — GUI 거래 모드 전환(양방향) · 스펙 `docs/archive/WORK-2026-12-22-go2-settings-split-accounts-mode-switch-spec.md`.
 *
 * electron 을 직접 import 하지 않는다(게이트가 임시 데이터 루트에서 값으로 돌린다). IPC 등록은 `settings.ts` 가 한다.
 *
 * ⚠️ **버튼이 생기는 것은 live 승인(G7)이 아니다** — 첫 실전 전환은 L0 §1 선행 조건이 닫힌 뒤 사용자가 직접 누른다.
 * ⛔ 이 모듈은 원격을 지우지 않는다(S-R4 는 사람) · ⛔ 자동 전환·자동 재시도 금지 · ⛔ 옛 백업 상태로 "복귀" 금지(§3).
 */

/**
 * 새 상태 폴더로 옮겨 오는 **화이트리스트** — 원천은 L0 스펙 §2.2 S-R3 표다(⛔ 여기만 고치지 마라 · `G-GO8` 이 문서와
 * 문자 단위로 대조한다). 그 밖(포지션·원장·일일 손실·하트비트·장후 마커 …)은 전부 백업에 남는다 — 무엇을 지울지(블랙리스트)를
 * 세면 하나를 빠뜨리는 순간 옛 원장이 새 계좌 판정에 들어온다. 화이트리스트는 빠뜨려도 첫 실행 경로로 떨어질 뿐이다.
 */
export const STATE_CARRY_OVER = [
  'settings.json',
  'strategies.json',
  'sync-base.json',
  'regime.json',
  'sector-map.json',
  'candles',
  'leader-l1-alerts.json',
  'key-expiry-alerts.json',
] as const

const MODE_LABEL: Record<TradingMode, string> = { paper: '모의(paper)', live: '실전(live)' }

export type SwitchCheckId = 'P1' | 'P2' | 'P3' | 'P4' | 'P5' | 'P6' | 'P7'

export interface ModeSwitchPreview {
  ok: true
  /** 현재 모드(엄격 판독). 판독 불가면 null(P2 가 막는다). */
  from: TradingMode | null
  /** 전환 대상(= from 의 반대). from 이 null 이면 null. */
  to: TradingMode | null
  /** blockers 가 비었는가. ⚠️ `remoteChecked: false` 면 P6 은 아직 안 봤다 — 실제 전환이 다시 본다. */
  allowed: boolean
  blockers: { id: SwitchCheckId; reason: string }[]
  /** 전환은 되지만 확인창에 보일 것(Q5 대상 벌 만료 30일 이내·만료일 형식 오류). */
  warnings: string[]
  /** 안내문 재료(대상 벌) — 계좌 앞 4자리·상품코드·만료일. 형식이 틀리거나 없으면 null. 시크릿 0. */
  target: { canoHead: string | null; productCode: string | null; expires: string | null }
  /** P6(원격 실거래 보유)를 이번 판정에서 봤는가. 미리보기 기본은 false(원격 GET 0 — 전환 1회당 GET 1건 · 비용 0 원칙). */
  remoteChecked: boolean
}

export interface ModeSwitchOk {
  ok: true
  switched: true
  from: TradingMode
  mode: TradingMode
  /** 데이터 루트 안의 백업 이름(경로가 아니라 이름). */
  envBackup: string
  /** 상태 폴더가 없던 설치면 null(옮길 것이 없었다). */
  stateBackup: string | null
  warnings: string[]
}

export type ModeSwitchFail = {
  error: string
  code: 400 | 409 | 500
  blockers?: { id: SwitchCheckId; reason: string }[]
  /** 롤백까지 실패했다 — 화면은 이 사유와 백업 경로를 그대로 보이고 멈춘다(자동 재시도 금지). */
  rollbackFailed?: boolean
}

export interface SwitchDeps {
  /** 원격 판독(P6). 기본 = `supabaseRead.selectRows`. */
  selectRows?: typeof selectRows
  /** `.env` 1회 쓰기. 기본 = `writeEnvKeys`. 게이트가 3단계 실패를 주입한다(G-GO9). */
  writeEnv?: typeof writeEnvKeys
  /** 폴더 이름 변경. 기본 = `renameSync`. 게이트가 2단계·롤백 실패를 주입한다. */
  rename?: (from: string, to: string) => void
  shellEnv?: NodeJS.ProcessEnv
  now?: () => Date
}

// ---------------------------------------------------------------------------
// 모드 이력 (§7.1.2) — 설정 저장의 자동 기록과 전환이 같은 파일·같은 함수
// ---------------------------------------------------------------------------

/** 전환 이력은 `logs/`에 남긴다(§7.1.2) — 패키징된 앱의 stdout은 어디에도 남지 않는다. **값을 싣지 않는다.** */
export function logModeChange(dataRoot: string, line: string): void {
  try {
    const dir = logDir(dataRoot)
    mkdirSync(dir, { recursive: true })
    appendFileSync(resolve(dir, 'mode-changes.log'), `${new Date().toISOString()} ${line}\n`, 'utf8')
  } catch (e) {
    // 이력 실패로 설정 변경 자체를 되돌리지는 않는다. 사실만 남긴다.
    console.error('[gui] 모드 이력 기록 실패:', e instanceof Error ? e.message : e)
  }
}

// ---------------------------------------------------------------------------
// 전제 검사 P1~P7
// ---------------------------------------------------------------------------

/**
 * P1 — 실행 중 자식이 옛 계좌·옛 상태 폴더로 돈다. 판정은 기존 모듈의 플래그·락을 그대로 쓴다(⛔ 사본 금지).
 * 분봉 수집기(`analysisBusy.collect`)도 KIS 자식이고 `state/` 에 소비 기록을 쓰므로 함께 본다.
 */
export function switchBusyReason(dataRoot: string): string | null {
  if (daemonRunning(dataRoot)) return '데몬이 가동 중입니다 — 정지한 뒤 전환하십시오.'
  if (premarketRunning()) return '장전 브리핑이 실행 중입니다 — 완료 후 전환하십시오.'
  if (postmarketRunning()) return '장후 정산 패스가 실행 중입니다 — 완료 후 전환하십시오.'
  if (rolloverRunning() || liveRolloverPidFromFile(dataRoot) !== null) return '익일 라인 재배치가 실행 중입니다 — 완료 후 전환하십시오.'
  if (liveBuildPlanPidFromFile(dataRoot) !== null) return '계획 편성이 실행 중입니다 — 완료 후 전환하십시오.'
  if (syncRunning()) return '상태 동기화가 실행 중입니다 — 완료 후 전환하십시오.'
  if (analysisBusy.collect) return '분봉 원천 수집이 실행 중입니다 — 완료 후 전환하십시오.'
  return null
}

/** `YYYYMMDD-HHmmss`(KST) — 백업 이름의 시각. */
export function switchStamp(d: Date): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Seoul',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  )
  return `${p.year}${p.month}${p.day}-${p.hour}${p.minute}${p.second}`
}

interface Inspection {
  preview: ModeSwitchPreview
  text: string | null
  envBackup: string | null
  stateBackup: string | null
  /** 오늘 장후 패스를 이미 마쳤으면 오늘 날짜(새 상태 폴더에 남긴다 · `postmarket.ts::writeSettledBeforeSwitch`). */
  settledDate: string | null
}

/** 동기 구간의 전제 검사(P1~P5·P7) — await 없이 한 번에 판독한다. P6 은 `checkRemote` 가 따로 본다. */
function inspectSync(roots: Roots, now: Date, shellEnv: NodeJS.ProcessEnv): Inspection {
  const blockers: ModeSwitchPreview['blockers'] = []
  const warnings: string[] = []
  const add = (id: SwitchCheckId, reason: string) => blockers.push({ id, reason })
  const data = roots.data

  // P1
  const busy = switchBusyReason(data)
  if (busy) add('P1', busy)

  // P2 — 모드 판독. 판독 실패를 "paper" 로 접지 않는다(어느 방향인지 모른다).
  let text: string | null = null
  let from: TradingMode | null = null
  try {
    text = readEnvText(data)
    if (text === null) {
      add('P2', '.env 가 없습니다 — 먼저 현재 모드의 계좌를 저장하십시오.')
    } else {
      const problem = modeProblemOf(data, shellEnv)
      const m = strictModeOf(text)
      if (problem !== null || !m.ok) add('P2', `거래 모드를 확정할 수 없습니다(${problem ?? (m.ok ? '' : m.reason)}) — 어느 방향으로 전환할지 알 수 없습니다.`)
      else from = m.mode
    }
  } catch (e) {
    add('P2', `.env 를 읽을 수 없습니다: ${e instanceof Error ? e.message : String(e)}`)
  }
  const to: TradingMode | null = from === null ? null : from === 'paper' ? 'live' : 'paper'

  // 떠나는 모드의 보관 값이 활성과 다르면 전환이 어느 한쪽을 잃는다(돌아올 때 엉뚱한 계좌) — 먼저 저장으로 맞추게 한다.
  const conflicts = from === null ? [] : vaultConflicts(text, from)
  if (from !== null && conflicts.length > 0) {
    add('P3', `현재 ${MODE_LABEL[from]} 계좌의 보관 값과 활성 값이 다릅니다(${conflicts.join(', ')}) — 그 항목을 다시 입력해 저장한 뒤 전환하십시오.`)
  }

  // P3 — 대상 보관 벌 4개 등록 + 형식 · Q5 만료일
  const target: ModeSwitchPreview['target'] = { canoHead: null, productCode: null, expires: null }
  if (to !== null && text !== null) {
    const keys = KIS_VAULT_KEYS[to]
    const missing: string[] = []
    const bad: string[] = []
    for (const a of ['KIS_APP_KEY', 'KIS_APP_SECRET', 'KIS_CANO', 'KIS_ACNT_PRDT_CD'] as const) {
      const v = valueOf(text, keys[a])
      if (v === null) missing.push(keys[a])
      else if (kisFieldReason(keys[a], v) !== null) bad.push(keys[a])
    }
    if (missing.length > 0) add('P3', `${MODE_LABEL[to]} 계좌가 다 등록되지 않았습니다(미등록: ${missing.join(', ')}) — 반쪽 전환은 다음 데몬의 KIS 연결 실패(손절 감시 0)가 됩니다.`)
    if (bad.length > 0) add('P3', `${MODE_LABEL[to]} 계좌 항목의 형식이 틀렸습니다: ${bad.join(', ')}`)
    const cano = valueOf(text, keys.KIS_CANO)
    if (cano !== null && kisFieldReason(keys.KIS_CANO, cano) === null) target.canoHead = cano.slice(0, 4)
    const prdt = valueOf(text, keys.KIS_ACNT_PRDT_CD)
    if (prdt !== null && kisFieldReason(keys.KIS_ACNT_PRDT_CD, prdt) === null) target.productCode = prdt
    const exp = parseExpiry(valueOf(text, keys.KIS_APP_KEY_EXPIRES))
    const st = expiryStatus(exp, kstDate(now))
    if (exp !== null && exp !== 'INVALID') target.expires = exp
    if (st.level === 'expired') add('P3', `${MODE_LABEL[to]} 앱키 만료일(${exp})이 지났습니다 — 재발급한 키를 저장한 뒤 전환하십시오.`)
    else if (st.level === 'soon' || st.level === 'urgent') warnings.push(`${MODE_LABEL[to]} 앱키 만료까지 ${st.daysLeft}일 남았습니다(${exp}).`)
    else if (st.level === 'invalid') warnings.push(`${MODE_LABEL[to]} 앱키 만료일 형식이 틀려 만료 경고를 할 수 없습니다.`)
  }

  // P4 — 오늘 데몬이 돌았다면 오늘 장후 패스 완료. 판독은 장후·재배치 모듈의 기존 함수(⛔ 사본 금지).
  //   "완료" = 오늘 마커 · `finishedAt` 있음 · 오늘 하트비트와 같은 파티션 · 실패 단계 0. 마커 판독 실패 = 미완료(fail-closed).
  if (heartbeatUnreadable(data)) add('P4', '데몬 상태 파일을 읽을 수 없어 오늘 데몬이 돌았는지 확인할 수 없습니다 — 전환하지 않습니다.')
  const todayDryRun = rolloverStatus(roots).todayDryRun
  // 같은 날 두 번째 전환이면 앞 전환이 남긴 날짜를 이어받는다.
  let settledDate = settledBeforeSwitchDate(data) === kstDate(now) ? kstDate(now) : null
  if (todayDryRun !== null) {
    const m = readPostmarketMarker(data)
    const done =
      m !== null &&
      m.date === kstDate(now) &&
      m.finishedAt !== null &&
      m.dryRun === todayDryRun &&
      !Object.values(m.steps).includes('failed')
    settledDate = done ? kstDate(now) : null
    if (!done) {
      add(
        'P4',
        '오늘 데몬이 돌았는데 오늘 장후 정산 패스가 완료되지 않았습니다 — 지금 전환하면 장후 정산·재배치가 모드 불일치로 거부돼 익일 손절선이 어제 값으로 남습니다. 장후 패스 완료 뒤 전환하십시오.',
      )
    }
  }

  // P5 — 현재 상태 폴더의 실거래 보유 0. 판독 실패 = 거부(⛔ 미지를 0 으로 접지 마라).
  const pos = readPositionsPartition(data, false)
  if (!pos.readable) add('P5', 'state/positions.json 을 읽을 수 없습니다 — 보유가 0 인지 확인할 수 없어 전환하지 않습니다.')
  else if (pos.count > 0) add('P5', `보유 ${pos.count}종목이 남아 있습니다 — 전부 청산된 뒤 전환하십시오(보유를 든 채 계좌를 바꾸면 손절 감시 원천이 사라집니다).`)

  // P7 — 쓰기 가능 · 같은 이름의 백업 없음(덮어쓰기 금지)
  let envBackup: string | null = null
  let stateBackup: string | null = null
  if (from !== null) {
    const pending = pendingSwitchReason(data, from)
    if (pending) add('P7', pending)
    const stamp = switchStamp(now)
    envBackup = `.env.${from}-${stamp}`
    stateBackup = `state.${from}-${stamp}`
    try {
      accessSync(data, constants.W_OK)
    } catch {
      add('P7', `데이터 폴더에 쓸 수 없습니다: ${data}`)
    }
    if (existsSync(resolve(data, envBackup)) || existsSync(resolve(data, stateBackup))) {
      add('P7', `같은 이름의 백업(${envBackup} · ${stateBackup})이 이미 있습니다 — 잠시 뒤 다시 시도하십시오.`)
    }
  }

  return {
    preview: { ok: true, from, to, allowed: blockers.length === 0, blockers, warnings, target, remoteChecked: false },
    text,
    envBackup,
    stateBackup,
    settledDate,
  }
}

/**
 * P6 — 원격 실거래 보유 0(Q4). 미러 미설정 = 통과 · 판독 오류 = 거부. ⛔ 원격을 지우지 않는다(S-R4 는 사람).
 * 원격 행이 남으면 상태 동기화가 새 계좌 원장에 옛 보유를 들여온다(`AU-3`).
 */
async function checkRemote(roots: Roots, sel: typeof selectRows): Promise<string | null> {
  let configured: boolean
  try {
    configured = readConfig(roots.data) !== null
  } catch (e) {
    return `원격 설정을 읽지 못했습니다: ${e instanceof Error ? e.message : String(e)}`
  }
  if (!configured) return null
  const r = await sel<{ ticker?: unknown }>(roots.data, 'positions', 'select=ticker&dry_run=eq.false')
  if (r.rows === null) return `원격(Supabase) 실거래 보유를 확인하지 못했습니다 — 잠시 뒤 다시 시도하십시오: ${r.error ?? '사유 없음'}`
  if (r.rows.length > 0) {
    return `원격(Supabase) 실거래 보유 행이 ${r.rows.length}건 남아 있습니다 — 전환 절차 S-R4 의 SQL 로 정리한 뒤 전환하십시오(GUI 는 원격을 지우지 않습니다).`
  }
  return null
}

/**
 * 전환 미리보기 — 화면이 버튼 활성·사유·안내문을 그리는 데 쓴다. **쓰기 0.**
 * `remote: true` 일 때만 원격 GET 1건(P6)을 한다 — 화면은 폴링에 이것을 켜지 마라(실제 전환이 어차피 다시 본다).
 */
export async function previewModeSwitch(roots: Roots, opts: { remote?: boolean } = {}, deps: SwitchDeps = {}): Promise<ModeSwitchPreview> {
  const ins = inspectSync(roots, deps.now?.() ?? new Date(), deps.shellEnv ?? process.env)
  if (opts.remote === true) {
    const reason = await checkRemote(roots, deps.selectRows ?? selectRows)
    if (reason) ins.preview.blockers.push({ id: 'P6', reason })
    ins.preview.remoteChecked = true
    ins.preview.allowed = ins.preview.blockers.length === 0
  }
  return ins.preview
}

// ---------------------------------------------------------------------------
// 실행
// ---------------------------------------------------------------------------

/** 한 번에 하나만(두 번 눌러도 백업·이름 변경이 겹치지 않게). await 가 있는 구간은 P6 뿐이다. */
let switching = false

const failFrom = (blockers: ModeSwitchPreview['blockers']): ModeSwitchFail => ({
  error: blockers.map((b) => `[${b.id}] ${b.reason}`).join('\n'),
  code: 409,
  blockers,
})

/**
 * 전환 실행(스펙 C3 실행 순서). 렌더러를 믿지 않는다 — 전제 검사를 처음부터 다시 돈다(P6 포함 · P6 의 await 뒤에 동기 검사를 한 번 더).
 *
 * 1. `.env` → `.env.<현재>-<시각>` 복사(원본 유지 · 같은 이름이 있으면 실패)
 * 1b. 진행 표식(`writePendingSwitch`) — 전환·롤백이 끝나야 지운다. 남아 있으면 모드 원천(`childTradingEnv`)이 START 를 막는다
 * 2. `state` → `state.<현재>-<시각>` 이름 변경(원자적) → 빈 `state` → 화이트리스트만 복사(`cache`·`logs` 무접촉) → 보유 0 인 새 `positions.json`
 * 3. `.env` 1회 쓰기 — 모드·주소 + 활성 5키 = 대상 보관 벌 + 현재 보관 벌 := 현재 활성(이행 · 옛 계좌를 벌에 남긴다)
 * 4. 이력 1줄 · 마스킹 재적재 · 텔레그램 1건(best-effort · 값 0)
 *
 * 롤백: 2 의 이름 변경 뒤 실패 또는 3 실패 → 새 `state` 삭제 + 백업 이름을 `state` 로. 롤백도 실패하면 사유와 백업 경로를
 * 남기고 멈춘다(⛔ 자동 재시도 금지). 이때 `.env` 는 옛 모드 그대로 정합이라 모드·주소 검사로는 못 막는다 — 남은 진행 표식이
 * START 를 막는다(전원 차단·강제 종료도 같다). 전환 시점 보유가 0 이라 막아도 손절 공백은 없다.
 */
export async function runModeSwitch(
  roots: Roots,
  target: unknown,
  deps: SwitchDeps = {},
): Promise<ModeSwitchOk | ModeSwitchFail> {
  if (target !== 'paper' && target !== 'live') return { error: "mode는 'paper' 또는 'live' 여야 합니다.", code: 400 }
  if (switching) return { error: '모드 전환이 이미 진행 중입니다.', code: 409 }
  switching = true
  try {
    const shellEnv = deps.shellEnv ?? process.env
    const first = inspectSync(roots, deps.now?.() ?? new Date(), shellEnv)
    if (first.preview.blockers.length > 0) return failFrom(first.preview.blockers)
    if (first.preview.to !== target) {
      return { error: `요청 방향(${MODE_LABEL[target]})이 현재 모드(${first.preview.from ? MODE_LABEL[first.preview.from] : '불명'})와 맞지 않습니다.`, code: 409 }
    }
    const remote = await checkRemote(roots, deps.selectRows ?? selectRows)
    if (remote) return failFrom([{ id: 'P6', reason: remote }])
    // await 뒤 — 그 사이 데몬 START·저장이 끼었을 수 있다. 여기서부터 끝(쓰기)까지는 동기 구간이다.
    const ins = inspectSync(roots, deps.now?.() ?? new Date(), shellEnv)
    if (ins.preview.blockers.length > 0) return failFrom(ins.preview.blockers)
    if (ins.preview.from === null || ins.preview.to !== target || ins.text === null || !ins.envBackup || !ins.stateBackup) {
      return { error: '전환 직전 재판독에서 모드가 바뀌었습니다 — 화면을 새로 고친 뒤 다시 시도하십시오.', code: 409 }
    }
    // await — 알림까지 끝나야 진행 중 플래그를 푼다(그 사이 두 번째 요청이 끼지 않게).
    return await execute(roots, ins.preview.from, target, ins.text, ins.envBackup, ins.stateBackup, ins.preview.warnings, ins.settledDate, deps.writeEnv ?? writeEnvKeys, deps.rename ?? renameSync)
  } finally {
    switching = false
  }
}

async function execute(
  roots: Roots,
  from: TradingMode,
  to: TradingMode,
  text: string,
  envBackupName: string,
  stateBackupName: string,
  warnings: string[],
  settledDate: string | null,
  writeEnv: typeof writeEnvKeys,
  rename: (from: string, to: string) => void,
): Promise<ModeSwitchOk | ModeSwitchFail> {
  const data = roots.data
  const msg = (e: unknown) => (e instanceof Error ? e.message : String(e))
  const envBackup = resolve(data, envBackupName)
  const stateDir = resolve(data, 'state')
  const stateBackup = resolve(data, stateBackupName)

  // 1. .env 백업(복사 · EXCL — 덮어쓰기 금지)
  try {
    copyFileSync(envPath(data), envBackup, constants.COPYFILE_EXCL)
  } catch (e) {
    return { error: `.env 백업 실패 — 아무것도 바꾸지 않았습니다: ${msg(e)}`, code: 500 }
  }

  // 2. 상태 폴더 교체. 이름 변경 전 실패는 되돌릴 것이 없다.
  // 실패로 끝난 전환의 .env 백업 사본은 지운다 — 방금 EXCL 로 만든 우리 파일이고 .env 는 바뀌지 않았다(남기면 같은 초의 재시도가 P7 에 걸린다).
  //   지우기 실패는 무해하다(원본과 같은 사본이 하나 남을 뿐).
  const dropEnvBackup = () => {
    try {
      unlinkSync(envBackup)
    } catch {
      /* 남아도 무해 */
    }
  }
  const hadState = existsSync(stateDir)
  try {
    writePendingSwitch(data, { to, stateBackup: stateBackupName })
    if (hadState) rename(stateDir, stateBackup)
  } catch (e) {
    clearPendingSwitch(data)
    dropEnvBackup()
    return {
      error: `상태 폴더 이름 변경(또는 진행 표식 쓰기) 실패 — state·.env 는 그대로입니다. 열려 있는 파일이 없는지 확인하십시오: ${msg(e)}`,
      code: 500,
    }
  }

  let stage = '상태 폴더 생성'
  try {
    mkdirSync(stateDir)
    stage = '화이트리스트 복사'
    if (hadState) {
      for (const name of STATE_CARRY_OVER) {
        const src = resolve(stateBackup, name)
        if (existsSync(src)) cpSync(src, resolve(stateDir, name), { recursive: true, force: false, errorOnExist: true })
      }
    }
    // 보유 0 인 원장을 **새로** 적는다(⛔ 옛 파일 복사 금지 — `rolledOverAt` 이 따라온다). 뜻은 "시스템이 추적하는 보유 0" 이다 —
    // 새 계좌 잔고는 여기서 보지 않는다(시스템 밖 보유는 데몬 기동 잔고 대조가 경보한다 · 파일이 없을 때와 같다).
    // 파일이 없으면 1단계(`screen-candidates::readLiveHoldings`)가 보유를 미지로 보고 첫 매수 전까지 예산·정원 정렬을 건너뛴다(2026-12-23 실물).
    stage = '빈 보유 파일 생성'
    writeFileSync(resolve(stateDir, 'positions.json'), JSON.stringify({ updatedAt: new Date().toISOString(), positions: [] }, null, 2), { flag: 'wx', mode: 0o600 })
    // 3. .env 1회 쓰기 — 활성 5키 = 대상 보관 벌(비어 있는 만료일은 지운다) · 현재 보관 벌 := 현재 활성(이행).
    stage = '.env 쓰기'
    const active: Record<string, string | null> = {}
    for (const [a, vk] of Object.entries(KIS_VAULT_KEYS[to])) active[a] = valueOf(text, vk)
    writeEnv(data, { ...vaultMaterializeUpdates(text, from), ...modeUpdates(to), ...active })
  } catch (e) {
    const rb = rollbackState(stateDir, stateBackup, hadState, rename)
    const base = `모드 전환 실패(${stage}): ${msg(e)}`
    if (rb === null) {
      clearPendingSwitch(data)
      dropEnvBackup()
      logModeChange(data, `${from} → ${to} 실패(${stage}) — 상태 폴더 원상 복구 · .env 무변경`)
      return { error: `${base} — 상태 폴더를 원래대로 되돌렸습니다. .env 는 바뀌지 않았습니다.`, code: 500 }
    }
    const where = `상태 백업 ${stateBackup} · .env 백업 ${envBackup}`
    logModeChange(data, `${from} → ${to} 실패(${stage}) · 롤백 실패: ${rb} · ${where}`)
    return {
      error: `${base} — ⚠️ 되돌리기도 실패했습니다(${rb}). 자동으로 다시 시도하지 않습니다. 백업: ${where}. ${pendingSwitchReason(data, from) ?? ''} 되돌리기 전에는 데몬 START 가 막힙니다.`,
      code: 500,
      rollbackFailed: true,
    }
  }

  const leftover = clearPendingSwitch(data)
  if (leftover) warnings = [...warnings, leftover]

  // 4. 사후 — 전부 best-effort(전환은 이미 끝났다 · 알림 실패가 결과를 바꾸지 않는다)
  const stateBackupOut = hadState ? stateBackupName : null
  logModeChange(data, `${from} → ${to} (GUI 전환 버튼 · .env 백업 ${envBackupName} · 상태 백업 ${stateBackupOut ?? '없음(상태 폴더 없었음)'})`)
  loadMaskTargets(data)
  if (settledDate !== null) {
    try {
      writeSettledBeforeSwitch(data, settledDate)
    } catch (e) {
      // 실패의 대가는 22:00 거짓 경보 1건이다 — 전환을 되돌리지 않는다.
      console.error('[gui] 장후 완료 날짜 기록 실패:', msg(e))
    }
  }
  const at = switchStamp(new Date())
  const body = [
    `🔁 거래 모드 전환 — ${MODE_LABEL[from]} → ${MODE_LABEL[to]}`,
    `시각: ${at.slice(0, 4)}-${at.slice(4, 6)}-${at.slice(6, 8)} ${at.slice(9, 11)}:${at.slice(11, 13)} KST`,
    `.env 백업: ${envBackupName}`,
    `상태 백업: ${stateBackupOut ?? '없음'}`,
    '다음 데몬 START 부터 적용됩니다.',
  ].join('\n')
  try {
    await sendAutoStartNotification(roots, body)
  } catch (e) {
    console.error('[gui] 모드 전환 알림 실패:', msg(e))
  }
  return { ok: true, switched: true, from, mode: to, envBackup: envBackupName, stateBackup: stateBackupOut, warnings }
}

/** 새 `state` 를 지우고 백업 이름을 `state` 로 되돌린다. 성공이면 null, 실패면 사유. */
function rollbackState(stateDir: string, stateBackup: string, hadState: boolean, rename: (from: string, to: string) => void): string | null {
  // Windows 는 백신·인덱서가 잠깐 잡은 파일 때문에 EPERM 이 난다 — 짧게 3회(동기 구간 유지 · 최대 약 0.6초).
  let last = ''
  for (let i = 0; i < 3; i++) {
    if (i > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300)
    try {
      rmSync(stateDir, { recursive: true, force: true })
      if (hadState) rename(stateBackup, stateDir)
      return null
    } catch (e) {
      last = e instanceof Error ? e.message : String(e)
    }
  }
  return last
}
