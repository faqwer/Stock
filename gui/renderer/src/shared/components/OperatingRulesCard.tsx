/**
 * 운용 원칙 — **국면별로 어떤 규칙으로 매매하는가** (T-2 웹 카드의 GUI 판).
 *
 * GUI 는 웹 화면의 상위집합이어야 한다(2026-08-25 사용자 결정 ·
 * `docs/WORK-2026-08-25-gui-web-parity.md` §1). **웹과 같은 원천(Supabase)을 읽는다** —
 * `operating-rules:read` IPC 가 main 프로세스에서 조회해 결과만 넘긴다.
 *
 * ★ **읽기 전용이다.** 편집은 `StrategiesView` 가 소유한다 — 같은 값을 고칠 수 있는 자리가
 *   둘이면 어느 쪽이 최신인지 화면끼리 어긋난다.
 *
 * ★ **이 값은 "데몬이 마지막 기동 때 읽은 전략" 이다.** 미러 push 가 부팅 시점이라, 같은 앱의
 *   `StrategiesView` 에서 방금 저장한 값과 다를 수 있다 — 그때 **지금 매매에 쓰이는 값은
 *   이쪽**이고 편집 화면 쪽이 "다음 기동부터" 다. 카드 각주가 그 사실을 쓴다.
 *
 * ★ **국면 배지에 `RegimeBadge` 를 쓰지 않는다** — 그쪽은 신뢰도까지 담는 큰 카드라
 *   행 머리에 들어가지 않는다. 여기서는 라벨 하나짜리 배지를 따로 둔다.
 */

import {
  buildRuleRows,
  DOWNTREND_EXCEPTION_DAILY_LOSS_PCT,
  DOWNTREND_EXCEPTION_EXPOSURE_PCT,
  DOWNTREND_EXCEPTION_MAX_POSITIONS,
  LEADER_L1_KEY,
  LEADER_L1_STOP_TEXT,
  LEADER_L1_TP_TEXT,
  LEADER_L1_TRAIL_TEXT,
  signedPct,
  type RuleRow,
} from '../lib/operatingRules'
import type { OperatingRulesSettings, OperatingRulesStrategy } from '../../types/daemon'
import styles from './OperatingRulesCard.module.css'

const REGIME_KO: Record<string, string> = {
  UPTREND: '상승장',
  SIDEWAYS: '횡보장',
  CORRECTION: '조정장',
  DOWNTREND: '하락장',
}

interface Props {
  strategies: OperatingRulesStrategy[] | null
  settings: OperatingRulesSettings | null
  /** `daemon_heartbeat.active_strategy_key`. 국면에서 유도하지 않는다. */
  activeStrategyKey: string | null
  /** 데몬이 멈춰 있거나 하트비트가 낡았다. 참이면 "지금 사용 중" 강조를 전부 접는다. */
  daemonStopped: boolean
  loading: boolean
  loadError: string | null
}

export default function OperatingRulesCard({
  strategies,
  settings,
  activeStrategyKey,
  daemonStopped,
  loading,
  loadError,
}: Props) {
  const rows = buildRuleRows(settings, strategies, activeStrategyKey, daemonStopped)
  const empty = settings == null && (strategies == null || strategies.length === 0)

  return (
    <section className={styles.panel}>
      <div className={styles.panelHead}>
        <h2 className={styles.panelTitle}>운용 원칙</h2>
      </div>

      {loadError && <p className={styles.empty}>불러오지 못했습니다 — {loadError}</p>}
      {!loadError && loading && <p className={styles.empty}>불러오는 중…</p>}

      {!loadError && !loading && empty && (
        <p className={styles.empty}>
          전략 설정이 없습니다. 데몬을 한 번 기동하면 로컬 전략이 Supabase 로 올라갑니다.
        </p>
      )}

      {!loadError && !loading && !empty && (
        <>
          <ul className={styles.rows}>
            {rows.map((row) => (
              <RuleRowItem key={row.rowKey} row={row} />
            ))}
          </ul>
          <p className={styles.note}>
            데몬이 <strong>마지막으로 기동할 때 읽은</strong> 값입니다 — 지금 매매에 쓰이는 값이
            이것입니다. 상단 “전략” 화면에서 방금 고친 값은 데몬을 재기동해야 여기 반영됩니다.
            전략 정원은 그 전략으로 동시에 보유하는 단기 매매 종목 수의 상한이고, 국면 동시보유 상한은
            그 국면일 때 단기 매매 보유 종목 수의 상한입니다(월간 보유는 따로 셉니다) — 정원이 찬 전략은
            그 전략만, 국면 상한에 도달하면 단기 매매 전체의 신규 진입이 멈춥니다.
          </p>
        </>
      )}
    </section>
  )
}

function RuleRowItem({ row }: { row: RuleRow }) {
  return (
    <li className={`${styles.row} ${row.isActive ? styles.rowActive : ''}`}>
      <div className={styles.rowHead}>
        <span className={`${styles.regimeBadge} ${styles[`tone${row.regime}`] ?? ''}`}>
          {REGIME_KO[row.regime] ?? row.regime}
        </span>
        <span className={styles.regimeKey}>{row.regime}</span>
        <span className={styles.rowName}>
          {row.body.kind === 'strategy' ? row.body.strategy.display_name : ''}
        </span>
        <span className={styles.rowBadges}>
          {row.isActive && (
            <span className={`${styles.badge} ${styles.badgeActive}`} title="데몬이 현재 매매에 쓰는 전략">
              지금 사용 중
            </span>
          )}
          {row.isDisabled && (
            <span className={`${styles.badge} ${styles.badgeDisabled}`} title="전략이 비활성(active=false) 상태입니다">
              비활성
            </span>
          )}
          {row.isExcluded && (
            <span
              className={`${styles.badge} ${styles.badgeDisabled}`}
              title="이 전략의 허용 국면에 이 국면이 없습니다 — 데몬이 배정에서 거릅니다"
            >
              이 국면 제외
            </span>
          )}
        </span>
      </div>

      {/* ★ `Z-8` — 국면 단위 사실이라 **국면당 1회**만 그린다(`isRegimeHead`).
          `null` 이면 아무것도 그리지 않는다 — 0017 미적용 DB 에서 헛경고가 뜬다. */}
      {row.isRegimeHead && row.regimeCap != null && (
        <p
          className={styles.regimeCap}
          title="이 국면일 때 단기 매매 보유 종목 수가 이 값에 도달하면 단기 매매 신규 진입이 멈춥니다 (월간 보유 제외)"
        >
          국면 동시보유 상한 {row.regimeCap}종목
        </p>
      )}

      <RuleBodyView row={row} />
    </li>
  )
}

function RuleBodyView({ row }: { row: RuleRow }) {
  const { body } = row

  // 하락장은 매핑 자체가 없다(v6 C-3). "전략 없음" 으로 접지 않고 **무슨 일이 일어나는지**를 쓴다.
  if (body.kind === 'no-entry') {
    // ★ `CN-4` — 하락장은 **하락장 매핑에 넣은 전략만** 예외다(허용 목록 ∩ 매핑 ∩ active). 판정 재료는 받은
    //   `settings.downtrend_strategy_keys` 와 전략 행뿐이다(시각·달력 재판정 금지 · `AH`). 켜짐·꺼짐·모름 3상태 —
    //   컬럼이 없거나 `null`(v32 미만·데몬 미push)이면 **모름**이고 꺼짐으로 접지 않는다.
    if (body.state === 'on') {
      return (
        <>
          <p className={styles.plain}>
            하락장에서는 하락장 매핑에 넣은 전략만 합계 최대 {DOWNTREND_EXCEPTION_MAX_POSITIONS}종목 진입합니다(매핑이 비면
            신규 진입 0). 노출 {DOWNTREND_EXCEPTION_EXPOSURE_PCT}% 이하 · 하루 보유(익일 시가 청산) · 일일 손실 한도
            −{Math.abs(DOWNTREND_EXCEPTION_DAILY_LOSS_PCT)}% 보다 느슨해질 수 없습니다(단기 매매 몫 기준). 다른 전략은 신규 진입을 하지 않고, 월간 보유는
            재조정일의 재조정 매매만 국면과 무관하게 합니다. 보유 중인 종목의 손절·익절 감시는 계속됩니다.
          </p>
          {body.mapped.map((m) => (
            <div key={m.strategy_key}>
              <p className={styles.plain}>
                <strong>{m.display_name}</strong> <code className={styles.code}>{m.strategy_key}</code>
              </p>
              <StrategyParams s={m} />
            </div>
          ))}
        </>
      )
    }
    return (
      <p className={styles.plain}>
        신규 진입을 하지 않습니다. 보유 중인 종목의 손절·익절 감시만 계속됩니다.
        {body.state === 'off'
          ? ' 하락장 매핑이 비어 있습니다(꺼짐).'
          : ' 하락장 매핑 상태를 확인할 수 없습니다(GUI 전략 관리 탭에서 확인).'}
      </p>
    )
  }
  if (body.kind === 'unmapped') {
    return <p className={styles.warn}>이 국면에 배정된 전략이 없습니다. “전략” 화면에서 매핑을 확인하세요.</p>
  }
  if (body.kind === 'missing') {
    return (
      <p className={styles.warn}>
        배정된 전략 <code className={styles.code}>{body.key}</code> 을(를) 찾을 수 없습니다. 데몬은 이
        상태에서 국면 기본 파라미터로 돌아갑니다.
      </p>
    )
  }

  return <StrategyParams s={body.strategy} />
}

function StrategyParams({ s }: { s: Extract<RuleRow['body'], { kind: 'strategy' }>['strategy'] }) {
  // DN-8 — 주도주 L1 은 % 4값이 DB 자리표시라 말하지 않는다(손절 = ATR 고정 · 익절·트레일링 없음). 표시 전용 분기.
  const isL1 = s.strategy_key === LEADER_L1_KEY
  return (
    <div className={styles.params}>
      <Param label="전략 정원" value={`${s.max_positions}종목`} />
      <Param label="종목당 비중" value={`${s.position_size_pct}%`} />
      {isL1 ? (
        <>
          <Param label="손절" value={LEADER_L1_STOP_TEXT} tone="down" />
          <Param label="익절" value={LEADER_L1_TP_TEXT} />
          <Param label="트레일링 스탑" value={LEADER_L1_TRAIL_TEXT} />
        </>
      ) : (
        <>
          <Param label="손절" value={signedPct(s.stop_loss_pct)} tone="down" />
          <Param label="1차 익절" value={signedPct(s.take_profit_1_pct)} tone="up" />
          <Param
            label="2차 익절"
            value={s.take_profit_2_pct == null ? '없음' : signedPct(s.take_profit_2_pct)}
            tone={s.take_profit_2_pct == null ? undefined : 'up'}
          />
          <Param label="트레일링 스탑" value={`${s.trailing_stop_pct}%`} />
        </>
      )}
      <Param label="일일 손실 한도" value={signedPct(s.max_daily_loss_pct)} tone="down" />
      <Param
        label="신규 진입"
        value={s.allow_new_entry ? '허용' : '중단'}
        tone={s.allow_new_entry ? undefined : 'down'}
      />
    </div>
  )
}

function Param({ label, value, tone }: { label: string; value: string; tone?: 'up' | 'down' }) {
  const toneClass = tone === 'up' ? styles.up : tone === 'down' ? styles.down : ''
  return (
    <div className={styles.param}>
      <span className={styles.paramLabel}>{label}</span>
      <span className={`${styles.paramValue} ${toneClass}`}>{value}</span>
    </div>
  )
}
