import type { KeyExpiryItem } from '../types/daemon'
import styles from './KeyExpiryBanner.module.css'

/**
 * 인증키 만료 배너 (후보 DL · 스펙 §4 B). `TabShell` 고정 헤더(`banners`)에만 단다 — 어느 탭에서도 보인다.
 *
 * - 문구·등급·정렬은 main 이 만든다(`key-expiry:read`) — 여기는 그리기만 한다(⛔ 날짜 계산 금지 · G-DL6).
 * - 키 값·URL 0 — 이름과 날짜뿐(main 문구 그대로).
 * - 닫기 버튼 없음(B3) — 갱신하거나 만료일을 지우면 사라진다.
 * - 표시 전용 — 어떤 실행도 막지 않는다.
 */
export function KeyExpiryBanner({ items }: { items: KeyExpiryItem[] }) {
  if (items.length === 0) return null
  return (
    <>
      {items.map((it) => (
        <div
          key={it.key}
          role={it.level === 'soon' ? 'status' : 'alert'}
          className={`${styles.row} ${it.level === 'soon' ? styles.soon : styles.danger}`}
        >
          {it.level === 'soon' ? '⚠️' : '🚨'} {it.message}
        </div>
      ))}
    </>
  )
}
