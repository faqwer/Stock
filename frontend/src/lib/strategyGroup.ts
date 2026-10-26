/**
 * 전략 묶음 · 근거 문구 풀어쓰기 — **순수 함수**(후보 `CY` §2.1·§2.2).
 *
 * 신호 레이더·전략 성과가 같은 규칙으로 행을 묶는다. 두 트리(`frontend/src/lib` ·
 * `gui/renderer/src/shared/lib`)가 **바이트 동일한 복제본**이다(G-CY5) — 그래서 타입을 다른
 * 파일에서 가져오지 않고 필요한 모양만 여기 적는다.
 *
 * ★ **`strategy_tag` 는 전략 이름이 아니다.** `build-plan.mjs::planCandidate` 가 후보마다 조립한
 *   "국면 · 지표 조각"(`UPTREND · 20일선 +2.1% · 5일 +1.5%`)이라 종목마다 값이 다르다 — 그대로
 *   묶으면 종목 하나가 "전략" 하나가 된다(CY 착수 원인). 묶음의 축은 `strategy_key`(v34) 이고,
 *   키가 없는 옛 행만 태그의 **국면 조각**으로 묶는다.
 *
 * ★ **모르는 값을 지어내지 않는다.** 키가 없으면 "전략 기록 없음" 이라고 쓴다 — 국면이나 태그로
 *   전략을 추측하지 않는다.
 */

export interface GroupSource {
  strategy_key?: string | null
  strategy_tag: string | null
}

export interface StrategyNameRow {
  strategy_key: string
  display_name: string
}

/** 묶음 키 — `key:<전략키>` · `regime:<국면조각>` · `untagged`. 사용자 데이터라 접두사로 네임스페이스를 가른다. */
export type GroupKey = string

export const UNTAGGED: GroupKey = 'untagged'

export const REGIME_KO: Record<string, string> = {
  UPTREND: '상승장',
  SIDEWAYS: '횡보장',
  CORRECTION: '조정장',
  DOWNTREND: '하락장',
}

const SEP = ' · '

/** 태그의 첫 조각(국면 자리). 비었으면 null. */
export function regimeOfTag(tag: string | null | undefined): string | null {
  if (tag == null) return null
  const head = tag.split(SEP)[0]?.trim() ?? ''
  return head === '' ? null : head
}

/** 행의 묶음 키 — 전략 키 > 국면 > 미분류. */
export function groupKeyOf(row: GroupSource): GroupKey {
  const k = row.strategy_key
  if (k != null && k !== '') return `key:${k}`
  const r = regimeOfTag(row.strategy_tag)
  return r != null ? `regime:${r}` : UNTAGGED
}

/**
 * 전략 키 → 표시 이름. 못 찾으면 키 원문(BI E-1 — "알 수 없음" 으로 접지 않는다).
 * `short` 면 끝의 괄호 보충(`변동성 돌파 (래리 윌리엄스 · k=0.5)` → `변동성 돌파`)을 뗀다 — 표·목록 칸이 2줄로
 * 꺾이지 않게(2026-10-26). 원래 이름은 호출부가 title 로 남긴다. 괄호만 있는 이름은 그대로 둔다.
 */
export function strategyName(key: string, strategies: StrategyNameRow[] | null | undefined, short = false): string {
  const found = strategies?.find((s) => s.strategy_key === key)?.display_name
  const name = found != null && found !== '' ? found : key
  return short ? shortStrategyName(name) : name
}

/** 표시 이름의 끝 괄호 보충을 뗀다(`변동성 돌파 (래리 윌리엄스 · k=0.5)` → `변동성 돌파`). 괄호만 있으면 그대로. */
export function shortStrategyName(name: string): string {
  const cut = name.replace(/\s*\([^()]*\)\s*$/, '')
  return cut !== '' ? cut : name
}

/** 국면 조각 → 한국어(4종) · 그 밖은 원문. */
export function regimeLabel(regime: string): string {
  return REGIME_KO[regime] ?? regime
}

/** 묶음 키 → 원래 이름(짧게 줄이지 않은 라벨) — 화면 title 용. */
export function groupTitle(key: GroupKey, strategies: StrategyNameRow[] | null | undefined): string {
  return key.startsWith('key:') ? strategyName(key.slice(4), strategies) : groupLabel(key, strategies)
}

/** 묶음 키 → 화면 라벨. */
export function groupLabel(key: GroupKey, strategies: StrategyNameRow[] | null | undefined): string {
  if (key.startsWith('key:')) return strategyName(key.slice(4), strategies, true)
  if (key.startsWith('regime:')) return `${regimeLabel(key.slice(7))} · 전략 기록 없음`
  return '미분류'
}

/**
 * 묶음 키 정렬 — 전략(라벨 오름차순) → 국면(라벨 오름차순) → 미분류.
 * **성과순 정렬 금지** — 폴링마다 자리가 바뀌면 방금 누른 줄을 다시 찾아야 한다(T-1b §2 불변식 2).
 */
export function sortGroupKeys(keys: Iterable<GroupKey>, strategies: StrategyNameRow[] | null | undefined): GroupKey[] {
  const rank = (k: GroupKey) => (k.startsWith('key:') ? 0 : k.startsWith('regime:') ? 1 : 2)
  return [...new Set(keys)].sort((a, b) => {
    const d = rank(a) - rank(b)
    if (d !== 0) return d
    return groupLabel(a, strategies).localeCompare(groupLabel(b, strategies), 'ko')
  })
}

/** 부호 있는 퍼센트 문자열(`+2.1` · `−1.2` · `-1.2`) → 숫자. 못 읽으면 null. */
function signedNum(s: string): number | null {
  const v = Number(s.replace('−', '-').replace('+', ''))
  return Number.isFinite(v) ? v : null
}

/**
 * 지표 조각을 사람 말로(§2.2). 국면 조각은 한국어 라벨, 모르는 조각은 **원문 그대로**(버리지 않는다).
 * 태그가 없으면 null.
 *
 * - `20일선 +2.1%` → `20일 평균선보다 2.1% 위` (음수는 `아래`, 0 은 `20일 평균선과 같음`)
 * - `5일 +1.5%` → `최근 5일 +1.5%`
 */
export function plainTagDetail(tag: string | null | undefined): string | null {
  if (tag == null || tag.trim() === '') return null
  const parts = tag.split(SEP).map((p) => p.trim()).filter((p) => p !== '')
  const out = parts.map((p, i) => {
    if (i === 0 && REGIME_KO[p]) return REGIME_KO[p]
    const ma = /^20일선 ([+\-−]?\d+(?:\.\d+)?)%$/.exec(p)
    if (ma) {
      const v = signedNum(ma[1])
      if (v == null) return p
      if (v === 0) return '20일 평균선과 같음'
      return `20일 평균선보다 ${Math.abs(v)}% ${v > 0 ? '위' : '아래'}`
    }
    const d5 = /^5일 ([+\-−]?\d+(?:\.\d+)?)%$/.exec(p)
    if (d5) return `최근 5일 ${d5[1].replace('-', '−')}%`
    return p
  })
  return out.join(SEP)
}

/**
 * 티커 → 종목명 보조 사전(후보 CY §2.4) — 같은 화면이 **이미 읽은** 목록에서만 모은다(새 조회 없음).
 * 주문에 이름이 없는 옛 체결이 티커만 보이지 않게 한다. 앞 목록이 우선이고, 이름이 없으면 넣지 않는다.
 */
export function namesByTicker(
  ...lists: (readonly { ticker: string; name?: string | null }[] | null | undefined)[]
): Record<string, string> {
  const out: Record<string, string> = {}
  for (const list of lists) {
    for (const r of list ?? []) {
      if (r?.ticker && r.name && !(r.ticker in out)) out[r.ticker] = r.name
    }
  }
  return out
}
