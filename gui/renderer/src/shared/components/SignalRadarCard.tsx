/**
 * 신호 레이더 — **스크리너가 고른 후보가 좋았는가** (웹 카드의 GUI 판).
 *
 * 전략 성과는 *산 종목*만 보여준다. 게이트에 걸려 사지 않은 후보가 그 뒤 올랐는지 내렸는지는
 * 여기서만 볼 수 있고, 그것이 **선발 규칙을 고칠 유일한 근거**다.
 *
 * ★ **핵심 숫자는 "미진입 평균" 이다.** 전체 평균에는 산 종목이 섞여 있어 스크리너만의
 *   성적이 아니다.
 *
 * ★ **추적 중인 신호는 목록에 싣지 않는다.** 그 종목들은 대개 오늘 계획에도 있어 관심 종목
 *   패널이 이미 보여준다 — 같은 줄을 두 곳이 각각 그리면 화면이 같은 말을 두 번 한다.
 *   여기서는 요약의 "추적 중 N건" 으로만 남는다.
 *
 * ★ **읽기 전용이다.** `signals` 는 authenticated 에 SELECT 만 열려 있다(v12).
 *
 * **포착은 매 거래일 쌓인다** — 룰 계획(`premarket.mjs` 2단계)이 2026-09-22 부터 신호를 만든다. 채점은 포착일 +
 * 달력 35일(`track-signals.mjs` `DUE_CALENDAR_DAYS`)이라 첫 채점 전까지는 채점 행이 비고, 그 사실을 빈 상태 문구가 말한다.
 */

import { useState } from 'react'
import {
  ALL_SIGNALS,
  filterBySelection,
  listedSignals,
  returnPct,
  sameSelection,
  selectionKey,
  strategyTabs,
  summarize,
  type SignalSelection,
  type StrategyTab,
} from '../lib/signalRadar'
import { krw, pct, signedReturnPct, tradeDate } from '../lib/format'
import type { SignalRow } from '../../types/daemon'
import styles from './SignalRadarCard.module.css'

const REGIME_KO: Record<string, string> = {
  UPTREND: '상승장',
  SIDEWAYS: '횡보장',
  CORRECTION: '조정장',
  DOWNTREND: '하락장',
}

interface Props {
  rows: SignalRow[] | null
  loading: boolean
  error: string | null
  dryRun: boolean
}

export default function SignalRadarCard({ rows: data, loading, error, dryRun }: Props) {
  const [selection, setSelection] = useState<SignalSelection>(ALL_SIGNALS)

  const all = data ?? []
  const tabs = strategyTabs(all)
  // 고른 전략이 사라지면(그 전략의 신호가 전부 밀려나면) 전체로 돌아온다 — 빈 카드를
  // 보여주고 왜 비었는지 말하지 않는 것보다 낫다.
  const active = tabs.some((t) => sameSelection(t.selection, selection)) ? selection : ALL_SIGNALS

  const signals = filterBySelection(all, active)
  const s = summarize(signals)
  const listRows = listedSignals(signals)

  return (
    <section className={styles.panel}>
      <div className={styles.panelHead}>
        <h2 className={styles.panelTitle}>신호 레이더</h2>
        <span className={styles.panelMeta}>
          {dryRun ? '드라이런 · ' : ''}
          {s.total > 0 ? `포착 ${s.total}건` : ''}
        </span>
      </div>

      {error && <p className={styles.empty}>불러오지 못했습니다 — {error}</p>}
      {!error && loading && <p className={styles.empty}>불러오는 중…</p>}
      {!error && !loading && s.total === 0 && (
        <p className={styles.empty}>
          포착 이력이 없습니다. 장전 브리핑이 돌면 스크리너가 고른 종목이 여기 쌓이고, 20거래일 뒤
          자동으로 채점됩니다.
        </p>
      )}

      {!error && !loading && s.total > 0 && (
        <>
          <StrategyTabs tabs={tabs} selected={active} onSelect={setSelection} />

          <div className={styles.metrics}>
            <Metric label="추적 중" value={`${s.tracking}건`} />
            <Metric label="채점 완료" value={`${s.scored}건`} />
            {/* ★ 이 카드의 핵심 — 스크리너만의 성적이다(산 종목이 섞이지 않는다). */}
            <Metric
              label={`미진입 평균 · ${s.notEnteredCount}건`}
              value={signedReturnPct(s.avgReturnNotEntered)}
              tone={toneOf(s.avgReturnNotEntered)}
            />
            <Metric
              label="전체 평균"
              value={signedReturnPct(s.avgReturnPct)}
              tone={toneOf(s.avgReturnPct)}
            />
            <Metric label="승률" value={s.winRate == null ? '—' : pct(s.winRate, 0)} />
            <Metric label="손절선 터치" value={s.hitStopRate == null ? '—' : pct(s.hitStopRate, 0)} />
            <Metric label="익절선 도달" value={s.hitTargetRate == null ? '—' : pct(s.hitTargetRate, 0)} />
            {s.failed > 0 && <Metric label="채점 불가" value={`${s.failed}건`} />}
          </div>

          {listRows.length === 0 ? (
            <p className={styles.empty}>
              아직 채점된 신호가 없습니다. 추적 중 {s.tracking}건은 포착 후 20거래일이 지나면 여기
              나타납니다 — 그때까지는 관심 종목에서 볼 수 있습니다.
            </p>
          ) : (
            <ul className={styles.rows}>
              {listRows.map((sig) => (
                <SignalRowItem key={`${sig.ticker}-${sig.capture_date}`} signal={sig} />
              ))}
            </ul>
          )}

          <p className={styles.note}>
            포착가 대비 <strong>20거래일 종가</strong> 기준입니다. 손절선 터치·익절선 도달은 그 구간의
            저가·고가로 판정하며, 실제로 체결됐다는 뜻이 아닙니다. <strong>추적 중인 신호는 목록에
            나오지 않습니다</strong> — 아직 감시 중이라 관심 종목에 있습니다.
          </p>
        </>
      )}
    </section>
  )
}

/**
 * 전략 선택 줄 — 카드 최상단.
 *
 * **무엇을 보고 있는지가 숫자보다 먼저 읽혀야 한다.** 아래에 두면 지표를 다 읽은 뒤에야
 * 그것이 어느 전략의 것인지 알게 된다.
 *
 * 국면 기반 태그라 개수가 적어 **줄바꿈으로 둔다** — 가로 스크롤 드래그를 이 카드까지
 * 끌고 오지 않는다.
 *
 * 갈래가 하나뿐이면 고를 것이 없으니 줄 자체를 내지 않는다.
 */
function StrategyTabs({
  tabs,
  selected,
  onSelect,
}: {
  tabs: StrategyTab[]
  selected: SignalSelection
  onSelect: (next: SignalSelection) => void
}) {
  if (tabs.length <= 1) return null

  return (
    <div className={styles.tabs} role="group" aria-label="전략 선택">
      {tabs.map((t) => {
        const on = sameSelection(t.selection, selected)
        return (
          <button
            key={selectionKey(t.selection)}
            type="button"
            className={`${styles.tab} ${on ? styles.tabOn : ''}`}
            aria-pressed={on}
            onClick={() => onSelect(t.selection)}
          >
            <span className={styles.tabName}>{t.label}</span>
            {/* 승률의 분모는 **채점된 건수**다 — 표본을 함께 보여야 3건짜리 100%를
                20건짜리 60%와 같은 무게로 읽지 않는다. */}
            <span className={styles.tabRate}>
              {t.winRate == null ? '채점 전' : `승률 ${t.winRate.toFixed(0)}%`}
            </span>
            <span className={styles.tabCount}>
              {t.scored > 0 ? `채점 ${t.scored}/${t.count}건` : `${t.count}건`}
            </span>
          </button>
        )
      })}
    </div>
  )
}

function SignalRowItem({ signal }: { signal: SignalRow }) {
  const r = returnPct(signal)
  const tracking = signal.tracking_status === 'tracking'

  return (
    <li className={styles.row}>
      <div className={styles.rowHead}>
        <span className={styles.date}>{tradeDate(signal.capture_date)}</span>
        <span className={styles.ticker}>{signal.ticker}</span>
        {signal.name && <span className={styles.name}>{signal.name}</span>}
        {signal.regime && (
          <span className={`${styles.regime} ${styles[`tone${signal.regime}`] ?? ''}`}>
            {REGIME_KO[signal.regime] ?? signal.regime}
          </span>
        )}
        <span className={styles.badges}>
          {/* 진입 여부는 셋으로 갈린다 — 샀다 / 안 샀다 / 판정 불가. null 을 "안 샀다" 로
              접으면 산 종목이 미진입 집계에 섞인다. */}
          {signal.entered === true && <span className={`${styles.badge} ${styles.badgeNeutral}`}>진입함</span>}
          {signal.hit_stop === true && <span className={`${styles.badge} ${styles.badgeDanger}`}>손절선 터치</span>}
          {signal.hit_target === true && <span className={`${styles.badge} ${styles.badgeStrong}`}>익절선 도달</span>}
        </span>
      </div>

      <div className={styles.rowBody}>
        <span className={styles.priceLine}>
          포착 {krw(signal.captured_price)}
          {signal.horizon_close != null && <> → {krw(signal.horizon_close)}</>}
        </span>

        {tracking ? (
          <span className={`${styles.badge} ${styles.badgeNeutral}`}>추적 중</span>
        ) : signal.tracking_status === 'failed' ? (
          // 봉을 받지 못했다(상장폐지·거래정지 등). 0% 로 접지 않고 사실대로 쓴다.
          <span className={styles.failed}>채점 불가</span>
        ) : (
          <span className={`${styles.ret} ${toneClass(r)}`}>
            {signedReturnPct(r)}
            {signal.bars_observed != null && signal.bars_observed < 20 && (
              <span className={styles.bars}> · {signal.bars_observed}봉</span>
            )}
          </span>
        )}
      </div>
    </li>
  )
}

function Metric({ label, value, tone }: { label: string; value: string; tone?: 'up' | 'down' }) {
  const toneCls = tone === 'up' ? styles.up : tone === 'down' ? styles.down : ''
  return (
    <div className={styles.metric}>
      <span className={styles.metricLabel}>{label}</span>
      <span className={`${styles.metricValue} ${toneCls}`}>{value}</span>
    </div>
  )
}

const toneOf = (v: number | null): 'up' | 'down' | undefined =>
  v == null || v === 0 ? undefined : v > 0 ? 'up' : 'down'

const toneClass = (v: number | null): string => {
  const t = toneOf(v)
  return t === 'up' ? styles.up : t === 'down' ? styles.down : styles.muted
}
