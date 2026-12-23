/**
 * 후보 GO · GO-2 — 설정 화면 KIS 계좌 두 섹션의 표시(배지 · 안내 문구 · 저장 전 확인 · 필수 항목 이름).
 *
 * **모드의 원천은 main 이 내려보낸 `env.mode`·`env.modeProblem` 하나다**(⛔ 렌더러가 `.env`·`process.env` 를 읽지 않는다 ·
 * L0 C4-7 · `G-LV8`). 이 파일은 그 두 값을 받아 문구만 고른다 — 판정(저장 거부)은 main `envFile.ts::modeBoundSaveBlock` 이 한다.
 *
 * 모의 키와 실전 키는 문자열 형식으로 구분할 수 없고 GUI 는 KIS 에 닿지 않는다(후보 `P`) — 그래서 막는 수단은 표시와 확인뿐이다.
 * 화면이 편집하는 것은 **보관 키**(`KIS_PAPER_*`·`KIS_LIVE_*`)다. 활성 키는 main 이 동기화·전환 때만 쓴다(GO-2 C1).
 * import 없음(게이트가 타입만 벗겨 직접 불러 값을 잰다 · `G-GO1`·`G-GO2`·`G-GO10`).
 */

export type KisModeView = 'paper' | 'live' | 'unknown'
export type KisAccount = 'paper' | 'live'

export const MODE_LABEL: Record<KisAccount, string> = { paper: '모의(paper)', live: '실전(live)' }
const ACCOUNT_LABEL: Record<KisAccount, string> = { paper: '모의 계좌', live: '실전 계좌' }

/** 배지·문구용 모드. 판독 불가(`modeProblem`)면 `unknown` — paper 로 접지 않는다. */
export function kisModeView(mode: 'paper' | 'live', modeProblem: string | null): KisModeView {
  if (modeProblem !== null) return 'unknown'
  return mode === 'live' ? 'live' : 'paper'
}

/** `.env` 판독 결과 → 문구용 모드. 아직 못 읽었거나(null) 판독 실패면 `unknown` — main 의 표시용 폴백(paper)을 믿지 않는다. */
export function envModeView(env: { mode: 'paper' | 'live'; modeProblem: string | null; readError: string | null } | null): KisModeView {
  return env === null || env.readError !== null ? 'unknown' : kisModeView(env.mode, env.modeProblem)
}

/**
 * 데몬 기동 버튼 · 확인창 문구 (2026-12-23).
 * main `startDaemon` 은 `.env` 의 모드로 띄운다 — 문구를 "모의" 로 고정하면 실전 데몬을 모의인 줄 알고 켠다.
 * ⛔ 불명을 모의로 접지 마라.
 */
export function startButtonView(view: KisModeView): { text: string; title: string } {
  if (view === 'live') return { text: '실전(live) 기동', title: '실계좌에 실제 돈으로 주문이 나갑니다.' }
  if (view === 'paper') return { text: '모의(paper) 기동', title: '실제 모의계좌 주문이 나갑니다.' }
  return { text: '데몬 기동', title: '거래 모드를 확인하지 못했습니다 — 실전이면 실계좌 주문이 나갑니다.' }
}

export function startConfirmText(view: KisModeView): string {
  const tail = '창을 닫아도 데몬은 계속 동작합니다.'
  if (view === 'live') return `⚠️ 실전(live) 모드로 데몬을 기동합니다.\n\n실계좌에 실제 돈으로 주문이 나갑니다.\n${tail}`
  if (view === 'paper') return `모의(paper) 모드로 데몬을 기동합니다.\n\n실제 모의계좌 주문이 나갑니다.\n${tail}`
  return `⚠️ 거래 모드를 확인하지 못했습니다.\n\n실전(live)이면 실계좌에 실제 돈으로 주문이 나갑니다. 설정에서 거래 모드를 먼저 확인하세요.\n${tail}`
}

/** 가동 중 배지 — 원천은 `.env` 가 아니라 **도는 데몬의 하트비트**(`status.mode`·`status.dryRun`)다. */
export function runningBadgeText(mode: string | null, dryRun: boolean | null): string {
  if (dryRun === true) return '가동 중 · 드라이런'
  if (mode === 'live' || mode === 'paper') return `가동 중 · ${MODE_LABEL[mode]}`
  return '가동 중 · 모드 미확인'
}

export interface KisSectionBadge {
  text: string
  /** `inUseLive` = 경고색(실계좌가 지금 실행 원천). */
  tone: 'inUse' | 'inUseLive' | 'idle' | 'unknown'
}

/** 계좌 섹션 제목 옆 배지(C2) — 색만이 아니라 기호와 글자로도 갈린다. */
export function kisSectionBadge(account: KisAccount, view: KisModeView): KisSectionBadge {
  if (view === 'unknown') return { text: '모드 불명 — 저장 잠김', tone: 'unknown' }
  if (view !== account) return { text: '○ 대기', tone: 'idle' }
  return account === 'live' ? { text: '▲ 사용 중', tone: 'inUseLive' } : { text: '● 사용 중', tone: 'inUse' }
}

/** 보관 키의 안내 문구(C2 · 섹션 축). 그 밖의 칸은 null. */
export function kisHint(key: string): string | null {
  switch (key) {
    case 'KIS_PAPER_APP_KEY':
      return 'KIS 개발자센터에서 발급한 모의투자용 앱키. 모의투자용과 실전용이 다릅니다.'
    case 'KIS_PAPER_CANO':
      return '모의투자 참가 신청 후 발급된 계좌번호. 앱키와 연결돼 있어야 주문이 나갑니다.'
    case 'KIS_PAPER_ACNT_PRDT_CD':
      return '계좌번호 뒤 2자리. 주식 위탁계좌는 보통 01입니다.'
    case 'KIS_LIVE_APP_KEY':
      return '실전투자용 앱키(KIS 개발자센터 실전 신청분). 모의투자용과 실전용이 다릅니다.'
    case 'KIS_LIVE_CANO':
      return '실계좌 번호 앞 8자리. 실전 앱키와 연결돼 있어야 주문이 나갑니다.'
    case 'KIS_LIVE_ACNT_PRDT_CD':
      return '실계좌 번호 뒤 2자리 — HTS·MTS 에서 직접 확인하세요. 주식 위탁계좌는 보통 01입니다.'
    default:
      return null
  }
}

/** 저장 전 확인이 필요한 칸(C3) — 앱키·시크릿·계좌번호. */
const CONFIRM_SUFFIXES = ['APP_KEY', 'APP_SECRET', 'CANO']

/**
 * 이번 저장에 확인창이 필요한가. **지금 쓰는 계좌**의 앱키·시크릿·계좌번호만이다(쉬는 계좌 저장은 데몬에 닿지 않는다).
 * 모드 불명이면 어느 쪽이 쓰는 계좌인지 모르므로 두 벌 모두 확인한다(저장은 main 이 409 로 막는다).
 */
export function needsKisModeConfirm(keys: string[], view: KisModeView): boolean {
  const accounts = view === 'unknown' ? ['PAPER', 'LIVE'] : [view.toUpperCase()]
  const bound = accounts.flatMap((a) => CONFIRM_SUFFIXES.map((s) => `KIS_${a}_${s}`))
  return keys.some((k) => bound.includes(k))
}

/** 확인창 문구(C3). 현재 모드명을 반드시 싣는다. */
export function kisModeConfirmText(view: KisModeView): string {
  // 불명은 paper 로 접지 않는다(리뷰 권고 1) — 저장은 main 이 409 로 막지만 확인창이 거짓 모드를 말하면 안 된다.
  if (view === 'unknown') {
    return '거래 모드를 확정할 수 없습니다(.env 의 거래 모드 값 또는 셸 환경변수 확인).\nKIS 앱키·계좌는 저장되지 않습니다 — 거래 모드 섹션의 사유를 먼저 해결하세요.'
  }
  if (view === 'live') {
    return '현재 거래 모드는 실전(live)입니다.\n입력한 앱키·계좌가 실전투자용(실계좌)이 맞습니까?\n\n모의 키를 넣으면 그날 데몬이 KIS 에 연결되지 않습니다.'
  }
  return '현재 거래 모드는 모의(paper)입니다.\n입력한 앱키·계좌가 모의투자용이 맞습니까?\n\n실전 키를 넣으면 그날 데몬이 KIS 에 연결되지 않습니다.'
}

const REQUIRED_SLOT_LABEL: Record<string, string> = {
  KIS_APP_KEY: '앱키',
  KIS_APP_SECRET: '앱시크릿',
  KIS_CANO: '계좌번호',
  KIS_ACNT_PRDT_CD: '상품코드',
}

/** `missingRequired` 는 활성 키 이름으로 온다 — 화면에서 채울 칸(현재 모드 계좌)의 이름으로 바꾼다. */
export function requiredLabel(activeKey: string, view: KisModeView): string {
  const slot = REQUIRED_SLOT_LABEL[activeKey]
  return slot && view !== 'unknown' ? `${ACCOUNT_LABEL[view]} ${slot}` : activeKey
}

/** 전환 안내문·확인창 재료(`previewModeSwitch().target` + warnings). */
export interface SwitchTargetInfo {
  canoHead: string | null
  productCode: string | null
}

export function switchTargetText(target: SwitchTargetInfo): string {
  return `계좌 ${target.canoHead === null ? '미등록' : `${target.canoHead}****`} · 상품코드 ${target.productCode ?? '미등록'}`
}

/** live → paper 확인창(길게 누르기 없음 · C3). */
export function paperSwitchConfirmText(target: SwitchTargetInfo, warnings: string[]): string {
  return [
    '실전(live)에서 모의(paper)로 전환합니다.',
    `전환 대상: 모의 ${switchTargetText(target)}`,
    ...warnings.map((w) => `⚠ ${w}`),
    '',
    '.env 와 상태 폴더를 백업한 뒤 모의 원장을 새로 시작합니다. 다음 데몬 START 부터 적용됩니다.',
  ].join('\n')
}

/**
 * 이 초안을 저장 요청에 싣는가. 화면에 보이는 값과 같으면 뺀다 — 단 보관·활성이 어긋난 칸은 **같은 값이라도** 보낸다
 * (화면은 활성 값을 보여 준다 · 빼면 "다시 입력하라" 는 거부를 화면에서 풀 수 없다).
 */
export function draftIsDirty(key: string, draft: string, shown: string | null | undefined, conflicts: readonly string[]): boolean {
  const v = draft.trim()
  return v !== '' && (conflicts.includes(key) || shown !== v)
}
