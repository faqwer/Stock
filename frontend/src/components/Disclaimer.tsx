import { DISCLAIMER_TEXT } from '../lib/constants'
import styles from './Disclaimer.module.css'

/**
 * 운영규칙 9 — 모든 산출물에 면책 문구.
 *
 * 화면마다 다시 쓰지 않고 이 컴포넌트 하나를 둔다. 문구는 `lib/constants.ts`가 소유한다.
 */
export function Disclaimer() {
  return <p className={styles.root}>{DISCLAIMER_TEXT}</p>
}
