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
import { ALL_SIGNALS, filterBySelection, sameSelection, strategyTabs, summarize, type SignalSelection } from '../lib/signalRadar'
import type { StrategyNameRow } from '../lib/strategyGroup'
import { pct, signedReturnPct } from '../lib/format'
import type { SignalRow } from '../../types/daemon'
import { SignalRadarList } from './SignalRadarList'
import styles from './SignalRadarCard.module.css'

interface Props {
  rows: SignalRow[] | null
  loading: boolean
  error: string | null
  dryRun: boolean
  /** 전략 이름 원천 — 이미 로드된 운용 원칙의 전략 목록(후보 CY). 새 조회 없음. */
  strategies?: StrategyNameRow[] | null
}

export default function SignalRadarCard({ rows: data, loading, error, dryRun, strategies }: Props) {
  const [selection, setSelection] = useState<SignalSelection>(ALL_SIGNALS)

  const all = data ?? []
  const tabs = strategyTabs(all, strategies)
  // 고른 전략이 사라지면(그 전략의 신호가 전부 밀려나면) 전체로 돌아온다 — 빈 카드를
  // 보여주고 왜 비었는지 말하지 않는 것보다 낫다.
  const active = tabs.some((t) => sameSelection(t.selection, selection)) ? selection : ALL_SIGNALS

  const signals = filterBySelection(all, active)
  const s = summarize(signals)
  // 요약 표가 보이면(갈래 2개 이상) 고른 줄이 승률·미진입 평균을 이미 보여 준다 — 아래 지표에서 다시 쓰지 않는다
  // (2026-10-26 · 모바일에서 같은 숫자 두 벌이 목록을 첫 화면 밖으로 밀었다).
  const tableShown = tabs.length > 1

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
          <SignalRadarList
            signals={signals}
            tabs={tabs}
            selected={active}
            onSelect={setSelection}
            strategies={strategies}
            metrics={
              <div className={styles.metrics}>
                <Metric label="추적 중" value={`${s.tracking}건`} />
                <Metric label="채점 완료" value={`${s.scored}건`} />
                {/* ★ 이 카드의 핵심 — 스크리너만의 성적이다(산 종목이 섞이지 않는다). 요약 표가 있으면 그 줄이 보여 준다. */}
                {!tableShown && (
                  <Metric
                    label={`미진입 평균 · ${s.notEnteredCount}건`}
                    value={signedReturnPct(s.avgReturnNotEntered)}
                    tone={toneOf(s.avgReturnNotEntered)}
                  />
                )}
                <Metric
                  label="전체 평균"
                  value={signedReturnPct(s.avgReturnPct)}
                  tone={toneOf(s.avgReturnPct)}
                />
                {!tableShown && <Metric label="승률" value={s.winRate == null ? '—' : pct(s.winRate, 0)} />}
                <Metric label="손절선 터치" value={s.hitStopRate == null ? '—' : pct(s.hitStopRate, 0)} />
                <Metric label="익절선 도달" value={s.hitTargetRate == null ? '—' : pct(s.hitTargetRate, 0)} />
                {s.failed > 0 && <Metric label="채점 불가" value={`${s.failed}건`} />}
              </div>
            }
          />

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

