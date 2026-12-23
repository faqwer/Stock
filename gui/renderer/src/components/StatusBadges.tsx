import type { EnvState } from '../hooks/useSettings'
import { envModeView, requiredLabel } from './kisMode'
import type { SettingsSection } from './SettingsView'
import styles from './Settings.module.css'

/**
 * 메인 화면의 기능 가용성 표시 (SystemDesign §7.1.5).
 *
 * `.env` 구성에 따라 **무엇이 되고 무엇이 안 되는지**를 한 줄로 보여주고, 누르면 설정 화면의
 * 해당 항목으로 간다 — "뭐가 꺼졌는지는 알았는데 어디서 켜는지 모르겠다"를 없앤다.
 *
 * **색 위계는 3단계다.** 꺼진 선택 기능이 전부 주황이면 화면이 경고판이 되고, 그러면 빨강까지
 * 같이 무시된다:
 *   1. 차단(빨강) — 데몬이 뜨지 않는다. 지금 고쳐야 한다
 *      (`live` 모드 칩도 빨강이지만 차단이 아니다 — 실계좌 주문 경고 · `▲`)
 *   2. 경고(주황) — 텔레그램 알림 하나뿐이다. 돌아가지만 무슨 일이 나는지 모른다
 *   3. 중립(회색) — 현재 모드 표시. 정상은 조용한 것이 맞다
 *
 * **켜진 기능은 강조하지 않는다.** 초록 배지를 줄줄이 달면 꺼진 것이 묻힌다.
 *
 * AI 증강은 아직 읽는 코드가 없어 배지도 두지 않는다 — 켤 방법이 없는 "꺼짐" 표시는 정보가
 * 아니라 잡음이다.
 *
 * **모바일 조회는 단계 2 S8에서 붙었다.** 다만 `SUPABASE_URL`이 비어 있으면 아무것도 보이지
 * 않는다 — 미러 자체를 안 쓰는 사용자에게 "모바일 조회 꺼짐"은 위 잡음 규칙에 걸린다.
 * 미러를 쓰기 시작한 뒤에야 "웹까지 가려면 무엇이 더 필요한가"가 정보가 된다.
 */

interface Props {
  env: EnvState | null
  onOpen: (section: SettingsSection) => void
  /**
   * 모바일 QR 모달 열기. **선행 설정이 갖춰졌을 때만 넘어온다**(App이 판정) — 눌러도
   * "설정이 비었습니다"만 나오는 버튼은 기능이 아니라 잡음이고, 그 안내는 아래 배지가 한다.
   *
   * 이 줄에 함께 두는 이유: 상태 배지와 같은 flex 컨테이너에 있어야 높이·정렬이 맞는다.
   */
  onOpenQr?: () => void
  /**
   * 용어 가이드 모달 열기 (단계 2 S8b). **선행 조건이 없다** — `.env`와 무관한 설명이라
   * 항상 눌린다.
   *
   * 이 줄에 두는 이유: 바로 왼쪽에 서는 배지들이 곧 설명 대상이다(`모의(paper)` ·
   * `알림 꺼짐` · `모바일 조회 미완료`). 뜻을 모르는 낱말과 그 뜻을 찾는 버튼 사이의
   * 거리를 0으로 만든다.
   */
  onOpenGlossary: () => void
  /**
   * 숨길 차단 칩 key(후보 CZ R3) — `blockChipKeyOf(startBlocked?.reason)`. 차단 상자가 없으면 null.
   */
  suppressKey?: string | null
}

export interface Item {
  key: string
  /** `live` = 빨강 강조 경고(차단 아님 · 칩 숨김 대상도 아니다). */
  level: 'blocked' | 'live' | 'warn' | 'neutral'
  mark: string
  text: string
  section: SettingsSection
}

/**
 * 기동 차단 사유(main `checkStartBlocked` 의 `reason` 리터럴) → 같은 사실을 말하는 차단 칩 key (후보 CZ R3).
 * main 은 **첫 사유 하나만** 돌려주므로 상자가 말하는 그 사유의 칩만 숨긴다 — 사유가 여럿이면 나머지 칩은 남는다
 * (전부 숨기면 "어느 키가 빠졌는지" 같은 두 번째 사유가 첫 사유를 고칠 때까지 사라진다 · 리뷰 권고).
 * `.env 없음` 은 env 판독상 필수 키 전부 누락으로 나온다. 모르는 사유는 아무 칩도 숨기지 않는다.
 */
export const BLOCK_CHIP_KEY: Record<string, string> = {
  '.env 판독 실패': 'readError',
  '.env 없음': 'required',
  '필수 설정 누락': 'required',
  '모드·주소 불일치': 'baseUrl',
  '모드 전환 미완료': 'modeProblem',
  '거래 모드 판독 불가': 'modeProblem',
  '셸 환경변수 모드 충돌': 'modeProblem',
}

export function blockChipKeyOf(reason: string | null | undefined): string | null {
  return reason != null && Object.prototype.hasOwnProperty.call(BLOCK_CHIP_KEY, reason) ? BLOCK_CHIP_KEY[reason] : null
}

/**
 * 칩 목록 — 순수 함수(후보 CZ · 값 단언용 export).
 *
 * `suppressKey` 와 같은 key 의 **차단(빨강) 칩 하나만** 뺀다 — 제어 패널의 차단 상자(`DaemonControl` R1)가 그 사유를
 * 사유·본문·고칠 곳과 함께 이미 말할 때다. 호출부는 `blockChipKeyOf(startBlocked?.reason)` 를 넘긴다 — 상자가 없으면
 * null 이라 아무것도 숨기지 않는다(⛔ 상자 없이 칩만 숨기면 경고가 사라진다). 주황·회색 칩은 언제나 그대로다.
 */
export function statusBadgeItems(env: EnvState, opts: { suppressKey?: string | null } = {}): Item[] {
  const items: Item[] = []

  if (env.readError) {
    items.push({
      key: 'readError',
      level: 'blocked',
      mark: '✕',
      text: '.env를 읽을 수 없습니다',
      section: 'kis',
    })
  }
  if (env.missingRequired.length > 0) {
    items.push({
      key: 'required',
      level: 'blocked',
      mark: '✕',
      // 어느 항목이 빠졌는지 이름으로 알린다 — "기동 실패" 후 로그를 뒤지게 하지 않는다.
      // main 은 활성 키 이름을 준다 — 설정에서 채울 칸(지금 쓰는 계좌)의 이름으로 바꿔 적는다(GO-2).
      text: `필수 설정 누락 — 데몬 기동 불가 (${env.missingRequired.map((k) => requiredLabel(k, envModeView(env))).join(' · ')})`,
      section: 'kis',
    })
  }
  if (env.baseUrlMismatch) {
    items.push({
      key: 'baseUrl',
      level: 'blocked',
      mark: '✕',
      text: '거래 모드와 KIS 주소 불일치 — 기동 불가',
      section: 'mode',
    })
  }
  // 모드 판독 실패(C3-1). 사유는 main 이 준 문자열 그대로 — 렌더러는 `.env` 를 판독하지 않는다.
  if (env.modeProblem) {
    items.push({
      key: 'modeProblem',
      level: 'blocked',
      mark: '✕',
      text: `${env.modeProblem} — 기동 불가`,
      section: 'mode',
    })
  }
  if (env.mode === 'live') {
    // 차단이 아니라 경고다(C7) — 실계좌로 주문이 나간다는 사실을 빨강으로 상시 알린다.
    items.push({
      key: 'live',
      level: 'live',
      mark: '▲',
      text: '실전(live) — 실계좌 주문',
      section: 'mode',
    })
  } else if (envModeView(env) === 'paper') {
    // 판독 불가(모드 판독 실패·.env 판독 실패)면 "모의" 라고 단정하지 않는다(`env.mode` 는 표시용 폴백일 수 있다).
    items.push({
      key: 'mode',
      level: 'neutral',
      mark: '○',
      text: '모의(paper)',
      section: 'mode',
    })
  }

  // 후보 AK — 텔레그램. **부재·null 을 견딘다**(`?.set` 이 undefined 면 "꺼짐" 으로 읽는다) —
  // 구버전 main 이 이 키를 안 내려보내도 렌더가 죽지 않는다(렌더러에 ErrorBoundary 가 0건이라
  // 크래시는 곧 START 경로 상실이다).
  // 후보 AL — 형식이 틀린 값도 엔진(`isConfigured`)에게는 꺼짐이다. `invalid` 부재(구 main)는 옛 판정 그대로.
  const telegramInvalid =
    env.fields.TELEGRAM_BOT_TOKEN?.invalid === true || env.fields.TELEGRAM_CHAT_ID?.invalid === true
  const telegramOff =
    !env.fields.TELEGRAM_BOT_TOKEN?.set || !env.fields.TELEGRAM_CHAT_ID?.set || telegramInvalid
  if (telegramOff) {
    items.push({
      key: 'telegram',
      level: 'warn',
      mark: '▲',
      // ⛔ 문구를 바꾸지 마라 — 사용자가 잃는 것은 "채널" 이 아니라 **체결 사실**이다.
      text: '알림 꺼짐 — 체결돼도 알려주지 않습니다',
      section: 'telegram',
    })
  }

  // 모바일 조회(§4.1) — 미러를 쓰기 시작한 사용자에게만 보인다. 미러를 안 쓰면 "꺼짐" 표시가
  // 잡음이다. `WEB_APP_URL`은 기본값이 있어 조건에서 빠진다(App의 `qrReady`와 같은 판정).
  if (env.fields.SUPABASE_URL?.set) {
    const need = ['SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_ANON_KEY'].filter(
      (k) => !env.fields[k]?.set,
    )
    if (need.length > 0) {
      items.push({
        key: 'mobile',
        level: 'neutral',
        mark: '○',
        text: `모바일 조회 미완료 (${need.join(' · ')})`,
        section: 'supabase',
      })
    }
  }

  const k = opts.suppressKey
  return k ? items.filter((it) => !(it.level === 'blocked' && it.key === k)) : items
}

export default function StatusBadges({ env, onOpen, onOpenQr, onOpenGlossary, suppressKey = null }: Props) {
  if (!env) return null

  const items = statusBadgeItems(env, { suppressKey })

  const cls = { blocked: styles.badgeBlocked, live: styles.badgeBlocked, warn: styles.badgeWarn, neutral: styles.badgeNeutral }

  return (
    <div className={styles.badges}>
      {items.map((it) => (
        <button
          key={it.key}
          type="button"
          className={`${styles.badge} ${cls[it.level]}`}
          onClick={() => onOpen(it.section)}
          title="설정 화면의 해당 항목으로 이동합니다."
        >
          {/* 색만으로 구분하지 않는다 — 색각 이상이면 빨강과 주황이 같아 보인다. */}
          <span aria-hidden="true">{it.mark}</span>
          {it.text}
        </button>
      ))}

      {onOpenQr && (
        <button
          type="button"
          className={`${styles.badge} ${styles.badgeAction}`}
          onClick={onOpenQr}
          title="휴대폰으로 스캔해 모바일 조회 화면을 엽니다."
        >
          <span aria-hidden="true">📱</span>
          모바일 QR
        </button>
      )}

      <button
        type="button"
        className={`${styles.badge} ${styles.badgeAction}`}
        onClick={onOpenGlossary}
        title="화면에 나오는 용어의 뜻을 봅니다."
      >
        <span aria-hidden="true">📖</span>
        용어
      </button>
    </div>
  )
}
