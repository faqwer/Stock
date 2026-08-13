/**
 * 용어 사전 검증 (단계 2 S8b · 백로그 후보 Q).
 *
 * 실행:
 *   node scripts/test-glossary.mjs      # 빌드·계정·네트워크 불필요
 *
 * **왜 테스트가 있는가.** `shared/glossary.json`은 GUI와 웹이 **함께 읽는 단일 원본**이라
 * 소비자가 둘 이상이다. 사본을 두지 않는 것으로 문구 드리프트는 막았지만, 남은 위험이 셋이다:
 *
 *   1. **모양이 깨지면 두 화면이 함께 죽는다.** 필드 하나를 빠뜨려도 vite는 JSON을 그대로
 *      인라인할 뿐이라 빌드가 통과하고, 화면에서 `undefined`가 뜬다. TS의 JSON 모듈 추론도
 *      "그 파일에 실제로 있는 것"을 타입으로 삼으므로 누락을 잡아주지 않는다.
 *   2. **`aka`가 선택 필드가 되면 TS 추론이 유니온으로 갈라져** 소비자 코드가 컴파일되지
 *      않는다. 모든 항목에 존재해야 한다(비어 있어도 빈 배열).
 *   3. **투자 자문 문구가 섞이면 안 된다**(CLAUDE.md 운영규칙 9). "무엇을 하는 기능인가"까지만
 *      쓰고 "언제 사라/팔아라·유리하다"는 넣지 않는다. 사람이 문구를 늘릴수록 새는 쪽이다.
 *
 * **정의의 정확성은 검사하지 않는다** — 그것은 `source`가 가리키는 설계 문서의 몫이고,
 * 기계가 판정할 수 있는 것이 아니다. 여기서는 출처가 **비어 있지 않은지**만 본다.
 */
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const path = resolve(repoRoot, 'shared', 'glossary.json')

let fail = 0
const ok = (cond, name, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : ` — ${extra}`}`)
  if (!cond) fail++
}

let data
try {
  data = JSON.parse(readFileSync(path, 'utf8'))
} catch (e) {
  console.error(`사전을 읽지 못했습니다: ${path}\n${e.message}`)
  process.exit(1)
}

/* ── 최상위 ─────────────────────────────────────────────── */

ok(Number.isInteger(data.version) && data.version >= 1, 'version이 1 이상의 정수다', String(data.version))
ok(Array.isArray(data.groups) && data.groups.length > 0, 'groups가 비어 있지 않은 배열이다')

const groups = Array.isArray(data.groups) ? data.groups : []
const terms = groups.flatMap((g) => (Array.isArray(g.terms) ? g.terms : []))

ok(terms.length > 0, '항목이 하나 이상 있다', String(terms.length))

/* ── 그룹 ───────────────────────────────────────────────── */

const str = (v) => typeof v === 'string' && v.trim() !== ''

ok(
  groups.every((g) => str(g.id) && str(g.title) && Array.isArray(g.terms) && g.terms.length > 0),
  '모든 그룹에 id·title이 있고 항목이 비어 있지 않다',
  groups.filter((g) => !(str(g.id) && str(g.title) && g.terms?.length > 0)).map((g) => g.id).join(' · '),
)

const groupIds = groups.map((g) => g.id)
ok(new Set(groupIds).size === groupIds.length, '그룹 id가 중복되지 않는다', groupIds.join(' · '))

/* ── 항목 ───────────────────────────────────────────────── */

const REQUIRED = ['id', 'term', 'short', 'body', 'source']
const missing = terms.filter((t) => !REQUIRED.every((k) => str(t[k])))
ok(
  missing.length === 0,
  '모든 항목에 id·term·short·body·source가 비어 있지 않게 있다',
  missing.map((t) => t.id ?? '(id 없음)').join(' · '),
)

// ★ 선택 필드로 두면 TS가 JSON 모듈 타입을 유니온으로 넓혀 `t.aka` 접근이 컴파일되지 않는다.
//   소비자마다 인터페이스를 손으로 선언하게 만드느니 데이터 모양을 균일하게 유지한다.
const badAka = terms.filter((t) => !Array.isArray(t.aka) || !t.aka.every(str))
ok(
  badAka.length === 0,
  '★ 모든 항목에 aka 배열이 있다(빈 배열 허용) — 없으면 TS 추론이 갈라진다',
  badAka.map((t) => t.id ?? '(id 없음)').join(' · '),
)

const ids = terms.map((t) => t.id)
const dupes = ids.filter((id, i) => ids.indexOf(id) !== i)
ok(dupes.length === 0, '항목 id가 전체에서 중복되지 않는다 — 화면이 React key로 쓴다', dupes.join(' · '))

// 한 줄 정의는 팝오버·툴팁 자리에도 들어간다. 길어지면 그 자리에서 잘린다.
const longShort = terms.filter((t) => str(t.short) && t.short.length > 120)
ok(
  longShort.length === 0,
  'short가 120자를 넘지 않는다 — 한 줄 정의 자리다',
  longShort.map((t) => `${t.id}(${t.short.length}자)`).join(' · '),
)

// body가 short보다 짧으면 둘 중 하나가 잘못 들어간 것이다.
const inverted = terms.filter((t) => str(t.short) && str(t.body) && t.body.length <= t.short.length)
ok(
  inverted.length === 0,
  'body가 short보다 길다 — 두 필드가 뒤바뀌지 않았다',
  inverted.map((t) => t.id).join(' · '),
)

/* ── 운영규칙 9 — 투자 자문 금지 ────────────────────────── */

// **"무엇을 하는 기능인가"까지만.** 권유·전망·유불리 판단이 들어가면 이 사전은 투자 자문이 된다.
// 설명 안에서 자연스럽게 쓰일 수 있는 낱말(예: "안전하다")은 넣지 않는다 — 오탐이 잦으면
// 테스트가 무시된다. 권유형 어미와 노골적 전망어만 잡는다.
const ADVICE = [
  /사시?는 것이 좋/,
  /파시?는 것이 좋/,
  /매수를 권/,
  /매도를 권/,
  /추천합니다/,
  /유리합니다/,
  /수익을 낼 수 있습니다/,
  /오를 것/,
  /내릴 것/,
  /전망입니다/,
]
const advice = []
for (const t of terms) {
  for (const re of [...ADVICE]) {
    for (const field of ['short', 'body']) {
      if (str(t[field]) && re.test(t[field])) advice.push(`${t.id}.${field} ~ ${re}`)
    }
  }
}
ok(advice.length === 0, '★ 투자 자문 표현이 없다 (운영규칙 9)', advice.join(' · '))

/* ── 후보 Q가 요구한 대상 용어가 실제로 들어 있는가 ─────── */

// 백로그 후보 Q의 "대상 용어(초안)". 화면에서 오해가 곧 돈인 것들이라, 리팩터링 중 항목이
// 조용히 사라지면 안 된다.
const MUST_HAVE = [
  'dry-run',
  'paper',
  'live',
  'stop-loss',
  'take-profit',
  'trailing-stop',
  'base-equity',
  'daily-loss-limit',
  'risk-reward',
  'pending',
  'heartbeat',
  'watchlist-vs-positions',
  'gate',
  'uptrend',
  'sideways',
  'correction',
  'downtrend',
  'rollover',
  'settle',
]
const absent = MUST_HAVE.filter((id) => !ids.includes(id))
ok(absent.length === 0, '후보 Q가 지정한 대상 용어가 전부 있다', absent.join(' · '))

// DOWNTREND는 단어 뜻이 아니라 **시스템의 동작**을 설명해야 한다(후보 Q 명시).
const downtrend = terms.find((t) => t.id === 'downtrend')
ok(
  downtrend != null && /금지|하지 않는다/.test(`${downtrend.short}${downtrend.body}`),
  '★ DOWNTREND 설명이 "신규 진입 금지"라는 동작을 말한다 (운영규칙 3)',
)

// 드라이런 오독은 "있지도 않은 포지션을 믿는" 사고로 이어진다 — 상태 파일이 갈린다는 사실이
// 설명에 남아 있어야 한다.
const dryRun = terms.find((t) => t.id === 'dry-run')
ok(
  dryRun != null && /dryrun\.json/.test(dryRun.body),
  '★ 드라이런 설명이 상태 파일 분리를 말한다 — 실보유 오독을 막는 핵심 사실',
)

console.log(fail === 0 ? '\n전부 통과' : `\n${fail}건 실패`)
process.exit(fail === 0 ? 0 : 1)
