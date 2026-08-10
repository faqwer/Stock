import type { EnvState } from '../hooks/useSettings'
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
 *   2. 경고(주황) — 카카오톡 알림 하나뿐이다. 돌아가지만 무슨 일이 나는지 모른다
 *   3. 중립(회색) — 현재 모드 표시. 정상은 조용한 것이 맞다
 *
 * **켜진 기능은 강조하지 않는다.** 초록 배지를 줄줄이 달면 꺼진 것이 묻힌다.
 *
 * 모바일 조회(Supabase)·AI 증강은 아직 읽는 코드가 없어 배지도 두지 않는다 — 켤 방법이 없는
 * "꺼짐" 표시는 정보가 아니라 잡음이다. 단계 1·2에서 기능과 함께 붙인다.
 */

interface Props {
  env: EnvState | null
  onOpen: (section: SettingsSection) => void
}

interface Item {
  key: string
  level: 'blocked' | 'warn' | 'neutral'
  mark: string
  text: string
  section: SettingsSection
}

export default function StatusBadges({ env, onOpen }: Props) {
  if (!env) return null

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
      text: `필수 설정 누락 — 데몬 기동 불가 (${env.missingRequired.join(' · ')})`,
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
  if (env.mode === 'live') {
    items.push({
      key: 'live',
      level: 'blocked',
      mark: '✕',
      text: '실전(live) 설정 — GUI에서는 기동하지 않습니다',
      section: 'mode',
    })
  } else {
    items.push({
      key: 'mode',
      level: 'neutral',
      mark: '○',
      text: '모의(paper)',
      section: 'mode',
    })
  }

  const kakaoOff = !env.fields.KAKAO_REST_API_KEY?.set || !env.fields.KAKAO_REFRESH_TOKEN?.set
  if (kakaoOff) {
    items.push({
      key: 'kakao',
      level: 'warn',
      mark: '▲',
      text: '알림 꺼짐 — 체결돼도 알려주지 않습니다',
      section: 'kakao',
    })
  }

  const cls = { blocked: styles.badgeBlocked, warn: styles.badgeWarn, neutral: styles.badgeNeutral }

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
    </div>
  )
}
