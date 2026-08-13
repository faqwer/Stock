import { useEffect, useMemo, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { Disclaimer } from '../components/Disclaimer'
import { SafetyBanners } from '../components/SafetyBanners'
import { StatusBar } from '../components/StatusBar'
import { ThemeToggle } from '../components/ThemeToggle'
import { LOG_LIMIT, useDaemonLogs } from '../hooks/useDaemonLogs'
import type { Theme } from '../hooks/useTheme'
import { timeLabel } from '../lib/format'
import type { Freshness } from '../lib/freshness'
import type { DaemonHeartbeat, DaemonLog } from '../lib/types'
import panels from '../components/panels.module.css'
import main from './Main.module.css'
import styles from './Logs.module.css'

interface Props {
  client: SupabaseClient
  onBack: () => void
  theme: Theme
  onCycleTheme: () => void
  /**
   * 아래 넷은 메인이 이미 계산한 값이다 — 로그 화면이 다시 조회하지 않는다(§7 표시용).
   * 자체 `useHeartbeat`를 부르면 폴러가 두 배가 되고, 두 화면이 서로 다른 나이를 주장한다.
   */
  hb: DaemonHeartbeat | null
  freshness: Freshness
  positionCount: number | null
  dryRun: boolean
}

/** scope는 nullable이다(`0001_init.sql:34`). 칩 키를 문자열로 통일하고 표시만 바꾼다. */
const NO_SCOPE = ''
const NO_SCOPE_LABEL = '구분 없음'

/**
 * 데몬 경보 로그 화면 — 단계 2 S7.
 *
 * **목적은 원격 지원이다**(§8.3). "이 화면 캡처해서 보내줘"로 문제를 파악할 수 있어야 하므로,
 * 값을 예쁘게 요약하지 않고 **시각·레벨·scope·원문·detail을 그대로** 보인다.
 *
 * **`dry_run` 축이 없다.** `daemon_logs` 테이블에 그 컬럼이 없다 — 드라이런 세션의 경보도 여기
 * 함께 쌓인다. 메인 화면의 토글과 무관하게 전부 보이는 것이 맞다(§5 표).
 */
export function Logs({
  client,
  onBack,
  theme,
  onCycleTheme,
  hb,
  freshness,
  positionCount,
  dryRun,
}: Props) {
  const { data, error, loading, refreshing, refresh, fetchedAt } = useDaemonLogs(client)
  const [scope, setScope] = useState<string | null>(null) // null = 전체

  // 메인에서 아래쪽까지 스크롤한 채 들어오면 로그 화면도 그 위치에서 열린다.
  // ★ 반드시 블록 본문이다 — 화살표 축약으로 쓰면 `scrollTo`의 반환값이 cleanup 함수로
  //   넘어가고, 화면을 닫을 때 React가 그걸 호출하려다 죽는다(`destroy is not a function`).
  //   타입 검사는 통과한다(`EffectCallback`이 `void`를 허용한다) — 런타임에서만 드러난다.
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [])

  const list = data ?? []

  // scope 목록은 **조회된 200건에서 뽑는다** — 별도 질의를 하지 않는다. 화면에 없는 scope를
  // 필터로 제시하면 눌러도 빈 목록이 나온다.
  const scopes = useMemo(() => {
    const seen = new Set<string>()
    for (const l of list) seen.add(l.scope ?? NO_SCOPE)
    return Array.from(seen).sort()
  }, [list])

  const shown = scope == null ? list : list.filter((l) => (l.scope ?? NO_SCOPE) === scope)

  // 새로고침 후 그 scope의 로그가 200건 밖으로 밀려나면 선택이 허공을 가리킨다.
  const filterEmpty = scope != null && list.length > 0 && shown.length === 0

  return (
    <div className={main.page}>
      <header className={main.header}>
        <div className={main.headerTop}>
          <h1 className={main.title}>데몬 로그</h1>
          <div className={main.headerActions}>
            <ThemeToggle theme={theme} onCycle={onCycleTheme} />
            <button type="button" className={main.signOut} onClick={onBack}>
              ← 뒤로
            </button>
          </div>
        </div>
        {/* ★ 모드·하트비트는 모든 화면에 있다(§7). 로그를 읽는 몇 분 사이에 데몬이 죽어도
            이 줄과 아래 배너가 계속 말한다. */}
        <StatusBar hb={hb} freshness={freshness} />

        <p className={styles.lead}>
          경고·오류 최근 {LOG_LIMIT}건입니다. 구분 필터도 이 {LOG_LIMIT}건 안에서 거릅니다. 자동으로
          갱신하지 않습니다 — 문제가 생기면 이 화면을 캡처해 보내면 됩니다.
          {fetchedAt != null && <span className={styles.fetchedAt}>조회 {timeLabel(fetchedAt)}</span>}
        </p>
      </header>

      {/* `.banners:empty`가 배너 없을 때 여백까지 접는다 — 메인과 같은 규칙. */}
      <div className={main.banners}>
        <SafetyBanners
          freshness={freshness}
          positionCount={positionCount}
          dryRun={dryRun}
          daemonDryRun={hb?.dry_run ?? null}
        />
      </div>

      <div className={styles.toolbar}>
        <div className={styles.chips}>
          <Chip label="전체" active={scope == null} onClick={() => setScope(null)} />
          {scopes.map((s) => (
            <Chip
              key={s}
              label={s === NO_SCOPE ? NO_SCOPE_LABEL : s}
              active={scope === s}
              onClick={() => setScope(s)}
            />
          ))}
        </div>
        <button
          type="button"
          className={styles.refresh}
          onClick={refresh}
          disabled={loading || refreshing}
        >
          {loading || refreshing ? '불러오는 중…' : '새로고침'}
        </button>
      </div>

      {error && (
        <p className={panels.error}>
          불러오지 못했습니다 — {error}
          {data != null && ' (아래는 마지막으로 읽은 목록입니다)'}
        </p>
      )}

      {loading && <p className={panels.empty}>불러오는 중…</p>}

      {!loading && list.length === 0 && !error && (
        <p className={panels.empty}>
          경고·오류 로그가 없습니다. 데몬이 조용히 돌고 있거나, 아직 한 번도 돌지 않았습니다.
        </p>
      )}

      {filterEmpty && (
        <p className={panels.empty}>
          이 구분의 로그가 없습니다.{' '}
          <button type="button" className={styles.linkButton} onClick={() => setScope(null)}>
            전체 보기
          </button>
        </p>
      )}

      {shown.length > 0 && (
        <ol className={styles.rows}>
          {shown.map((l) => (
            <LogRow key={l.id} log={l} />
          ))}
        </ol>
      )}

      {/* 200건을 꽉 채웠다면 그 앞의 로그는 잘려 있다. 사용자가 "이게 전부"라고 읽으면 안 된다. */}
      {list.length >= LOG_LIMIT && (
        <p className={styles.note}>
          최근 {LOG_LIMIT}건까지만 보입니다. 더 오래된 기록은 PC의 데몬 화면에서 확인하세요.
        </p>
      )}

      <Disclaimer />
    </div>
  )
}

function Chip({
  label,
  active,
  onClick,
}: {
  label: string
  active: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      className={`${styles.chip} ${active ? styles.chipOn : ''}`}
      onClick={onClick}
      aria-pressed={active}
    >
      {label}
    </button>
  )
}

function LogRow({ log }: { log: DaemonLog }) {
  const detail = detailText(log.detail)

  return (
    <li className={styles.row}>
      <div className={styles.rowHead}>
        <LevelBadge level={log.level} />
        <span className={styles.time}>{timeLabel(log.at)}</span>
        {log.scope && <span className={styles.scope}>{log.scope}</span>}
      </div>

      <p className={styles.message}>{log.message}</p>

      {detail != null && (
        <details className={styles.detail}>
          <summary className={styles.detailSummary}>상세</summary>
          <pre className={styles.detailBody}>{detail}</pre>
        </details>
      )}
    </li>
  )
}

/**
 * 스키마상 level은 text다 — 모르는 값이 와도 감추지 않고 그대로 보인다(경보를 삼키지 않는다).
 */
function LevelBadge({ level }: { level: string }) {
  const tone =
    level === 'error' ? panels.toneDanger : level === 'warn' ? panels.toneCaution : panels.toneNeutral
  const label = level === 'error' ? '오류' : level === 'warn' ? '경고' : level
  return <span className={`${panels.badge} ${tone}`}>{label}</span>
}

/** detail은 jsonb라 무엇이든 올 수 있다. 순환 참조 같은 사고에도 화면이 죽지 않게 감싼다. */
function detailText(d: unknown): string | null {
  if (d == null) return null
  try {
    return JSON.stringify(d, null, 2)
  } catch {
    return String(d)
  }
}
