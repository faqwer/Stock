/**
 * 상태 동기화 판정 — 순수 함수 (스펙 `AU` · docs/WORK-2026-09-25-au-bidirectional-sync.md R0-1 · R0-10 · R1-4)
 *
 * **I/O 0 · 시계 0.** 이 모듈은 파일도 네트워크도 벽시계도 보지 않는다(§4-3). "더 최신" 을
 * 시각으로 가르지 않는 이유는 §1 결론 (가) — 원격 `updated_at` 은 push 시각이고 PC 시계는
 * 서로 다르다. 그래서 판정 입력은 **내용 해시**뿐이다. `AU-1` 은 결정을 보고만 하고,
 * `AU-2` 가 이 함수들을 그대로 쓴다.
 */

import { createHash } from 'node:crypto'

/** 키를 재귀 정렬한다. **배열 순서는 보존한다** — 국면 전략 배열의 순서가 곧 우선순위다(④ §5.2). */
function canon(v) {
  if (Array.isArray(v)) return v.map(canon)
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])]))
  }
  return v
}

/**
 * 키 순서 무관 · 배열 순서 유관 sha256.
 *
 * 제외 필드는 **최상위의 `updatedAt`(파일 수준)·`updated_at`(행 수준) 뿐이다**(R0-10). 둘 다
 * 쓰기 시각이라 내용이 같아도 매번 바뀐다(데몬이 부팅마다 push). 중첩 객체 안의 같은 이름은
 * 내용의 일부일 수 있으므로 건드리지 않는다.
 */
export function canonicalHash(obj) {
  let top = obj
  if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
    const { updatedAt: _a, updated_at: _b, ...rest } = obj
    top = rest
  }
  // JSON.stringify(undefined) 는 undefined 라 update() 가 던진다 — 부재를 null 과 다른 값으로 둔다.
  return createHash('sha256').update(JSON.stringify(canon(top)) ?? 'undefined').digest('hex')
}

/** sha256 hex 64자인가 — 해시 슬롯에 들어올 수 있는 유일한 모양이다. */
export const isHash = (h) => typeof h === 'string' && /^[0-9a-f]{64}$/.test(h)

/**
 * 3-way 결정 (R1-4 표). 인자는 해시이고 `B` 가 null/undefined 면 기준 부재다.
 *
 * ★ **기준 부재 ∧ L≠R 은 `conflict` 다 — `pull` 로 접지 마라.** 첫 대면에서 어느 쪽이 진전된
 *   상태인지 모른다. 원격을 따르면 새 PC 의 출하 시딩이 기존 PC 의 편집을 덮는다(§9 AU-2 ②).
 * ★ **해시가 아닌 인자는 던진다** (AU-1 리뷰 권고 1). `AU-2` 부터 이 결정이 **쓰기**를 고른다 —
 *   해시 계산을 빠뜨려 양쪽이 `undefined` 면 `L === R` 이 참이 되어 `agree` 로 **기준을 심고**,
 *   그 뒤로는 진짜 차이를 `pull`/`push` 로 읽는다. 조용한 오판보다 시끄러운 실패가 낫다.
 */
export function decide3(L, R, B) {
  if (!isHash(L) || !isHash(R)) {
    throw new Error(`decide3: L·R 는 sha256 hex 64자여야 한다 (L=${String(L).slice(0, 16)} · R=${String(R).slice(0, 16)})`)
  }
  if (B !== null && B !== undefined && !isHash(B)) {
    throw new Error(`decide3: 기준 B 가 해시가 아니다 (B=${String(B).slice(0, 16)}) — 부재는 null 로 넘긴다`)
  }
  if (L === R) return 'agree'
  if (B === null || B === undefined) return 'conflict'
  if (L === B) return 'pull'
  if (R === B) return 'push'
  return 'conflict'
}

/**
 * 원격 데몬이 살아 있는가 (R0-2 ③). **시각은 인자로 받는다** — 이 모듈은 벽시계를 읽지 않는다.
 *
 * ★ **`last_seen_at` 을 못 읽으면 살아 있는 쪽이다(fail-closed).** `Date.parse` 가 NaN 이면
 *   `NaN <= x` 는 false 라 `!(...)` 가 true 가 된다. ⛔ `>` 로 뒤집지 마라 — 뒤집으면 판독 불가
 *   시각이 "죽었다" 가 되어 **다른 PC 데몬이 상태를 움직이는 중에 동기화가 쓴다**(AU-1 리뷰 권고 3).
 *   틀려도 방향은 "동기화 안 함" 이라 손실이 0 이다.
 */
export function remoteDaemonLive(hb, nowMs, windowMs) {
  if (hb?.running !== true) return false
  return !(Date.parse(hb.last_seen_at) <= nowMs - windowMs)
}

/**
 * 같은 모양(미러 행)끼리 필드 단위로 비교한다. `updated_at` 은 비교하지 않는다(R0-10).
 *
 * - `diff`       : 양쪽에 있고 값이 다른 필드
 * - `localOnly`  : 로컬 투영에는 있는데 원격 행에 없는 필드(원격 스키마가 옛 버전 등)
 * - `remoteOnly` : 원격 행에만 있는 필드 — 로컬 투영이 싣지 않으므로 **비교 불가**다
 *                  (⛔ "같음" 으로 접지 마라 · R1-2)
 * - `same`       : diff·localOnly 가 비었다. remoteOnly 는 판정에 넣지 않는다(비교 불가이지 다름이 아니다)
 */
export function diffRow(local, remote) {
  const skip = (k) => k === 'updated_at'
  const diff = []
  const localOnly = []
  for (const k of Object.keys(local)) {
    if (skip(k)) continue
    if (!Object.hasOwn(remote, k)) localOnly.push(k)
    else if (canonicalHash({ v: local[k] }) !== canonicalHash({ v: remote[k] })) diff.push(k)
  }
  const remoteOnly = Object.keys(remote).filter((k) => !skip(k) && !Object.hasOwn(local, k))
  return { same: diff.length === 0 && localOnly.length === 0, diff, localOnly, remoteOnly }
}

/**
 * 행 집합을 키 필드로 짝지어 비교한다. 결과는 키 오름차순.
 *
 * 같은 키가 한쪽에 두 번 나오면 **던진다** — 어느 행을 대조했는지 모르는 보고는 거짓 보고다.
 *
 * @returns {Array<{ key: string, status: 'same'|'diff'|'localOnly'|'remoteOnly',
 *                   local: object|null, remote: object|null, row: ReturnType<typeof diffRow>|null,
 *                   decision: string|null }>}
 *          `decision` 은 양쪽에 있을 때만 `decide3(L, R, base[key])` 이다.
 */
export function compareSets(localRows, remoteRows, keyField, base = {}) {
  const index = (rows, side) => {
    const m = new Map()
    for (const r of rows) {
      const k = r?.[keyField]
      if (typeof k !== 'string' || !k) throw new Error(`${side} 행에 ${keyField} 가 없다: ${JSON.stringify(r).slice(0, 120)}`)
      if (m.has(k)) throw new Error(`${side} 행에 ${keyField}=${k} 가 두 번 있다`)
      m.set(k, r)
    }
    return m
  }
  const L = index(localRows, '로컬')
  const R = index(remoteRows, '원격')
  const keys = [...new Set([...L.keys(), ...R.keys()])].sort()
  return keys.map((key) => {
    const l = L.get(key) ?? null
    const r = R.get(key) ?? null
    if (!r) return { key, status: 'localOnly', local: l, remote: null, row: null, decision: null }
    if (!l) return { key, status: 'remoteOnly', local: null, remote: r, row: null, decision: null }
    const row = diffRow(l, r)
    const lh = canonicalHash(l)
    const rh = canonicalHash(pick(r, Object.keys(l)))
    return { key, status: row.same ? 'same' : 'diff', local: l, remote: r, row, decision: decide3(lh, rh, base?.[key]) }
  })
}

/** 원격 행에서 로컬 투영이 가진 필드만 남긴다 — 해시를 같은 모양끼리 재기 위해서다. */
export function pick(obj, keys) {
  return Object.fromEntries(keys.filter((k) => Object.hasOwn(obj, k)).map((k) => [k, obj[k]]))
}

// ---------------------------------------------------------------------------
// AU-2 — {settings + strategies} 묶음 계획 (R2-2 ~ R2-8)
//
// 투영 함수(`settingsRow`·`strategyRows`)는 **인자로 받는다** — 이 모듈은 `node:crypto` 외에
// 아무것도 import 하지 않는다(G-AU1 ⓓ). 투영 사본을 여기 두면 미러가 실제로 올리는 것과
// 동기화가 재는 것이 갈라진다(R1-1).
// ---------------------------------------------------------------------------

const REGIMES = ['uptrend', 'sideways', 'correction']

/**
 * 투영 왕복 손실 (R2-2). 원천 객체와 투영 행을 **필드 합집합**으로 비교해 값이 바뀐 필드를 낸다.
 * 빈 배열이면 무손실이다. `updatedAt`·`updated_at` 은 쓰기 시각이라 제외한다(R0-10).
 *
 * 투영이 **생략한** 필드(손상 컬럼 가드 · `[]` 배열)도, **세탁한** 필드(`Number(v)||0`·`??0` ·
 * `"12"` → 12)도, 원천에 없는데 투영이 **지어낸** 필드(`active` 부재 → true)도 전부 걸린다 —
 * 셋 다 "원격이 로컬을 표현하지 못한다" 이고, 그 상태로 pull·push 하면 세탁된 값이 반대편에
 * 굳는다(AU-1 리뷰 권고 2 — 세탁 뒤의 '같음' 을 믿지 않는다).
 */
export function roundTripLoss(src, row) {
  if (!src || typeof src !== 'object') return ['(원천 없음)']
  if (!row || typeof row !== 'object') return ['(투영 행 없음)']
  const skip = (k) => k === 'updated_at' || k === 'updatedAt'
  const keys = [...new Set([...Object.keys(src), ...Object.keys(row)])].filter((k) => !skip(k)).sort()
  return keys.filter((k) => canonicalHash({ v: src[k] }) !== canonicalHash({ v: row[k] }))
}

/** settings 가 가리키는 전략 키 전부(단수 3 + 배열 원소 + 하락장 매핑 원소 · CN-4 R11-1). */
export function referencedKeys(settings) {
  const out = []
  for (const p of REGIMES) {
    out.push(settings?.[`${p}_strategy_key`])
    const arr = settings?.[`${p}_strategy_keys`]
    if (Array.isArray(arr)) out.push(...arr)
  }
  const dt = settings?.[DT_COL]
  if (Array.isArray(dt)) out.push(...dt)
  return out
}

/**
 * CN-4 R11 — 하락장 매핑 컬럼. 원격이 아직 **표현·보유하지 못한** 경우(v32 미만 = 투영이 컬럼을 못 싣는다 ·
 * 원격 값 `null` = 0032 직후 아직 안 올림)엔 settings 의 왕복 손실·해시·pull 에서 이 키를 **제외**한다.
 * 버전·미전송 때문에 빠진 것이지 손상이 아니다 — 세면 settings 묶음 전체가 unsyncable/첫 대면 충돌로 막힌다.
 * ⛔ 이 제외를 지우지 마라. ⛔ `PROJECTION_VERSION` 을 올려 피하지 마라(전 설치의 기준이 무효가 된다).
 * 투영 가능 여부는 투영 자신에게 묻는다(버전 상수 사본 금지 · 이 모듈은 map.mjs 를 import 하지 않는다).
 */
const DT_COL = 'downtrend_strategy_keys'
const dtProjectable = (settingsRow, schemaVersion) => {
  const probe = settingsRow({ id: 1, [DT_COL]: [] }, schemaVersion, null)
  return !!probe && Object.hasOwn(probe, DT_COL)
}
const withoutDt = (obj) => {
  if (!obj || typeof obj !== 'object' || !Object.hasOwn(obj, DT_COL)) return obj
  const { [DT_COL]: _omit, ...rest } = obj
  return rest
}

/**
 * 닫힘 검사 (R2-5). settings 가 가리키는 키 중 **전략 맵에 없는 것**을 낸다.
 * 판정은 `settingsRow` 의 배열 가드와 같다 — 키가 있는 것만으로는 부족하고 값 객체의
 * `strategy_key` 가 그 키와 같아야 한다(다르면 미러가 다른 키로 올린다).
 * ⛔ 빠진 원소를 **걸러 쓰지 마라** — 규칙 10 이 비우면 그 국면 신규 진입이 멈춘다.
 */
export function closureMissing(settings, strategies) {
  const miss = referencedKeys(settings).filter((k) => typeof k !== 'string' || strategies?.[k]?.strategy_key !== k)
  return [...new Set(miss.map(String))]
}

/**
 * 전략 키 하나의 결정 (R2-4 부재 규칙). 인자는 해시이고 null 이 부재다.
 *
 * - 원격에 없음 → `push` — 원격은 행을 지우지 않으므로(§1 #7) 부재는 "아직 안 올림" 뿐이다.
 * - 로컬에 없음 + 기준 있음 → `deleted-local` — 이 PC 가 지웠다. 무변경(원격 행은 남는다).
 * - 로컬에 없음 + 기준 없음 → `remote-only` — 다른 PC 가 만들었거나 지운 잔재. 호출자가
 *   **pull 결과 settings 가 참조할 때만** `pull` 로 올린다.
 * - 양쪽 있음 → `decide3`.
 */
export function strategyKeyAction(lh, rh, bh) {
  if (lh && !rh) return 'push'
  if (!lh && rh) return bh ? 'deleted-local' : 'remote-only'
  if (!lh && !rh) throw new Error('strategyKeyAction: 양쪽 다 없는 키는 판정 대상이 아니다')
  return decide3(lh, rh, bh ?? null)
}

/**
 * 두 파일 쓰기 순서 (R2-6). rename 2번 사이의 **중간 상태도 닫혀 있는** 순서를 고른다.
 * `null` = 어느 순서로도 중간이 닫히지 않는다 → 묶음 무변경 · 충돌.
 */
export function writeOrder({ settingsChanged, strategiesChanged, stratFirstClosed, settingsFirstClosed }) {
  if (!settingsChanged || !strategiesChanged) {
    return settingsChanged ? 'settings' : strategiesChanged ? 'strategies' : 'none'
  }
  if (stratFirstClosed) return 'strategies-first'
  if (settingsFirstClosed) return 'settings-first'
  return null
}

/** `--adopt` 는 **양쪽에 다 있고 다른 항목**의 결정만 바꾼다(R2-8). 부재 규칙은 그대로 지난다. */
function adoptOverride(action, adopt) {
  if (!adopt || !['pull', 'push', 'conflict'].includes(action)) return action
  return adopt === 'local' ? 'push' : 'pull'
}

/**
 * {settings + strategies} 묶음 계획. **I/O 0** — 판독은 호출자가 끝내고 넘긴다.
 *
 * @param {object} p
 * @param {number} p.schemaVersion 원격 스키마 버전(투영 컬럼이 갈린다)
 * @param {{ settings: object|null, strategies: object|null }} p.local `loadSettings()`·`loadStrategies()` 결과
 * @param {{ settings: object|null, strategies: object[] }} p.remote 원격 행
 * @param {{ settings: string|null, strategies: Record<string,string> }|null} p.base 기준(부재 = null)
 * @param {'local'|'remote'|null} p.adopt 사람이 고른 채택 방향(R2-9 · ⛔ 기본값 없음)
 * @param {string[]} p.removedKeys `S6_REMOVED_STRATEGY_KEYS` — 로컬에 절대 쓰지 않는다(규칙 11)
 * @param {{ settingsRow: Function, strategyRows: Function }} project 미러 투영(`map.mjs`)
 */
export function planConfig({ schemaVersion, local, remote, base = null, adopt = null, removedKeys = [] }, { settingsRow, strategyRows }) {
  const unsyncable = []
  const conflicts = []
  const items = []
  const out = () => ({
    status: unsyncable.length > 0 ? 'unsyncable' : conflicts.length > 0 ? 'conflict' : 'ok',
    unsyncable,
    conflicts,
    firstEncounter: base === null && items.some((i) => i.action === 'conflict'),
    items,
    next: { settings: null, strategies: null },
    push: { settings: null, strategies: [] },
    order: null,
  })

  const lSet = local?.settings ?? null
  const lMap = local?.strategies ?? null
  if (!lSet) unsyncable.push('로컬 settings 없음 — 데몬을 한 번 띄워 시딩한 뒤 다시 실행')
  if (!lMap) unsyncable.push('로컬 strategies 없음 — 데몬을 한 번 띄워 시딩한 뒤 다시 실행')
  if (!lSet || !lMap) return out()

  // 전략 1개의 투영. 키와 값의 strategy_key 가 다르면 미러가 다른 키로 올리므로 투영 불가다.
  const projStrategy = (k, obj) => {
    const [row] = strategyRows({ [k]: obj }, schemaVersion)
    return row && row.strategy_key === k ? row : null
  }
  // CN R12 — 원격 스키마가 아직 표현하지 못하는 행(하락장 전용 전략 · v31 미만)은 **동기화 대상 밖**이다.
  //   투영이 버전 때문에 생략한 것이지 손상이 아니므로 unsyncable 로 세지 않고(세면 묶음 전체가 막힌다),
  //   push 하지도 않는다(23514). 로컬 값은 `nextMap = { ...lMap }` 이 그대로 보존한다.
  const versionOmitted = (k, obj) =>
    strategyRows({ [k]: obj }, schemaVersion).length === 0 && strategyRows({ [k]: obj }, Infinity).length > 0
  // 전략 컬럼 목록은 투영 자신에서 뽑는다 — 목록 사본을 두면 투영과 갈라진다.
  const cols = Object.keys(strategyRows({ p: { strategy_key: 'p' } })[0]).filter((c) => c !== 'updated_at')

  const lRows = {}
  for (const [k, obj] of Object.entries(lMap)) {
    if (versionOmitted(k, obj)) continue
    const row = projStrategy(k, obj)
    const loss = row ? roundTripLoss(obj, row) : ['strategy_key']
    if (loss.length > 0) unsyncable.push(`로컬 전략 ${k} 가 투영 왕복에서 바뀐다 [${loss.join(', ')}] — 손상은 고치지 않는다(GUI 전략 탭에서 수정)`)
    else lRows[k] = row
  }
  const lSetRow = settingsRow(lSet, schemaVersion, lMap)
  // CN-4 R11-2 — 원격이 하락장 매핑을 아직 표현·보유하지 못하면 이 키를 비교·왕복·pull 에서 뺀다.
  const rSet0 = remote?.settings ?? null
  const dtRepresentable = dtProjectable(settingsRow, schemaVersion)
  const omitDt = !dtRepresentable || (rSet0 !== null && typeof rSet0 === 'object' && rSet0[DT_COL] == null)
  const cut = (o) => (omitDt ? withoutDt(o) : o)
  const setLoss = lSetRow ? roundTripLoss(cut(lSet), cut(lSetRow)) : ['(행 전체 — 단수 키가 전략 맵에 없다)']
  if (setLoss.length > 0) unsyncable.push(`로컬 settings 가 투영 왕복에서 바뀐다 [${setLoss.join(', ')}] — 빈 배열·손상 값은 원격이 표현하지 못한다(GUI 전략 탭에서 고치면 해소)`)

  // 원격은 신뢰 경계다 — 키가 없거나 두 번 나오면 무엇과 대조했는지 모르는 계획이 된다.
  const rMap = new Map()
  for (const r of remote?.strategies ?? []) {
    const k = r?.strategy_key
    if (typeof k !== 'string' || !k) throw new Error(`원격 strategies 행에 strategy_key 가 없다: ${JSON.stringify(r).slice(0, 120)}`)
    if (rMap.has(k)) throw new Error(`원격 strategies 에 ${k} 가 두 번 있다`)
    rMap.set(k, r)
  }
  const rSet = remote?.settings ?? null
  if (rSet !== null && (typeof rSet !== 'object' || rSet.id !== 1)) throw new Error('원격 settings 행이 id=1 객체가 아니다')
  if (unsyncable.length > 0) return out()

  // ── settings
  const hashRow = cut(lSetRow)
  const lh = canonicalHash(hashRow)
  const rh = rSet ? canonicalHash(pick(rSet, Object.keys(hashRow))) : null
  let sAction = rSet ? decide3(lh, rh, base?.settings ?? null) : 'push'
  if (rSet) sAction = adoptOverride(sAction, adopt)
  // CN-4 R11-2ⓒ — 원격이 컬럼을 표현할 수 있는데 값이 null(아직 안 올림)이면 agree 를 push 로 올린다
  //   (전략 행 부재 → push 와 같은 R2-4 규약). 올릴 값이 있을 때만(로컬 투영에 컬럼이 실릴 때).
  if (sAction === 'agree' && rSet && dtRepresentable && rSet[DT_COL] == null && Object.hasOwn(lSetRow, DT_COL)) sAction = 'push'
  items.push({ kind: 'settings', key: 'settings', action: sAction })
  const settingsPull = sAction === 'pull'
  // 로컬에만 있는 키는 보존하고 원격 컬럼만 교체한다(R2-3). 제외된 하락장 매핑은 원격에서 가져오지 않는다(R11-2ⓑ).
  const nextSettings = settingsPull
    ? { ...lSet, ...pick(rSet, Object.keys(hashRow).filter((c) => c !== 'updated_at')) }
    : lSet

  // ── strategies (키 단위)
  const refs = new Set(referencedKeys(nextSettings))
  const nextMap = { ...lMap }
  const pulled = []
  for (const k of [...new Set([...Object.keys(lRows), ...rMap.keys()])].sort()) {
    const lrow = lRows[k] ?? null
    const rrow = rMap.get(k) ?? null
    const klh = lrow ? canonicalHash(lrow) : null
    const krh = rrow ? canonicalHash(pick(rrow, lrow ? Object.keys(lrow) : cols)) : null
    let a = strategyKeyAction(klh, krh, base?.strategies?.[k] ?? null)
    if (klh && krh) a = adoptOverride(a, adopt)
    if (a === 'remote-only' && refs.has(k)) a = 'pull'
    // 규칙 11 — 지운 출하 전략은 어떤 경로로도 되살리지 않는다. 참조되면 아래 닫힘이 막는다.
    if (a === 'pull' && removedKeys.includes(k)) a = 'ignored-removed'
    items.push({ kind: 'strategy', key: k, action: a })
    if (a !== 'pull') continue
    const obj = pick(rrow, cols)
    const row = projStrategy(k, obj)
    const loss = row ? roundTripLoss(obj, row) : ['strategy_key']
    if (loss.length > 0) unsyncable.push(`원격 전략 ${k} 가 투영 왕복에서 바뀐다 [${loss.join(', ')}] — 받지 않는다`)
    else {
      nextMap[k] = obj
      pulled.push(k)
    }
  }
  for (const i of items) {
    if (i.action !== 'conflict') continue
    conflicts.push(`${i.kind === 'settings' ? 'settings' : `전략 ${i.key}`}: 로컬·원격이 모두 기준과 다르다${base === null ? ' (기준 없음 — 첫 대면)' : ''}`)
  }
  if (unsyncable.length > 0 || conflicts.length > 0) return out()

  // ── 닫힘 (R2-5) · 원격 settings 왕복 (R2-2) · 쓰기 순서 (R2-6)
  const miss = closureMissing(nextSettings, nextMap)
  if (miss.length > 0) conflicts.push(`닫힘 위반 — settings 가 가리키는 전략이 로컬에 없다: ${miss.join(', ')} (R2-5)`)
  // 닫힘이 깨졌으면 왕복 검사는 건너뛴다 — 투영이 무효 원소 컬럼을 생략해 사유가 흐려진다.
  if (settingsPull && miss.length === 0) {
    const row = settingsRow(nextSettings, schemaVersion, nextMap)
    const loss = row ? roundTripLoss(cut(nextSettings), cut(row)) : ['(행 전체)']
    if (loss.length > 0 || canonicalHash(cut(row)) !== rh) unsyncable.push(`원격 settings 가 투영 왕복에서 바뀐다 [${loss.join(', ')}] — 받지 않는다`)
  }
  const order = writeOrder({
    settingsChanged: settingsPull,
    strategiesChanged: pulled.length > 0,
    stratFirstClosed: closureMissing(lSet, nextMap).length === 0,
    settingsFirstClosed: closureMissing(nextSettings, lMap).length === 0,
  })
  if (order === null) conflicts.push('쓰기 순서 — 어느 순서로도 두 파일 사이의 중간 상태가 닫히지 않는다 (R2-6)')

  const r = out()
  if (r.status !== 'ok') return r
  r.order = order
  r.next = { settings: settingsPull ? nextSettings : null, strategies: pulled.length > 0 ? nextMap : null }
  r.push = {
    settings: sAction === 'push' ? lSetRow : null,
    strategies: items.filter((i) => i.kind === 'strategy' && i.action === 'push').map((i) => lRows[i.key]),
  }
  return r
}

/**
 * 데몬 부팅 push 게이트 (R2-7). 막아야 하면 사유, 아니면 null.
 *
 * `pull`·`conflict`(첫 대면 포함)에 더해 **`unsyncable` 도 막는다** — 투영이 손실인 로컬을
 * push 하면 세탁된 값(생략되지 않은 나머지 컬럼 포함)이 원격을 덮고, 다른 PC 가 다음 동기화에서
 * 그것을 `pull` 한다. R2-7 이 막으려는 것과 같은 결과다. 대가는 표시 축뿐이다(매매 무관).
 */
export function configPushBlocked(plan) {
  if (plan.status !== 'ok') return `${plan.status} — ${[...plan.unsyncable, ...plan.conflicts].join(' · ')}`
  const pulls = plan.items.filter((i) => i.action === 'pull').map((i) => i.key)
  if (pulls.length > 0) return `원격이 앞서 있다(pull: ${pulls.join(', ')}) — sync-state 로 받은 뒤 push 된다`
  return null
}

/**
 * 기준 해시 (R0-9). 커밋 **뒤** 다시 읽은 로컬로 계산한다 — 다음 실행의 L 과 같은 식이다.
 * `remoteDowntrendNull` — 커밋 뒤에도 원격 하락장 매핑이 `null` 이면(이번 실행이 그 컬럼을 올리지 않음)
 * 제외 모양으로 잰다(CN-4 R11-2ⓓ · 다음 실행의 L 이 같은 모양이다).
 */
export function configHashes({ schemaVersion, settings, strategies, remoteDowntrendNull = false }, { settingsRow, strategyRows }) {
  const hashes = {}
  for (const row of strategyRows(strategies, schemaVersion)) hashes[row.strategy_key] = canonicalHash(row)
  const row = settingsRow(settings, schemaVersion, strategies)
  return { settings: row ? canonicalHash(remoteDowntrendNull ? withoutDt(row) : row) : null, strategies: hashes }
}

/**
 * 텔레그램 본문 (R0-5). **변경 0 · 충돌 0 · 실패 0 이면 null** — 보내지 않는다
 * (거짓 경고가 진짜 경고를 죽인다). 첫 줄이 무엇/왜를 말한다.
 */
export function syncMessage({ pulls = 0, pushes = 0, blocked = 0, failure = null, lines = [] }) {
  if (pulls === 0 && pushes === 0 && blocked === 0 && !failure) return null
  // 후보 BK — 정례 보고는 📊 · 실패는 ⚠️(매매·감시는 계속). 첫 줄 30자 안에 들도록 방향을 받음/보냄으로 줄였다.
  const counts = `받음 ${pulls} · 보냄 ${pushes} · 충돌 ${blocked}`
  // failure 는 사람 말 분류만 받는다(후보 BK §4.3) — 원 예외·경로·URL 은 호출자(sync-state)가 로그·sync-last 로 남긴다.
  if (failure) return ['⚠️ 상태 동기화 실패', `원인: ${failure}`, counts, '→ 상세는 GUI 제어 탭의 상태 동기화 배지에서 확인하세요', ...lines].join('\n')
  return [`📊 상태 동기화 — ${counts}`, ...lines].join('\n')
}

// ---------------------------------------------------------------------------
// AU-3 — {positions} 묶음 계획 (R3-2 ~ R3-8) · {regime} 묶음 계획 (R3-11)
//
// "더 최신" 의 원천은 벽시계가 아니다(§1 결론 (가)): 포지션은 `holdingDays`(재배치만 올리는 단조
// 논리 시계) + 손절선 max + **KIS 잔고 중재**, 국면은 `asOfDate`(거래일 문자열).
// ---------------------------------------------------------------------------

/** `positions.doc`·`regime.hysteresis_base` 가 있는 스키마(0022). `map.mjs::SYNC_DOC_SCHEMA_VERSION` 과 같은 값이다(G-AU3 ⓘ 가 대조). */
export const SYNC_DOC_SCHEMA = 22

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

/**
 * 손절가 판독. 무감시(부재·null)는 null, 유효한 양수는 그 값, **그 밖은 손상**(undefined).
 * 손상을 null 로 접지 않는다 — 접으면 max 가 반대편 값으로 "무감시 해소" 를 해 버린다(손상은 고치지 않는다).
 */
function stopOf(doc) {
  const p = doc?.stopLoss?.price
  if (p === null || p === undefined) return null
  return Number.isFinite(p) && p > 0 ? p : undefined
}

/** 포지션 문서 하나의 모양 검사. 위반 사유 목록(빈 배열 = 통과). 원격 `doc` 은 신뢰 경계다. */
function positionDocProblems(d) {
  if (!d || typeof d !== 'object' || Array.isArray(d)) return ['문서가 객체가 아니다']
  const out = []
  if (typeof d.ticker !== 'string' || !d.ticker) out.push('ticker')
  if (typeof d.entryDate !== 'string' || !ISO_DATE.test(d.entryDate)) out.push(`entryDate=${JSON.stringify(d.entryDate)}`)
  if (!Number.isInteger(d.holdingDays) || d.holdingDays < 0) out.push(`holdingDays=${JSON.stringify(d.holdingDays)}`)
  if (!Number.isInteger(d.qty) || d.qty <= 0) out.push(`qty=${JSON.stringify(d.qty)}`)
  if (stopOf(d) === undefined) out.push(`stopLoss.price=${JSON.stringify(d.stopLoss?.price)}`)
  return out
}

/**
 * R3-6 확대 (2026-09-29 사용자 판정 "막는다") — **원격에서 온 문서**(추가 · holdingDays 로 채택)가 받는 순간
 * 청산을 일으키는가. 사유 문자열 또는 null.
 *
 * - 현재가가 0·비유한수(판독 불가)면 판정할 수 없으니 막는다(안전 방향).
 * - 손절선 ≥ 현재가 → 다음 tick 손절 시장가 매도.
 * - 활성 트레일링 스톱의 발동가(`peakPrice*(1-trailPct/100)`) ≥ 현재가 → 다음 tick 전량 시장가 매도.
 * - 미체결 익절(`!filled`) 중 하나라도 ≤ 현재가(또는 가격이 유한 양수가 아님) → 다음 tick 익절 매도. 체결된 단은 `evaluateHolding` 이 다시
 *   발동하지 않으므로(risk.mjs 의 `!tp.filled`) 재지 않는다 — 재면 1차 익절 뒤 오른 종목이 매번 충돌이 된다.
 * 로컬 문서가 채택된 경우는 부르지 않는다(재배치 STOP_BELOW_CLOSE 로 정당하게 만든 상태일 수 있다).
 */
function remoteDocTrigger(doc, { lastPrice, avgPrice: kisAvg }) {
  if (!(Number.isFinite(lastPrice) && lastPrice > 0)) return `KIS 현재가 ${JSON.stringify(lastPrice)} 판독 불가 — 원격 문서를 검증할 수 없다`
  // ── 일일 손실 한도 입력 (3차 리뷰 차단 · 2026-09-29 사용자 판정 "KIS 값과 대조")
  //   데몬의 `dailyPnlPct` = (실현 + Σ(lastPrice−avgPrice)·qty − 장 시작 이월분 Σ(기준가−avgPrice)·qty) / (현금 + Σavg·qty) 는
  //   (후보 DT — 장부 기준가 잠정값이 같은 문서의 lastPrice(직전 거래일 관측일 때만 · §Q-보완-B)라 장 시작 보유분의 avg 는 분자에서 상쇄되고 분모에만 남는다) **첫 REGULAR 보유 패스가
  //   시세 갱신 전에 파일 값으로** 계산한다 — 원격 문서의 avg 1억 · last 1원 하나가 한도를 트립시켜 전 종목을
  //   시장가로 판다. 그래서 문서가 KIS 값보다 **손실을 크게 보이게 하는 방향**만 막는다(안전 방향은 통과):
  //   - avgPrice 의 위험 방향은 장부 유무로 갈린다. 장부 밖 포지션(오늘 매수 · 기준가 미지 · 장부 없는 날)은 현행 산식이라
  //     높을수록 비율이 나빠진다(∂pct/∂avg = −qty·자산/분모² < 0). 장 시작 보유분은(후보 DT) 분자에서 avg 가 상쇄되고
  //     분모만 남아 반대다(∂pct/∂avg = −pct·qty/분모 — 손실 중이면 > 0 · 낮은 avg 가 분모를 줄여 손실을 키운다).
  //     그래서 두 방향을 다 막는다 — 위로는 KIS 평단 + 0.5원까지만
  //     (KIS `pchs_avg_pric` 소수 자리 반올림 흡수 · 체결평균을 평단으로 쓰므로 정상 차이는 0에 가깝다 ·
  //     executor.mjs 가 매수 체결 시 가중평균한다(BL)). 아래로는 1% 까지(장 시작 보유분의 분모 축소 상한 ·
  //     재배치가 평단으로 본전 손절·익절을 다시 계산하므로(rollover-lines) 터무니없는 값도 막는다).
  //   - lastPrice 는 **비교하지 않고 KIS 현재가로 대체한다**(호출자 · 4차 리뷰 · 2026-09-29). 문서 값은 데몬의
  //     마지막 폴링(15:20 전후) 관측값이라 확정 종가와 시점이 달라, 비교하면 정상 문서가 이틀에 한 번 충돌한다.
  //     대체하면 산식의 현재가 입력이 조작 불가가 되고 허용 폭도 필요 없다(운영규칙 1 — 가격의 원천은 KIS).
  //   KIS 평단이 0·음수·NaN(판독 불가)이면 아래 범위식이 어느 문서 평단으로도 참이 되지 않아 그대로 충돌이다.
  if (!(doc.avgPrice <= kisAvg + AVG_UP_TOL_KRW && doc.avgPrice >= kisAvg * (1 - AVG_DOWN_TOL_PCT / 100))) {
    return `원격 문서 평단 ${doc.avgPrice} ≠ KIS 평단 ${kisAvg} (허용 +${AVG_UP_TOL_KRW}원 · −${AVG_DOWN_TOL_PCT}%) — 일일 손실 판정을 왜곡한다`
  }

  const stop = stopOf(doc)
  if (stop !== null && stop >= lastPrice) return `원격 문서 손절선 ${stop} ≥ KIS 현재가 ${lastPrice}`
  // 미체결 익절 단의 가격이 유한 양수가 아니면 막는다 — 엔진은 `price >= tp.price` 로 비교해서 문자열 "1" 을
  // 숫자로 바꿔 발동한다(거르기만 하면 그 문서가 통과해 받는 순간 익절 매도가 나간다 · 재리뷰 bug:).
  for (const t of Array.isArray(doc.takeProfit) ? doc.takeProfit : []) {
    if (!t || t.filled) continue
    if (typeof t.price !== 'number' || !Number.isFinite(t.price) || t.price <= 0) return `원격 문서 미체결 익절가 ${JSON.stringify(t.price)} 가 유한 양수가 아니다`
    if (t.price <= lastPrice) return `원격 문서 익절가 ${t.price} ≤ KIS 현재가 ${lastPrice}`
  }
  // 트레일링 스톱 — `risk.mjs::evaluateHolding` 의 발동식과 **같은 산식·같은 부등호**다(G-AU3 ⓒ 가 소스·값으로 대조).
  // 활성인데 파라미터를 못 읽으면 발동 여부를 모르니 막는다.
  const ts = doc.trailingStop
  if (ts?.active) {
    const ok = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0
    if (!ok(ts.peakPrice) || !ok(ts.trailPct)) return `원격 문서 트레일링 스톱 파라미터 판독 불가 (peakPrice=${JSON.stringify(ts.peakPrice)} · trailPct=${JSON.stringify(ts.trailPct)})`
    const trigger = ts.peakPrice * (1 - ts.trailPct / 100)
    if (lastPrice <= trigger) return `원격 문서 트레일링 발동가 ${trigger} ≥ KIS 현재가 ${lastPrice}`
  }
  return null
}

/** 원격 문서 평단의 KIS 대조 허용 폭 — 위로 0.5원(반올림) · 아래로 1%. 근거는 remoteDocTrigger 주석. */
const AVG_UP_TOL_KRW = 0.5
const AVG_DOWN_TOL_PCT = 1

/** 원격 문서 추가 모양 검사 (3차 리뷰 권고) — 금액·배열 필드가 숫자·배열이 아니면 받지 않는다. */
function remoteDocShapeProblems(d) {
  const out = []
  const pos = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0
  if (!pos(d.avgPrice)) out.push(`avgPrice=${JSON.stringify(d.avgPrice)}`)
  // lastPrice 는 보지 않는다 — 원격발 문서에서는 KIS 현재가로 대체된다(withKisLastPrice).
  if (d.takeProfit !== undefined && d.takeProfit !== null && !(Array.isArray(d.takeProfit) && d.takeProfit.every((t) => t && typeof t === 'object'))) {
    out.push('takeProfit 가 객체 배열이 아니다')
  } else if (Array.isArray(d.takeProfit)) {
    // 매도 비율 — 엔진은 floor(qty × pct/100) 을 판다. 100 초과면 보유보다 많이, 0 이하·비수치면 NaN·0 주문이다.
    for (const t of d.takeProfit) {
      if ('sellPctOfPosition' in t && !(typeof t.sellPctOfPosition === 'number' && t.sellPctOfPosition > 0 && t.sellPctOfPosition <= 100)) {
        out.push(`takeProfit[].sellPctOfPosition=${JSON.stringify(t.sellPctOfPosition)}`)
      }
    }
  }
  return out
}

/**
 * 원격발 문서의 lastPrice 를 KIS 현재가로 대체한다 (4차 리뷰 · 2026-09-29 · 운영규칙 1).
 * lastPrice 는 전략 상태가 아니라 **관측값**이다(데몬도 첫 보유 패스에서 시세로 덮는다). 바뀐 값은 필드 변경
 * 줄로만 남긴다 — 이것 하나로 알림 조건을 만들지 않는다(추가·채택 자체가 이미 변경이라 호출 경로에서 독립 트리거가 없다).
 */
function withKisLastPrice(id, doc, kisLast, changes) {
  if (doc.lastPrice === kisLast) return doc
  changes.push(`${id}.lastPrice: ${JSON.stringify(doc.lastPrice)} → ${kisLast} (KIS 현재가로 대체 · 관측값)`)
  return { ...doc, lastPrice: kisLast }
}

/**
 * 원격 문서의 eodExit 예약 알림 줄 (2026-09-29 사용자 판정 "예외로 수용"). 정당한 재배치 예약과 구별할 수
 * 없어 받되, 받는 순간 다음 정규장 첫 tick 에 전량 시장가 청산된다는 사실을 알림 맨 앞에 싣는다.
 */
function eodNotice(id, doc) {
  if (!doc.eodExit) return null
  return `⚠️ ${id.split('|')[0]}: 다음 정규장 시가(첫 REGULAR tick) 전량 청산 예정(원격 eodExit · ${doc.eodExit.reason ?? doc.eodExit.type ?? '사유 없음'})`
}

/** 포지션 동일성 (R3-3). 같은 티커라도 진입일이 다르면 다른 포지션(청산 후 재진입)이다. */
const idOf = (d) => `${d.ticker}|${d.entryDate}`

/**
 * 손절선 병합 (R3-5 · 운영규칙 2). `own` 은 택한 문서의 값, `other` 는 진 쪽 값(null = 무감시).
 * 둘 다 null 이면 null(⛔ 지어내지 않는다 · F 조항) · 한쪽 null 이면 다른 쪽 값 · 아니면 큰 값.
 */
export function mergeStop(own, other) {
  if (own === null) return other
  if (other === null) return own
  return Math.max(own, other)
}

/**
 * {positions} 묶음 계획. **I/O 0 · 시계 0.**
 *
 * 두 번 부른다: `broker` 를 null 로 넘기면 KIS 없이 판정할 수 있는 것(스키마·모양·doc 부재·미체결)만
 * 보고 **`status: 'need-broker'`** 를 낸다 — 호출자는 그때만 `getBalance()` 를 1회 부르고 다시 넘긴다.
 * 이미 동기화 불가·충돌이면 KIS 를 부르지 않는다(결과가 바뀌지 않는다). 양쪽 다 비었으면 `ok`(할 일 0 · KIS 0).
 *
 * @param {object} p
 * @param {number} p.schemaVersion
 * @param {object[]} p.local  로컬 `positions.json` 의 positions(파일 부재 = [])
 * @param {object[]} p.remote 원격 행(`dry_run=false` 파티션)
 * @param {Array<{ticker:string, qty:number, lastPrice:number}>|null} p.broker KIS 잔고(qty>0 행) · null = 아직 안 부름
 * @returns {{ status: 'ok'|'unsyncable'|'conflict'|'need-broker', unsyncable: string[], conflicts: string[],
 *             next: object[]|null, push: object[]|null, stopRaises: string[], changes: string[],
 *             pulls: number, pushes: number }}
 *          `next` = 로컬에 쓸 새 positions 배열(무변경 null) · `push` = 원격에 올릴 결과 문서 집합(무변경 null)
 */
export function planPositions({ schemaVersion, local, remote, broker = null }) {
  const unsyncable = []
  const conflicts = []
  const res = (extra = {}) => ({
    status: unsyncable.length > 0 ? 'unsyncable' : conflicts.length > 0 ? 'conflict' : 'ok',
    unsyncable,
    conflicts,
    next: null,
    push: null,
    stopRaises: [],
    notices: [],
    changes: [],
    pulls: 0,
    pushes: 0,
    ...extra,
  })
  if (!Array.isArray(local) || !Array.isArray(remote)) throw new Error('planPositions: local·remote 는 배열이어야 한다')
  if (local.length === 0 && remote.length === 0) return res()
  if (!(schemaVersion >= SYNC_DOC_SCHEMA)) {
    unsyncable.push(`원격 스키마 v${schemaVersion} < ${SYNC_DOC_SCHEMA} — positions.doc 컬럼이 없어 원격이 포지션을 무손실로 표현하지 못한다(마이그레이션 0022 적용 필요)`)
    return res()
  }

  // ── 모양 (R3-2 · 신뢰 경계) — 손상은 고치지 않는다
  const L = new Map()
  for (const d of local) {
    const bad = positionDocProblems(d)
    if (bad.length > 0) unsyncable.push(`로컬 포지션 ${d?.ticker ?? '(티커 없음)'} 모양 위반 [${bad.join(', ')}]`)
    else if (L.has(idOf(d))) unsyncable.push(`로컬 포지션 ${idOf(d)} 가 두 번 있다`)
    else L.set(idOf(d), d)
  }
  const R = new Map()
  for (const row of remote) {
    const t = row?.ticker
    // ⛔ 행 컬럼으로 문서를 재구성하지 않는다(§1 #4 손실) — doc 이 없는 행이 하나라도 있으면 묶음 전체가 불가다.
    if (row?.doc === null || row?.doc === undefined) {
      unsyncable.push(`원격 포지션 ${t ?? '(티커 없음)'} 에 doc 이 없다 — 구 빌드 데몬이 push 한 행(그 PC 에서 새 빌드 데몬을 한 번 띄우면 해소) (R3-2)`)
      continue
    }
    const bad = positionDocProblems(row.doc)
    if (bad.length === 0) bad.push(...remoteDocShapeProblems(row.doc))
    if (row.doc?.ticker !== t) bad.push(`doc.ticker ${JSON.stringify(row.doc?.ticker)} ≠ 행 ticker ${JSON.stringify(t)}`)
    if (row.dry_run !== false) bad.push('dry_run 이 false 가 아니다')
    if (bad.length > 0) unsyncable.push(`원격 포지션 ${t ?? '(티커 없음)'} 모양 위반 [${bad.join(', ')}]`)
    else if (R.has(idOf(row.doc))) unsyncable.push(`원격 포지션 ${idOf(row.doc)} 가 두 번 있다`)
    else R.set(idOf(row.doc), row.doc)
  }
  if (unsyncable.length > 0) return res()

  // ── 미체결 (R3-8) — 체결 수렴은 데몬(resolvePendingOrders) 소유다
  for (const [side, m] of [['로컬', L], ['원격', R]]) {
    for (const [id, d] of m) if (d.pendingOrder) conflicts.push(`${side} 포지션 ${id} 에 미체결 주문이 있다 — 데몬이 체결을 수렴한 뒤 다시 실행 (R3-8)`)
  }
  if (conflicts.length > 0) return res()
  if (broker === null) return res({ status: 'need-broker' })

  // ── KIS 잔고 (R3-7) — 존재·수량의 진실. 신뢰 경계라 모양부터 본다(모르는 모양 = 던짐 = 실패).
  if (!Array.isArray(broker)) throw new Error('KIS 잔고가 배열이 아니다')
  const held = new Map()
  for (const b of broker) {
    if (typeof b?.ticker !== 'string' || !b.ticker || !Number.isInteger(b.qty) || b.qty <= 0 || !Number.isFinite(b.lastPrice) || !Number.isFinite(b.avgPrice)) {
      throw new Error(`KIS 잔고 행 모양 위반: ${JSON.stringify(b).slice(0, 120)}`)
    }
    const h = held.get(b.ticker)
    held.set(b.ticker, { qty: (h?.qty ?? 0) + b.qty, lastPrice: b.lastPrice, avgPrice: b.avgPrice })
  }

  const result = new Map()
  const stopRaises = []
  const changes = []
  const notices = []
  for (const id of [...new Set([...L.keys(), ...R.keys()])].sort()) {
    const l = L.get(id) ?? null
    const r = R.get(id) ?? null
    const h = held.get((l ?? r).ticker) ?? null
    if (l && r && h) {
      // R3-4 — holdingDays 큰 쪽의 문서 전체 · 동률은 로컬. ⛔ updatedAt·lastPriceAt 으로 고르지 않는다.
      const remoteWins = r.holdingDays > l.holdingDays
      const [win, lose] = remoteWins ? [r, l] : [l, r]
      // DN-3 C-3 재리뷰 차단 — 자금 몫은 진입 당시 확정 · 이후 불변(② 불변식 3)이고, C-3 이후 몫 하나가 손절을 끄는 스위치다.
      //   두 문서의 월간 보유 여부가 다르면 받지 않는다(원격 문서 하나가 단기 매매 손절선을 지우는 경로 차단 · R3-6 결 · 가드 강화).
      if ((l.capitalBucket === 'core') !== (r.capitalBucket === 'core')) {
        conflicts.push(`🚫 ${id}: 자금 몫 불변 위반 — 로컬 ${JSON.stringify(l.capitalBucket ?? null)} ≠ 원격 ${JSON.stringify(r.capitalBucket ?? null)} · 포지션 묶음 무변경 (DN-3 C-3)`)
        continue
      }
      const own = stopOf(win)
      // DN-3 C-3 — 월간 보유는 손절 예외라 **병합하지 않는다**(택한 문서의 값 그대로 · 위 가드로 양쪽 다 월간 보유일 때만 도달). 재배치가 지운 옛 −8% 선을
      //   원격 사본이 되살리면 매일 지움↔되살림이 돌고, 종가가 옛 선 아래인 날은 R3-6 충돌로 묶음 전체(단기 매매 포함)가 멈춘다.
      //   ⛔ 원격 문서가 이긴 경우의 가드(remoteDocTrigger)는 그대로다 — 원격발 문서 가드 완화 아님 · 단기 매매 병합 불변.
      //   ⚠️ 술어는 `engine/risk.mjs::stopLossExempt` 와 같은 식이다 — 이 모듈은 I/O 0 · import node:crypto 하나(G-AU1 ⓓ)라
      //      risk.mjs(→ state.mjs fs)를 들여오지 못한다. 동치는 G-DN22 가 잰다(⛔ 식을 넓히지 마라).
      const merged = win.capitalBucket === 'core' ? own : mergeStop(own, stopOf(lose))
      let doc = win
      if (merged !== own) {
        // R3-6 — 진 쪽 값으로 **올라간** 손절선이 현재가 이상이면 받는 순간 시장가 청산이다. 막는다.
        //   택한 문서가 **로컬**이면 그 자신의 손절선은 재판정하지 않는다(재배치 STOP_BELOW_CLOSE 로 정당한 상태) ·
        //   택한 문서가 **원격**이면 아래 remoteDocTrigger 가 문서 자체를 잰다(2026-09-29 사용자 판정).
        if (!(merged < h.lastPrice)) {
          conflicts.push(`${id}: ${remoteWins ? '로컬' : '원격'} 손절선 ${merged} 이 KIS 현재가 ${h.lastPrice} 이상 — 받으면 즉시 청산된다 (R3-6)`)
          continue
        }
        // ⛔ price 외 필드(pct 등)는 섞지 않는다 — 문서 선택(R3-4)이 소유한다.
        doc = { ...win, stopLoss: { ...(win.stopLoss ?? {}), price: merged } }
        stopRaises.push(`🔺 손절선 상향 ${id}: ${own ?? '없음(무감시)'} → ${merged} (${remoteWins ? '로컬' : '원격'} 값이 더 높다)`)
      }
      if (remoteWins) {
        const why = remoteDocTrigger(doc, h)
        if (why) {
          conflicts.push(`🚫 ${id}: ${why} — 받으면 즉시 청산된다 · 포지션 묶음 무변경 (R3-6)`)
          continue
        }
        changes.push(`${id}: 원격 문서 채택 (holdingDays 로컬 ${l.holdingDays} < 원격 ${r.holdingDays})`)
        const n = eodNotice(id, doc)
        if (n) notices.push(n)
        doc = withKisLastPrice(id, doc, h.lastPrice, changes)
      }
      result.set(id, doc)
    } else if (!l && r && h) {
      const why = remoteDocTrigger(r, h)
      if (why) {
        conflicts.push(`🚫 ${id}: ${why} — 받으면 즉시 청산된다 · 포지션 묶음 무변경 (R3-6)`)
        continue
      }
      changes.push(`${id}: 원격 문서 추가 — 다른 PC 가 산 보유 (KIS ${h.qty}주)`)
      const n = eodNotice(id, r)
      if (n) notices.push(n)
      result.set(id, withKisLastPrice(id, r, h.lastPrice, changes))
    } else if (l && !r && !h) {
      // 원격 부재 ∧ 잔고 0 — **양쪽 증거**가 있을 때만 지운다(다른 PC 에서 청산됨).
      changes.push(`${id}: 로컬에서 제거 — 원격 부재 · KIS 잔고 0 (다른 PC 에서 청산됨)`)
    } else if (l) {
      // 로컬 유지 — (로컬·KIS) 원격 부재는 삭제 근거가 아니다 · (로컬·원격·KIS 0) PHANTOM 은 기동 잔고 대조 소유.
      result.set(id, l)
    }
    // (원격만 · KIS 0) = 추가하지 않음 · (KIS 만) = UNTRACKED — 손절선을 모르니 편입하지 않는다(daemon.mjs 사유 승계).
  }

  // 결과 집합 — 티커당 1개 · KIS 보유 티커의 수량 합 = KIS 수량(⛔ 고쳐 쓰지 않는다 · 자동 보정 금지).
  // KIS 0 인 티커(PHANTOM)는 수량 대조 대상이 아니다 — 위 표의 "로컬 유지" 행이고 기동 잔고 대조가 경보한다.
  const byTicker = new Map()
  for (const d of result.values()) byTicker.set(d.ticker, [...(byTicker.get(d.ticker) ?? []), d])
  for (const [t, docs] of byTicker) {
    if (docs.length > 1) conflicts.push(`${t}: 진입일이 다른 포지션 ${docs.length}개 (${docs.map((d) => d.entryDate).join(', ')}) — 같은 티커는 하나여야 한다 (R3-7)`)
    const h = held.get(t)
    const sum = docs.reduce((s, d) => s + d.qty, 0)
    if (h && sum !== h.qty) conflicts.push(`${t}: 수량 ${sum}주 ≠ KIS ${h.qty}주 — 자동 보정하지 않는다 (R3-7)`)
  }
  if (conflicts.length > 0) return res()

  // 불변식 1 (§4-1) — 결과에 남은 로컬 포지션의 손절선이 내려가거나 사라지면 계획 자체가 결함이다(쓰지 않고 던진다).
  //   범위는 **단기 매매 몫**이다(DN-3 C-3 · 운영규칙 2 의 월간 보유 예외) — 월간 보유는 손절선이 없는 것이 정상이라, 배포 전 옛 −8% 선이
  //   남은 PC 가 다른 PC 의 새 문서(null · 더 큰 holdingDays)를 받을 때 던지면 그 PC 의 동기화가 영영 막힌다. 술어는 위 병합 예외와 같은 식.
  for (const [id, d] of result) {
    if (d.capitalBucket === 'core' && L.get(id)?.capitalBucket === 'core') continue
    const before = L.has(id) ? stopOf(L.get(id)) : null
    const after = stopOf(d)
    if (before !== null && !(after !== null && after >= before)) throw new Error(`불변식 1 위반: ${id} 손절선 ${before} → ${after}`)
  }

  // 로컬 순서를 보존하고 새로 들어온 것은 뒤에(동일성 순).
  const next = [
    ...local.filter((d) => result.has(idOf(d))).map((d) => result.get(idOf(d))),
    ...[...result.keys()].filter((id) => !L.has(id)).map((id) => result.get(id)),
  ]
  const same = (a, b) => canonicalHash({ v: a ?? null }) === canonicalHash({ v: b ?? null })
  const remoteByTicker = new Map([...R.values()].map((d) => [d.ticker, d]))
  const pushes = [...new Set([...byTicker.keys(), ...remoteByTicker.keys()])].filter((t) => !same(byTicker.get(t)?.[0], remoteByTicker.get(t))).length
  const pulls = [...new Set([...L.keys(), ...result.keys()])].filter((id) => !same(L.get(id), result.get(id))).length
  return res({ next: pulls > 0 ? next : null, push: pushes > 0 ? next : null, stopRaises, notices, changes, pulls, pushes })
}

const REGIME_VALUES = ['UPTREND', 'SIDEWAYS', 'CORRECTION', 'DOWNTREND']

/** 원격 regime 행 → 로컬 `regime.json` 문서. 이름만 옮긴다(값 변환 0). */
export function regimeDocFromRow(row) {
  return {
    asOfDate: row.trade_date,
    regime: row.regime,
    confidence: row.confidence,
    evidence: row.evidence,
    params: row.params,
    hysteresisBase: row.hysteresis_base,
  }
}

/**
 * {regime} 묶음 계획 (R3-11). **I/O 0 · 시계 0.** 투영(`regimeRow`)은 인자로 받는다(사본 금지).
 *
 * 원격 `trade_date` > 로컬 `asOfDate` → pull(`hysteresis_base` 가 비면 **안 받는다** = 무손실 아님) ·
 * 작으면 push · 같고 내용이 같으면 무변경 · 같고 다르면 충돌. 날짜는 `YYYY-MM-DD` 라 문자열 비교가 곧 날짜 비교다.
 *
 * @returns {{ status: 'ok'|'unsyncable'|'conflict', reasons: string[], action: 'none'|'pull'|'push',
 *             pullDoc: object|null, pushRow: object|null, line: string|null }}
 */
export function planRegime({ schemaVersion, local, remote }, { regimeRow }) {
  const out = (status, extra = {}) => ({ status, reasons: [], action: 'none', pullDoc: null, pushRow: null, line: null, ...extra })
  if (!local && !remote) return out('ok')
  if (!(schemaVersion >= SYNC_DOC_SCHEMA)) {
    return out('unsyncable', { reasons: [`원격 스키마 v${schemaVersion} < ${SYNC_DOC_SCHEMA} — regime.hysteresis_base 컬럼이 없다(마이그레이션 0022 적용 필요)`] })
  }
  // 로컬 무손실 — 투영 왕복에서 값이 바뀌면(세탁·지어낸 필드·싣지 않는 필드) 어느 방향도 하지 않는다(R2-2 승계).
  let lRow = null
  if (local) {
    lRow = regimeRow(local, schemaVersion)
    const loss = lRow ? roundTripLoss(local, regimeDocFromRow(lRow)) : ['asOfDate·regime 누락']
    if (loss.length > 0 || !ISO_DATE.test(local.asOfDate) || !REGIME_VALUES.includes(local.regime)) {
      return out('unsyncable', { reasons: [`로컬 regime.json 이 투영 왕복에서 바뀐다 [${loss.join(', ') || 'asOfDate·regime 형식'}] — 손상은 고치지 않는다`] })
    }
  }
  if (remote) {
    const rRow = regimeRow(regimeDocFromRow(remote), schemaVersion)
    const loss = rRow ? roundTripLoss(pick(remote, Object.keys(rRow)), rRow) : ['trade_date·regime 누락']
    if (loss.length > 0 || !ISO_DATE.test(String(remote.trade_date)) || !REGIME_VALUES.includes(remote.regime)) {
      return out('unsyncable', { reasons: [`원격 regime ${remote.trade_date} 행 모양 위반 [${loss.join(', ') || 'trade_date·regime 형식'}] — 받지 않는다`] })
    }
  }
  const lDate = local?.asOfDate ?? null
  const rDate = remote?.trade_date ?? null
  if (rDate !== null && (lDate === null || rDate > lDate)) {
    if (remote.hysteresis_base === null || remote.hysteresis_base === undefined) {
      return out('unsyncable', { reasons: [`원격 regime ${rDate} 의 hysteresis_base 가 비어 있다 — 무손실이 아니라 받지 않는다 (R3-11)`] })
    }
    const line = `regime: ${lDate ?? '없음'} ${local?.regime ?? ''} → ${rDate} ${remote.regime} · hysteresisBase ${JSON.stringify(local?.hysteresisBase ?? null)} → ${JSON.stringify(remote.hysteresis_base)} (원격→로컬)`
    return out('ok', { action: 'pull', pullDoc: regimeDocFromRow(remote), line })
  }
  if (lDate !== null && (rDate === null || lDate > rDate)) {
    return out('ok', { action: 'push', pushRow: lRow, line: `regime: 원격 ${rDate ?? '없음'} → ${lDate} ${local.regime} (로컬→원격)` })
  }
  if (canonicalHash(lRow) === canonicalHash(pick(remote, Object.keys(lRow)))) return out('ok')
  const d = diffRow(lRow, remote)
  return out('conflict', { reasons: [`regime ${lDate}: 같은 날짜인데 내용이 다르다 [${[...d.diff, ...d.localOnly].join(', ')}] — 무변경 (R3-11)`] })
}

// ---------------------------------------------------------------------------
// AU-5 — {factor} 묶음 계획 (R5-3 ~ R5-5) · 코어 편성 소비 표식
//
// 세대의 원천도 벽시계가 아니다 — `(monthKey, coreScoring.asOfDate)` 문자열 쌍이다. 원격 `updated_at`
// 은 push 시각이라 판정에 쓰지 않는다(§1 결론 (가)).
// ---------------------------------------------------------------------------

/** `factor_snapshot` 테이블이 있는 스키마(0023). 그 전 원격은 이 테이블을 모른다 — 질의조차 하지 않는다. */
export const FACTOR_SYNC_SCHEMA = 23

const MONTH_KEY = /^\d{4}-\d{2}$/

/**
 * 스냅샷 문서 모양 — 위반이면 사유 문자열. 세대 키·소비 표식을 사전식으로 비교하므로 형식이 곧 정합성이다.
 * export 는 재사용용(옛 소비자 `coreShrinkPlan` 은 DN-3 C-3 에서 제거) — ⛔ 세대 정의의 사본을 만들지 마라.
 */
export function factorDocProblem(d) {
  if (!d || typeof d !== 'object' || Array.isArray(d)) return '문서가 객체가 아니다'
  if (typeof d.monthKey !== 'string' || !MONTH_KEY.test(d.monthKey)) return `monthKey 형식 위반 ${JSON.stringify(d.monthKey)}`
  const asOf = d.coreScoring?.asOfDate
  if (typeof asOf !== 'string' || !ISO_DATE.test(asOf)) return `coreScoring.asOfDate 없음·형식 위반 ${JSON.stringify(asOf)}`
  const c = d.consumedOnDate
  // 표식이 형식 밖이면 min 비교가 거짓이 된다 — "소비됨" 을 지울 수 있는 입력은 받지 않는다(불변식 12).
  if (c !== undefined && c !== null && (typeof c !== 'string' || !ISO_DATE.test(c))) return `consumedOnDate 형식 위반 ${JSON.stringify(c)}`
  return null
}

/** 세대 비교 — monthKey 먼저, 같으면 asOfDate. 둘 다 고정 길이 숫자 문자열이라 사전식 = 시간순. */
export function factorGenCmp(a, b) {
  if (a.monthKey !== b.monthKey) return a.monthKey < b.monthKey ? -1 : 1
  const x = a.coreScoring.asOfDate
  const y = b.coreScoring.asOfDate
  return x === y ? 0 : x < y ? -1 : 1
}

/**
 * R5-4 소비 표식 overlay — *"같은 달에 한 번이라도 소비됐으면 소비됨"*.
 * 이른 날짜가 이긴다: `apply-plan` 은 *"null 도 오늘도 아니면 거부"* 라 늦은 날짜(=오늘)를 남기면
 * 어제 편성된 코어의 같은 날 재편성 창이 다시 열린다.
 *
 * 유일한 초기화는 W 가 강제 리밸런싱 세대일 때다(§7.4 · 사용자가 요청한 정당한 소비 초기화) — 그때는
 * **W 와 같은 세대 문서의 소비만** 인정한다. ⛔ 날짜 비교(`>= asOfDate`)로 되돌리지 마라(2026-09-30
 * 사용자 판정): 강제 스냅샷의 asOfDate 는 장후 생성일이라 같은 날 09:03 옛 세대 소비가 살아남아
 * 강제 리밸런싱이 알림 없이 사라진다.
 */
export function overlayConsumed(W, docs) {
  const forced = W.forcedRebalance === true
  const c = docs
    .filter((d) => d && d.monthKey === W.monthKey && (!forced || d.coreScoring?.asOfDate === W.coreScoring.asOfDate))
    .map((d) => d.consumedOnDate ?? null)
    .filter((v) => v !== null)
  return c.length === 0 ? null : c.sort()[0]
}

/**
 * {factor} 묶음 계획 (R5-3 ~ R5-5). **I/O 0 · 시계 0.**
 *
 * @param local  로컬 스냅샷 파일 원문(없으면 null)
 * @param remote 원격 `factor_snapshot` 최신 1행 `{ month_key, doc }`(없으면 null). 원격은 월당 1행이고
 *               최신 행보다 큰 세대는 원격에 없으므로 "같은 달 문서" 는 이 한 행으로 전부다.
 * @returns {{ status: 'ok'|'unsyncable'|'conflict', reasons: string[], localNext: object|null,
 *             pushDoc: object|null, overlayLine: string|null, line: string|null }}
 *   `localNext` 는 **conflict 에서도** 채워질 수 있다 — R5-5 소비 overlay(R0-3 의 유일한 예외).
 */
export function planFactor({ schemaVersion, local, remote }) {
  const out = (status, extra = {}) => ({ status, reasons: [], localNext: null, pushDoc: null, overlayLine: null, line: null, ...extra })
  if (!(schemaVersion >= FACTOR_SYNC_SCHEMA)) {
    // 원격에 테이블이 없다 — 로컬이 없으면 할 일도 없고, 있으면 실어 나를 곳이 없다(AU-3 의 0022 미적용과 같은 결).
    return local
      ? out('unsyncable', { reasons: [`원격 스키마 v${schemaVersion} < ${FACTOR_SYNC_SCHEMA} — factor_snapshot 테이블이 없다(마이그레이션 0023 적용 필요 · 새 빌드 데몬 1회 기동)`] })
      : out('ok')
  }
  if (!local && !remote) return out('ok')
  const reasons = []
  const lp = local ? factorDocProblem(local) : null
  if (lp) reasons.push(`로컬 팩터 스냅샷 ${lp} — 손상은 고치지 않는다`)
  let R = null
  if (remote) {
    const rp = factorDocProblem(remote.doc) ?? (remote.month_key === remote.doc.monthKey ? null : `month_key ${JSON.stringify(remote.month_key)} ≠ doc.monthKey`)
    if (rp) reasons.push(`원격 factor_snapshot ${JSON.stringify(remote.month_key)} ${rp} — 받지 않는다`)
    else R = remote.doc
  }
  if (reasons.length > 0) return out('unsyncable', { reasons })

  const L = local
  const gen = (d) => `(${d.monthKey}, ${d.coreScoring.asOfDate})`
  const strip = ({ consumedOnDate: _c, ...rest }) => rest
  const W = !R ? L : !L ? R : factorGenCmp(L, R) < 0 ? R : L // 동률 → 로컬(R5-3)
  const consumed = overlayConsumed(W, [L, R])
  const was = W.consumedOnDate ?? null
  const overlayLine =
    consumed === was ? null : `코어 소비 표식 ${W.monthKey}: consumedOnDate ${JSON.stringify(was)} → ${JSON.stringify(consumed)} (같은 달 소비 overlay · R5-4)`

  if (L && R && factorGenCmp(L, R) === 0 && canonicalHash(strip(L)) !== canonicalHash(strip(R))) {
    // R5-5 — 같은 날 두 PC 가 각자 편성했다. 문서는 고르지 않지만 소비 표식은 안전 축이라 로컬에 얹는다
    // (로컬 문서의 다른 필드는 원문 그대로 · 원격 무접촉).
    const d = diffRow(strip(L), strip(R))
    return out('conflict', {
      reasons: [`팩터 스냅샷 ${gen(L)}: 같은 세대인데 내용이 다르다 [${[...d.diff, ...d.localOnly, ...d.remoteOnly].join(', ')}] — 문서 무변경 (R5-5)`],
      localNext: consumed === (L.consumedOnDate ?? null) ? null : { ...L, consumedOnDate: consumed },
      overlayLine,
    })
  }
  const next = consumed === was ? W : { ...W, consumedOnDate: consumed }
  const h = canonicalHash(next)
  const localNext = !L || canonicalHash(L) !== h ? next : null
  const pushDoc = !R || canonicalHash(R) !== h ? next : null
  const line = localNext
    ? `팩터 스냅샷: ${L ? gen(L) : '없음'} → ${gen(next)} (원격→로컬)`
    : pushDoc
      ? `팩터 스냅샷: 원격 ${R ? gen(R) : '없음'} → ${gen(next)} (로컬→원격)`
      : null
  return out('ok', { localNext, pushDoc, overlayLine, line })
}
