import { useState } from 'react'
import type { PolledState } from '../hooks/usePolled'
import type { Position } from '../lib/types'
import { PositionCard } from './PositionCard'
import { PositionDetail } from './PositionDetail'
import styles from './panels.module.css'

/**
 * 보유 종목 리스트 카드.
 *
 * **빈 리스트와 조회 실패를 나눠 표시한다** — 신규 계정은 정말로 보유가 없고, 그때 "불러오지
 * 못했습니다"가 뜨면 사용자가 데몬을 의심한다.
 *
 * **조회 실패 시 마지막 값을 유지한다**(`usePolled`의 정책). 여기서 화면이 카드를 지우면
 * 순간적인 401·네트워크 흔들림마다 보유 종목이 사라졌다 나타난다.
 *
 * **S6: 카드 클릭 → 상세 오버레이.** 선택된 포지션을 이 컴포넌트에서 state로 관리한다.
 * 오버레이는 60초 폴링으로 갱신된 Position 객체를 그대로 넘겨받으며 자체 재조회는 하지 않는다.
 * 종목이 리스트에서 사라지면(청산·탈락) 오버레이도 자동으로 닫힌다.
 */
export function PositionList({ state }: { state: PolledState<Position[]> }) {
  const { data, error, loading } = state
  const list = data ?? []

  const [selectedTicker, setSelectedTicker] = useState<string | null>(null)
  const selectedPosition = selectedTicker != null
    ? (list.find((p) => p.ticker === selectedTicker) ?? null)
    : null

  return (
    <>
      <section className={styles.card}>
        <div className={styles.cardHead}>
          <h2 className={styles.cardTitle}>보유 종목</h2>
          <span className={styles.cardMeta}>{data ? `${list.length}종목` : ''}</span>
        </div>

        {error && <p className={styles.error}>불러오지 못했습니다 — {error}</p>}
        {!error && loading && <p className={styles.empty}>불러오는 중…</p>}
        {!error && !loading && list.length === 0 && (
          <p className={styles.empty}>보유 종목이 없습니다.</p>
        )}

        {list.length > 0 && (
          <div className={styles.list}>
            {list.map((p) => (
              <PositionCard
                key={p.ticker}
                p={p}
                onClick={() => setSelectedTicker(p.ticker)}
              />
            ))}
          </div>
        )}
      </section>

      {selectedPosition != null && (
        <PositionDetail
          position={selectedPosition}
          onClose={() => setSelectedTicker(null)}
        />
      )}
    </>
  )
}
