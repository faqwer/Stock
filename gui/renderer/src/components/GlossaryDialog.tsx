import { useEffect, useMemo, useState } from 'react'

// ★ 사전 원본은 **리포 루트**에 있다(`shared/glossary.json`). gui/renderer 안으로 복사하지
//   않는다 — 웹(frontend)이 같은 파일을 읽을 예정이고, 사본을 두면 두 화면의 설명이 갈린다.
//   S2a에서 gui/renderer ↔ frontend/src 결합을 끊었으므로 한쪽 트리에 둘 수도 없다.
//   순수 JSON이라 빌드 결합은 생기지 않는다: vite가 이 번들에 인라인할 뿐이다.
import glossary from '../../../../shared/glossary.json'
import styles from './GlossaryDialog.module.css'

/**
 * 용어 가이드 모달 (단계 2 S8b · 백로그 후보 Q).
 *
 * **왜 필요한가.** 이 화면은 도메인 용어로 빽빽하고 **그중 몇 개는 오해가 곧 돈이다** —
 * `paper`를 실거래로 착각하면 반대 방향의 사고가 나고, 드라이런 목록을 실보유로 읽으면
 * 있지도 않은 포지션을 믿는다. 배지를 늘릴수록 "이게 무슨 뜻인지"가 화면을 읽는 전제가 된다.
 *
 * **문구의 소유자는 이 파일이 아니다.** 각 항목이 `source`로 정의의 출처(SystemDesign ·
 * ARCHITECTURE · 스펙)를 가리키고 화면에도 그대로 보여준다 — 사전이 세 번째 진실이 되면
 * 손절·국면 설명이 설계 문서와 조용히 어긋난다.
 *
 * **투자 자문을 쓰지 않는다**(CLAUDE.md 운영규칙 9). "무엇을 하는 기능인가"까지만 적고
 * "언제 쓰면 좋다"는 넣지 않는다. `scripts/test-glossary.mjs`가 이 규칙을 검사한다.
 *
 * 모달 형태·Esc·바깥 클릭·스크롤 규약은 `MobileQrDialog`와 같다 — 같은 결의 화면을 두
 * 벌 설계하지 않는다.
 */
export default function GlossaryDialog({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState('')

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  // 검색은 별칭(`--dry-run`·`trailPct`·`baseEquityKRW`)까지 받는다 — 사용자가 화면에서 실제로
  // 본 것은 한국어 표제어가 아니라 그 식별자인 경우가 많다.
  const groups = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (q === '') return glossary.groups
    return glossary.groups
      .map((g) => ({
        ...g,
        terms: g.terms.filter((t) =>
          [t.term, t.short, t.body, ...t.aka].some((s) => s.toLowerCase().includes(q)),
        ),
      }))
      .filter((g) => g.terms.length > 0)
  }, [query])

  const hits = groups.reduce((n, g) => n + g.terms.length, 0)

  return (
    <div className={styles.overlay} role="presentation" onClick={onClose}>
      <div
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-label="용어 가이드"
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.head}>
          <h2 className={styles.title}>용어 가이드</h2>
          <button type="button" className={styles.close} onClick={onClose} aria-label="닫기">
            ✕
          </button>
        </div>

        {/* 검색은 제목과 함께 고정된다 — 스크롤을 내린 상태에서도 다시 좁힐 수 있어야 한다. */}
        <div className={styles.searchRow}>
          <input
            className={styles.search}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="용어 검색 (예: 드라이런, trailPct, DOWNTREND)"
            aria-label="용어 검색"
            autoFocus
          />
        </div>

        <div className={styles.body}>
          {hits === 0 && (
            <p className={styles.empty}>
              “{query.trim()}”와(과) 일치하는 용어가 없습니다. 화면에 보이는 낱말이나 영문
              식별자로 다시 찾아보세요.
            </p>
          )}

          {groups.map((g) => (
            <section key={g.id} className={styles.group}>
              <h3 className={styles.groupTitle}>{g.title}</h3>
              <dl className={styles.terms}>
                {g.terms.map((t) => (
                  <div key={t.id} className={styles.entry}>
                    <dt className={styles.term}>
                      {t.term}
                      {t.aka.length > 0 && (
                        <span className={styles.akaRow}>
                          {t.aka.map((a) => (
                            <code key={a} className={styles.aka}>
                              {a}
                            </code>
                          ))}
                        </span>
                      )}
                    </dt>
                    <dd className={styles.def}>
                      <p className={styles.short}>{t.short}</p>
                      <p className={styles.long}>{t.body}</p>
                      {/* 출처를 화면에 남긴다 — 설명이 미심쩍을 때 원문을 찾아갈 자리다. */}
                      <p className={styles.source}>출처 · {t.source}</p>
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}

          <p className={styles.footnote}>
            투자 자문이 아닙니다. 이 설명은 <strong>시스템이 무엇을 하는가</strong>만 다루며,
            모의투자 성과는 실거래를 보장하지 않습니다.
          </p>
        </div>
      </div>
    </div>
  )
}
