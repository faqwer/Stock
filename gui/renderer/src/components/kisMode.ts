/**
 * 후보 GO — 설정 화면 KIS 칸의 모드별 표시(배지 · 안내 문구 · 저장 전 확인).
 *
 * **모드의 원천은 main 이 내려보낸 `env.mode`·`env.modeProblem` 하나다**(⛔ 렌더러가 `.env`·`process.env` 를 읽지 않는다 ·
 * L0 C4-7 · `G-LV8`). 이 파일은 그 두 값을 받아 문구만 고른다 — 판정(저장 거부)은 main `envFile.ts::modeBoundSaveBlock` 이 한다.
 *
 * 모의 키와 실전 키는 문자열 형식으로 구분할 수 없고 GUI 는 KIS 에 닿지 않는다(후보 `P`) — 그래서 막는 수단은 표시와 확인뿐이다(스펙 §1).
 * import 없음(게이트가 타입만 벗겨 직접 불러 값을 잰다 · `G-GO1`·`G-GO2`).
 */

export type KisModeView = 'paper' | 'live' | 'unknown'

/** 배지·문구용 모드. 판독 불가(`modeProblem`)면 `unknown` — paper 로 접지 않는다. */
export function kisModeView(mode: 'paper' | 'live', modeProblem: string | null): KisModeView {
  if (modeProblem !== null) return 'unknown'
  return mode === 'live' ? 'live' : 'paper'
}

/** KIS 섹션 제목 옆 배지 문구(C1). */
export function kisModeBadge(view: KisModeView): string {
  if (view === 'live') return '▲ 실전 계좌용'
  if (view === 'unknown') return '모드 불명 — 저장 잠김'
  return '모의 계좌용'
}

/** 모드별 안내 문구(C2). 모드와 무관한 칸은 null(기존 hint 그대로). */
export function kisHint(key: string, view: KisModeView): string | null {
  const live = view === 'live'
  switch (key) {
    case 'KIS_APP_KEY':
      return live
        ? '실전투자용 앱키(KIS 개발자센터 실전 신청분). 모의투자용과 실전용이 다릅니다.'
        : 'KIS 개발자센터에서 발급. 모의투자용과 실전용이 다릅니다 — 지금은 모의투자용을 넣습니다.'
    case 'KIS_CANO':
      return live
        ? '실계좌 번호 앞 8자리. 실전 앱키와 연결돼 있어야 주문이 나갑니다.'
        : '모의투자 참가 신청 후 발급된 계좌번호. 앱키와 연결돼 있어야 주문이 나갑니다.'
    case 'KIS_ACNT_PRDT_CD':
      return live
        ? '실계좌 번호 뒤 2자리 — HTS·MTS 에서 직접 확인하세요. 주식 위탁계좌는 보통 01입니다.'
        : '계좌번호 뒤 2자리. 주식 위탁계좌는 보통 01입니다.'
    default:
      return null
  }
}

/** 저장 전 확인이 필요한 키(C3) — 어느 계좌용인지가 모드에 달린 앱키·시크릿·계좌번호. */
export const KIS_CONFIRM_KEYS = ['KIS_APP_KEY', 'KIS_APP_SECRET', 'KIS_CANO']

/** 이번 저장에 확인창이 필요한가(C3 · Q2 두 모드 모두). */
export function needsKisModeConfirm(keys: string[]): boolean {
  return keys.some((k) => KIS_CONFIRM_KEYS.includes(k))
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
