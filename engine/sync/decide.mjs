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

/**
 * 3-way 결정 (R1-4 표). 인자는 해시이고 `B` 가 null/undefined 면 기준 부재다.
 *
 * ★ **기준 부재 ∧ L≠R 은 `conflict` 다 — `pull` 로 접지 마라.** 첫 대면에서 어느 쪽이 진전된
 *   상태인지 모른다. 원격을 따르면 새 PC 의 출하 시딩이 기존 PC 의 편집을 덮는다(§9 AU-2 ②).
 */
export function decide3(L, R, B) {
  if (L === R) return 'agree'
  if (B === null || B === undefined) return 'conflict'
  if (L === B) return 'pull'
  if (R === B) return 'push'
  return 'conflict'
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
