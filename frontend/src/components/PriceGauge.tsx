/**
 * 정적 가격 게이지 — lightweight-charts 없이 CSS 만으로.
 *
 * 손절·기준가(평단 또는 포착가)·현재가·익절1·익절2·트레일 값을 하나의 수직 축에 배치한다.
 * 축의 min/max 는 실제 값에서 12% 여유를 두어 손절이 축 밖으로 나가지 않게 한다.
 * 없는 값(null)은 그리지 않는다.
 *
 * 원래 PositionDetail 오버레이 안에 있었으나 T-1c 세션 2 에서 오버레이를 없애고
 * 우측 상세 패널로 옮기면서 재사용하려고 분리했다. 이후 사용자 개정으로 포착 상세에서도
 * 쓰게 돼 (2026-08-19) 기준가 라벨(`평단` / `포착가`) 을 prop 으로 받는다.
 */

import { useMemo } from 'react'
import { krw } from '../lib/format'
import styles from './PriceGauge.module.css'

export interface PriceGaugeProps {
  /** 현재가 (최근 조회가). null 이면 채우기·현재선을 그리지 않는다. */
  currentPrice: number | null
  /** 기준가. 보유는 평단, 포착은 포착가. */
  anchorPrice: number | null
  /** 기준가 라벨. 예: `평단`, `포착가`. */
  anchorLabel: string
  stopLoss: number | null
  takeProfit1: number | null
  takeProfit2: number | null
  /** 트레일링 스톱이 활성일 때만 계산된 값(보유 전용). 없으면 그리지 않는다. */
  trailPrice?: number | null
  /**
   * 차트 y축과 동기화할 때 넘기는 가격 범위. 있으면 이 값으로 축 min/max를 고정한다.
   * 없으면 내부 12% 여유 계산을 쓴다(기존 동작 유지 — 하위 호환).
   */
  axisMin?: number | null
  axisMax?: number | null
  /**
   * true 이면 손절·tp1·tp2 라인과 라벨을 렌더하지 않는다.
   * BoardDetail 의 ChartWithGauge wrapper 가 이 라인들을 직접 소유할 때 쓴다.
   * anchorPrice(평단/포착)·currentPrice·trailPrice 는 게이지 고유 정보이므로 유지.
   * 기본 false — 기존 동작 유지.
   */
  hideStopTakeLines?: boolean
}

interface Line {
  price: number
  label: string
  cssVar: string
  style: 'solid' | 'dashed'
  isCurrent?: boolean
}

export function PriceGauge({
  currentPrice,
  anchorPrice,
  anchorLabel,
  stopLoss,
  takeProfit1,
  takeProfit2,
  trailPrice = null,
  axisMin: axisMinProp = null,
  axisMax: axisMaxProp = null,
  hideStopTakeLines = false,
}: PriceGaugeProps) {
  const candidates = useMemo(() => {
    const vals: number[] = []
    if (anchorPrice != null) vals.push(anchorPrice)
    if (currentPrice != null) vals.push(currentPrice)
    if (stopLoss != null) vals.push(stopLoss)
    if (takeProfit1 != null) vals.push(takeProfit1)
    if (takeProfit2 != null) vals.push(takeProfit2)
    if (trailPrice != null) vals.push(trailPrice)
    return vals
  }, [anchorPrice, currentPrice, stopLoss, takeProfit1, takeProfit2, trailPrice])

  if (candidates.length < 2) return null

  // axisMin/axisMax 가 주어지면 그대로 쓴다(차트 y축 동기화).
  // 없으면 12% 여유를 두는 기존 계산(하위 호환).
  let axisMin: number
  let axisMax: number
  if (axisMinProp != null && axisMaxProp != null) {
    axisMin = axisMinProp
    axisMax = axisMaxProp
  } else {
    const rawMin = Math.min(...candidates)
    const rawMax = Math.max(...candidates)
    const range = rawMax - rawMin || 1
    const pad = range * 0.12
    axisMin = rawMin - pad
    axisMax = rawMax + pad
  }
  const axisRange = axisMax - axisMin || 1  // 0으로 나누기 방지

  const toPos = (v: number) => ((v - axisMin) / axisRange) * 100

  const lines: Line[] = []
  // hideStopTakeLines=true 이면 손절·tp 라인은 wrapper 가 소유 — 여기서는 생략.
  // anchorPrice(평단/포착)·currentPrice·trailPrice 는 게이지 고유 정보라 항상 표시.
  if (!hideStopTakeLines && stopLoss != null)
    lines.push({ price: stopLoss, label: '손절', cssVar: '--tone-danger-border', style: 'solid' })
  if (anchorPrice != null)
    lines.push({ price: anchorPrice, label: anchorLabel, cssVar: '--color-text-faint', style: 'dashed' })
  if (trailPrice != null)
    lines.push({ price: trailPrice, label: '트레일', cssVar: '--tone-caution-border', style: 'dashed' })
  if (!hideStopTakeLines && takeProfit1 != null)
    lines.push({ price: takeProfit1, label: '익절1', cssVar: '--tone-strong-border', style: 'solid' })
  if (!hideStopTakeLines && takeProfit2 != null)
    lines.push({ price: takeProfit2, label: '익절2', cssVar: '--tone-strong-border', style: 'dashed' })
  if (currentPrice != null)
    lines.push({ price: currentPrice, label: '현재', cssVar: '--color-accent', style: 'solid', isCurrent: true })

  return (
    <div className={styles.gauge} role="img" aria-label="가격 게이지">
      <div className={styles.gaugeAxis} />

      {currentPrice != null && anchorPrice != null && (
        <div
          className={`${styles.gaugeFill} ${currentPrice >= anchorPrice ? styles.gaugeFillUp : styles.gaugeFillDown}`}
          style={{
            bottom: `${toPos(Math.min(currentPrice, anchorPrice))}%`,
            height: `${Math.abs(toPos(currentPrice) - toPos(anchorPrice))}%`,
          }}
        />
      )}

      {lines.map((l) => {
        const bottom = toPos(l.price)
        return (
          <div
            key={l.label}
            className={`${styles.gaugeLine} ${l.isCurrent ? styles.gaugeLineCurrent : ''}`}
            style={{
              bottom: `${bottom}%`,
              borderTopStyle: l.style === 'dashed' ? 'dashed' : 'solid',
              borderTopColor: `var(${l.cssVar})`,
              borderTopWidth: l.isCurrent ? '2.5px' : '1.5px',
            }}
          >
            <span
              className={`${styles.gaugeLabel} ${l.isCurrent ? styles.gaugeLabelCurrent : ''}`}
              style={{ color: `var(${l.cssVar})` }}
            >
              {l.label} {krw(l.price)}
            </span>
          </div>
        )
      })}
    </div>
  )
}
