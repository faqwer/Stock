import { returnPct, sortSignals, summarize } from '../lib/signalRadar'
import { krw, pct, tradeDate } from '../lib/format'
import type { Signal } from '../lib/types'
import type { PolledState } from '../hooks/usePolled'
import { RegimeBadge } from './RegimeBadge'
import panels from './panels.module.css'
import styles from './SignalRadarCard.module.css'

/**
 * 신호 레이더 — **스크리너가 고른 후보가 좋았는가**(T-3 S3).
 *
 * 전략 성과(T-1)는 *산 종목*만 보여준다. 게이트에 걸려 사지 않은 후보가 그 뒤 올랐는지
 * 내렸는지는 여기서만 볼 수 있고, 그것이 **선발 규칙을 고칠 유일한 근거**다.
 *
 * ★ **핵심 숫자는 "미진입 평균" 이다.** 전체 평균에는 산 종목이 섞여 있어 스크리너만의
 *   성적이 아니다.
 *
 * ★ **읽기 전용이다.** `signals` 는 authenticated 에 SELECT 만 열려 있다(v12).
 *
 * **지금은 대체로 빈 화면이다** — 장전 브리핑 트랙이 보류라 신규 포착이 없다(스펙 §0).
 * 그 사실을 빈 상태 문구가 말한다.
 */
export function SignalRadarCard({ state }: { state: PolledState<Signal[]> }) {
  const { data, error, loading } = state
  const signals = data ?? []
  const s = summarize(signals)
  const rows = sortSignals(signals)

  return (
    <section className={panels.card}>
      <div className={panels.cardHead}>
        <h2 className={panels.cardTitle}>신호 레이더</h2>
        <span className={panels.cardMeta}>{s.total > 0 ? `포착 ${s.total}건` : ''}</span>
      </div>

      {error && <p className={panels.error}>불러오지 못했습니다 — {error}</p>}
      {!error && loading && <p className={panels.empty}>불러오는 중…</p>}
      {!error && !loading && s.total === 0 && (
        <p className={panels.empty}>
          포착 이력이 없습니다. 장전 브리핑이 돌면 스크리너가 고른 종목이 여기 쌓이고, 20거래일 뒤
          자동으로 채점됩니다.
        </p>
      )}

      {!error && !loading && s.total > 0 && (
        <>
          <div className={panels.metrics}>
            <Metric label="추적 중" value={`${s.tracking}건`} />
            <Metric label="채점 완료" value={`${s.scored}건`} />
            {/* ★ 이 카드의 핵심 — 스크리너만의 성적이다(산 종목이 섞이지 않는다). */}
            <Metric
              label={`미진입 평균 · ${s.notEnteredCount}건`}
              value={signedPct(s.avgReturnNotEntered)}
              tone={toneOf(s.avgReturnNotEntered)}
            />
            <Metric label="전체 평균" value={signedPct(s.avgReturnPct)} tone={toneOf(s.avgReturnPct)} />
            <Metric label="승률" value={s.winRate == null ? '—' : pct(s.winRate, 0)} />
            <Metric label="손절선 터치" value={s.hitStopRate == null ? '—' : pct(s.hitStopRate, 0)} />
            <Metric label="익절선 도달" value={s.hitTargetRate == null ? '—' : pct(s.hitTargetRate, 0)} />
            {s.failed > 0 && <Metric label="채점 불가" value={`${s.failed}건`} />}
          </div>

          <ul className={styles.rows}>
            {rows.map((sig) => (
              <SignalRow key={`${sig.ticker}-${sig.capture_date}`} signal={sig} />
            ))}
          </ul>

          <p className={styles.note}>
            포착가 대비 <strong>20거래일 종가</strong> 기준입니다. 손절선 터치·익절선 도달은 그 구간의
            저가·고가로 판정하며, 실제로 체결됐다는 뜻이 아닙니다. 진입한 종목의 실현손익은 전략
            성과 카드가 보여줍니다.
          </p>
        </>
      )}
    </section>
  )
}

function SignalRow({ signal }: { signal: Signal }) {
  const r = returnPct(signal)
  const tracking = signal.tracking_status === 'tracking'

  return (
    <li className={styles.row}>
      <div className={styles.rowHead}>
        <span className={styles.date}>{tradeDate(signal.capture_date)}</span>
        <span className={styles.ticker}>{signal.ticker}</span>
        {signal.name && <span className={styles.name}>{signal.name}</span>}
        {signal.regime && <RegimeBadge regime={signal.regime} />}
        <span className={styles.badges}>
          {/* 진입 여부는 셋으로 갈린다 — 샀다 / 안 샀다 / 판정 불가. null 을 "안 샀다" 로
              접으면 산 종목이 미진입 집계에 섞인다. */}
          {signal.entered === true && (
            <span className={`${panels.badge} ${panels.toneNeutral}`}>진입함</span>
          )}
          {signal.hit_stop === true && (
            <span className={`${panels.badge} ${panels.toneDanger}`}>손절선 터치</span>
          )}
          {signal.hit_target === true && (
            <span className={`${panels.badge} ${panels.toneStrong}`}>익절선 도달</span>
          )}
        </span>
      </div>

      <div className={styles.rowBody}>
        <span className={styles.priceLine}>
          포착 {krw(signal.captured_price)}
          {signal.horizon_close != null && <> → {krw(signal.horizon_close)}</>}
        </span>

        {tracking ? (
          <span className={`${panels.badge} ${panels.toneNeutral}`}>추적 중</span>
        ) : signal.tracking_status === 'failed' ? (
          // 봉을 받지 못했다(상장폐지·거래정지 등). 0%로 접지 않고 사실대로 쓴다.
          <span className={styles.failed}>채점 불가</span>
        ) : (
          <span className={`${styles.ret} ${toneClass(r)}`}>
            {signedPct(r)}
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
  const toneCls = tone === 'up' ? panels.up : tone === 'down' ? panels.down : ''
  return (
    <div className={panels.metric}>
      <span className={panels.metricLabel}>{label}</span>
      <span className={`${panels.metricValue} ${toneCls}`}>{value}</span>
    </div>
  )
}

/**
 * 수익률 표기 — **손익 자리의 규약을 따른다**(§1.10). 음수는 U+2212(−)이고 `pct()` 의
 * ASCII 하이픈과 섞지 않는다. 값이 없으면 0%가 아니라 `—` 다.
 */
function signedPct(v: number | null): string {
  if (v == null) return '—'
  const sign = v > 0 ? '+' : v < 0 ? '−' : ''
  return `${sign}${Math.abs(v).toFixed(2)}%`
}

const toneOf = (v: number | null): 'up' | 'down' | undefined =>
  v == null || v === 0 ? undefined : v > 0 ? 'up' : 'down'

const toneClass = (v: number | null): string => {
  const t = toneOf(v)
  return t === 'up' ? panels.up : t === 'down' ? panels.down : panels.muted
}
