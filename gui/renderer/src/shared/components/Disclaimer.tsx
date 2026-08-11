import styles from './Disclaimer.module.css'

interface Props {
  text: string
}

export default function Disclaimer({ text }: Props) {
  return (
    <aside className={styles.disclaimer} role="note" aria-label="투자 면책 고지">
      <span className={styles.icon} aria-hidden="true">[!]</span>
      {text}
    </aside>
  )
}
