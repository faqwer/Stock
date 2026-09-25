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

/** settings 가 가리키는 전략 키 전부(단수 3 + 배열 원소). */
export function referencedKeys(settings) {
  const out = []
  for (const p of REGIMES) {
    out.push(settings?.[`${p}_strategy_key`])
    const arr = settings?.[`${p}_strategy_keys`]
    if (Array.isArray(arr)) out.push(...arr)
  }
  return out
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
    const [row] = strategyRows({ [k]: obj })
    return row && row.strategy_key === k ? row : null
  }
  // 전략 컬럼 목록은 투영 자신에서 뽑는다 — 목록 사본을 두면 투영과 갈라진다.
  const cols = Object.keys(strategyRows({ p: { strategy_key: 'p' } })[0]).filter((c) => c !== 'updated_at')

  const lRows = {}
  for (const [k, obj] of Object.entries(lMap)) {
    const row = projStrategy(k, obj)
    const loss = row ? roundTripLoss(obj, row) : ['strategy_key']
    if (loss.length > 0) unsyncable.push(`로컬 전략 ${k} 가 투영 왕복에서 바뀐다 [${loss.join(', ')}] — 손상은 고치지 않는다(GUI 전략 탭에서 수정)`)
    else lRows[k] = row
  }
  const lSetRow = settingsRow(lSet, schemaVersion, lMap)
  const setLoss = lSetRow ? roundTripLoss(lSet, lSetRow) : ['(행 전체 — 단수 키가 전략 맵에 없다)']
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
  const lh = canonicalHash(lSetRow)
  const rh = rSet ? canonicalHash(pick(rSet, Object.keys(lSetRow))) : null
  let sAction = rSet ? decide3(lh, rh, base?.settings ?? null) : 'push'
  if (rSet) sAction = adoptOverride(sAction, adopt)
  items.push({ kind: 'settings', key: 'settings', action: sAction })
  const settingsPull = sAction === 'pull'
  // 로컬에만 있는 키는 보존하고 원격 컬럼만 교체한다(R2-3).
  const nextSettings = settingsPull
    ? { ...lSet, ...pick(rSet, Object.keys(lSetRow).filter((c) => c !== 'updated_at')) }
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
    const loss = row ? roundTripLoss(nextSettings, row) : ['(행 전체)']
    if (loss.length > 0 || canonicalHash(row) !== rh) unsyncable.push(`원격 settings 가 투영 왕복에서 바뀐다 [${loss.join(', ')}] — 받지 않는다`)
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

/** 기준 해시 (R0-9). 커밋 **뒤** 다시 읽은 로컬로 계산한다 — 다음 실행의 L 과 같은 식이다. */
export function configHashes({ schemaVersion, settings, strategies }, { settingsRow, strategyRows }) {
  const hashes = {}
  for (const row of strategyRows(strategies)) hashes[row.strategy_key] = canonicalHash(row)
  const row = settingsRow(settings, schemaVersion, strategies)
  return { settings: row ? canonicalHash(row) : null, strategies: hashes }
}

/**
 * 텔레그램 본문 (R0-5). **변경 0 · 충돌 0 · 실패 0 이면 null** — 보내지 않는다
 * (거짓 경고가 진짜 경고를 죽인다). 첫 줄이 무엇/왜를 말한다.
 */
export function syncMessage({ pulls = 0, pushes = 0, blocked = 0, failure = null, lines = [] }) {
  if (pulls === 0 && pushes === 0 && blocked === 0 && !failure) return null
  const head = `🔄 상태 동기화 — 원격→로컬 ${pulls} · 로컬→원격 ${pushes} · 충돌 ${blocked}${failure ? ' · 실패' : ''}`
  return [head, ...(failure ? [`실패: ${failure}`] : []), ...lines].join('\n')
}
