#!/usr/bin/env node
/**
 * 후보 M — 장전 후보 LLM 뉴스 점검 · **M1-S 섀도**(docs/archive/WORK-2026-10-19-m-llm-exclusion.md R0·R2·R3·R4·R8).
 *
 * 1단계 후보(`premarket-stage1-<날짜>.json`)를 `claude` CLI(Pro/Max **구독 로그인**)에 보내 악재 뉴스가 있는
 * 종목을 **빼기만** 하는 판정을 받아 `state/premarket-enrich-<날짜>.json` 에 남긴다.
 *
 * ⛔ **M1-S 는 계획에 반영하지 않는다(R5-S · G-LX20).** 이 스크립트가 쓰는 파일은 enrich 파일 **하나뿐**이고
 *    (stage1·plan·draft 쓰기 0) 그 파일이 닿는 곳은 `premarket.mjs::readShadowEnrich` → 2단계 알림 1줄뿐이다.
 *    적용은 설정이 아니라 리뷰된 커밋(M1-A)으로만 열린다(Q17) — ⛔ 플래그·환경변수로 켜는 길을 만들지 마라.
 * ⛔ **API 종량 과금 호출 0 이 최상위 불변식이다(B · R8).** 호출은 `claude auth status` 가 구독을 **양성으로**
 *    보일 때만이고 미지·부재·판독 실패는 전부 `BILLING_GUARD` 다(⛔ 부정 판정으로 바꾸지 마라).
 * 텔레그램을 보내지 않는다(발송 +0 · R7-S). KIS 를 부르지 않는다.
 *
 * 사용: node scripts/enrich-candidates.mjs --stage1 <premarket-stage1-<날짜>.json 경로>
 *       (premarket 1단계 꼬리가 옵트인일 때만 부른다 · 결과와 무관하게 exit 0)
 */

import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { kstParts } from '../engine/calendar.mjs'
import { REPO_ROOT } from '../engine/paths.mjs'
import { readJSON, statePath, writeJSON } from '../engine/state.mjs'
import { CLAUDE_MODEL, EMPTY_OBS, PROVIDERS } from './llm-providers.mjs'

/** `.env` 1키(R0-1). 비움·미설정·`off` = 꺼짐(기본). */
export const PROVIDER_ENV = 'PREMARKET_LLM_PROVIDER'

/** 꼬리 1회의 합계 상한(R1-7) — auth status ≤15초 + 본 호출. 지속시간 상수다(시각 아님). */
export const ENRICH_TIMEOUT_MS = 180_000

/**
 * 꼬리 1회가 **실제로** 쓸 수 있는 최대 시간 — premarket 의 spawnSync 상한이자 R1-4 시간 판정식의 값이다.
 * 둘이 같은 상수여야 *"증강은 retryUntilMs 전에 끝난다"* 가 참이다(판정만 ENRICH_TIMEOUT_MS 로 하면 15초가 샌다).
 * 15초 = 자식 node 기동·kill 유예(llm-providers KILL_GRACE_MS)·기록 쓰기 여유.
 */
export const ENRICH_TAIL_MAX_MS = ENRICH_TIMEOUT_MS + 15_000

/** 시스템 프롬프트 1벌(제공자 공통). */
const PROMPT_FILE = join(REPO_ROOT, 'scripts', 'prompts', 'premarket-exclusion.md')

/** `--json-schema` — 형식 보조일 뿐이다. 판정은 `parseExclusion` 이 다시 한다(⛔ 스키마 통과를 검증 생략 근거로 쓰지 마라). */
const EXCLUSION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['exclude', 'reason'],
  properties: {
    exclude: { type: 'array', items: { type: 'string' } },
    reason: { type: 'object', additionalProperties: { type: 'string', maxLength: 200 } },
  },
}

/** 기록 파일 — 날짜별 1개 · 부재 = 미실행. 판독자는 `premarket.mjs::readShadowEnrich` 하나다. */
export const enrichPath = (date) => statePath(`premarket-enrich-${date}.json`)

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

/**
 * 기록·진단에 싣는 짧은 문자열 정제(R0-2·R4-S). 부재 → `null` · 규칙 밖 → `'<invalid>'`.
 * ponytail: 스펙은 guard 에 `[A-Za-z0-9 ._/-]{1,40}`(R0-2), 관측 필드에 `_`·`:` 를 더한 60자(R4-S)를 적었다.
 *   R0-2 규칙은 `oauth_token`·`api_key`·`ANTHROPIC_API_KEY` 를 전부 `<invalid>` 로 지워 첫날 차단 진단(C2)을
 *   못 하게 하므로 한 벌(R4-S 규칙)로 통일했다 — 이메일(`@`)·URL 쿼리(`?`·`=`)는 여전히 통과하지 못한다.
 */
export function cleanStr(v) {
  if (v === undefined || v === null) return null
  return typeof v === 'string' && /^[A-Za-z0-9 ._/:-]{1,60}$/.test(v) ? v : '<invalid>'
}

/**
 * R0-1 설정 판정. ⛔ 대소문자·공백 정규화 금지(`' claude-cli'`·`Claude-CLI` → invalid).
 * @returns {{kind:'off'} | {kind:'ok', provider:string} | {kind:'invalid', provider:string|null}}
 */
export function providerSetting(env) {
  const v = env?.[PROVIDER_ENV]
  if (v === undefined || v === '' || v === 'off') return { kind: 'off' }
  if (typeof v === 'string' && Object.hasOwn(PROVIDERS, v)) return { kind: 'ok', provider: v }
  return { kind: 'invalid', provider: cleanStr(v) }
}

/*
 * R8 ① — 자식 env 정제. premarket → enrich-candidates, enrich-candidates → claude(auth status·본 호출)
 * 셋 다 이 함수 1개를 거친다. **접두사가 소유한다** — ⛔ 목록 리터럴로 좁히지 마라(`ANTHROPIC_AUTH_TOKEN`·
 * 미래의 `ANTHROPIC_*` 가 살아남아 구독이 아니라 그쪽으로 과금된다 · 인증 우선순위에서 구독이 맨 아래다).
 * 키는 대문자로 비교한다 — Windows env 는 이름의 대소문자를 가리지 않는다(`anthropic_api_key` 도 같은 변수).
 * ⚠️ 필요조건이지 충분조건이 아니다 — Console 로그인·설정 파일은 env 밖이라 ②③④ 가 맡는다.
 */
const STRIP_PREFIXES = Object.freeze([
  'KIS_', 'SUPABASE_', 'TELEGRAM_', 'WATCHDOG_',
  'ANTHROPIC_', 'CLAUDE_CODE_USE_', 'CLAUDE_CODE_OAUTH_', 'CLAUDE_CODE_CLIENT_',
  'AWS_', 'GOOGLE_', 'GCLOUD_', 'CLOUDSDK_', 'AZURE_',
])
const STRIP_EXACT = Object.freeze(['WEB_APP_URL', 'CLAUDE_CODE_API_KEY_HELPER_TTL_MS', 'CLAUDE_CODE_SIMPLE', 'CLOUD_ML_REGION'])

export function llmChildEnv(parentEnv) {
  const out = {}
  for (const [k, v] of Object.entries(parentEnv ?? {})) {
    const K = k.toUpperCase()
    if (STRIP_EXACT.includes(K) || STRIP_PREFIXES.some((p) => K.startsWith(p))) continue
    out[k] = v
  }
  return out
}

/**
 * R8 ③ — `claude auth status` 결과(spawnSync 반환값)의 **양성** 판정. 통과 조건이 전부 참일 때만 통과다:
 * exit 0 · stdout 이 JSON 객체 · `loggedIn === true` · `authMethod === 'claude.ai'` · `apiProvider === 'firstParty'` ·
 * `subscriptionType ∈ {'pro','max'}`(정확 일치). 그 밖 전부 `BILLING_GUARD` · `ENOENT` 만 `CLI_NOT_FOUND`.
 * ⛔ "구독이 아니면 막는다"(부정 판정)로 바꾸지 마라 — 미지 = 차단이다. ⛔ 필드가 없다고 완화하지 마라.
 * ⛔ 자격 파일을 직접 읽지 마라(토큰을 우리 메모리로 들이는 것 자체가 secret 표면 · 형식 비공식).
 * guard 에는 판정 4필드만 정제해 싣는다(이메일·조직명 0).
 */
export function subscriptionVerdict(r) {
  const guard = { authMethod: null, apiProvider: null, subscriptionType: null, apiKeySource: null }
  if (r?.error?.code === 'ENOENT') return { ok: false, status: 'CLI_NOT_FOUND', guard }
  const blocked = { ok: false, status: 'BILLING_GUARD', guard }
  if (!r || r.error || r.status !== 0 || typeof r.stdout !== 'string') return blocked
  let j
  try {
    j = JSON.parse(r.stdout)
  } catch {
    return blocked
  }
  if (!isObj(j)) return blocked
  guard.authMethod = cleanStr(j.authMethod)
  guard.apiProvider = cleanStr(j.apiProvider)
  guard.subscriptionType = cleanStr(j.subscriptionType)
  const pass =
    j.loggedIn === true &&
    j.authMethod === 'claude.ai' &&
    j.apiProvider === 'firstParty' &&
    (j.subscriptionType === 'pro' || j.subscriptionType === 'max')
  return pass ? { ok: true, guard } : blocked
}

/**
 * R8 ④ — 본 호출 stdout **첫 줄** 판정. `type === 'system'` · `subtype === 'init'` · `apiKeySource === 'none'`
 * 셋 다 참이어야 계속한다(아니면 호출측이 즉시 kill). `none` 은 구독을 증명하지 않는다 — 음성 신호 검출층이고
 * 양성 판정은 ③ 이 소유한다. ⛔ 부재를 통과로 바꾸지 마라.
 */
export function initVerdict(line) {
  let j
  try {
    j = JSON.parse(line)
  } catch {
    return { ok: false, apiKeySource: null, init: null }
  }
  if (!isObj(j) || j.type !== 'system' || j.subtype !== 'init') return { ok: false, apiKeySource: null, init: null }
  return { ok: j.apiKeySource === 'none', apiKeySource: cleanStr(j.apiKeySource), init: j }
}

/**
 * R3 응답 검증 — **제공자 공통 한 벌**(⛔ 사본 금지 · G-LX11). 하나라도 어기면 통째 폐기.
 * 추출: 앞뒤 공백 제거 → 전체가 펜스 하나면 벗김 → 첫 `{` ~ 마지막 `}` → `JSON.parse`(⛔ 관대 파서 금지).
 * @returns {{status:'OK', exclude:string[], reason:Record<string,string>} | {status:'INVALID_RESPONSE'|'OUT_OF_SET'}}
 */
export function parseExclusion(text, stage1Tickers) {
  const invalid = { status: 'INVALID_RESPONSE' }
  if (typeof text !== 'string') return invalid
  let s = text.trim()
  const fence = /^```[A-Za-z]*\n([\s\S]*?)\n?```$/.exec(s)
  if (fence) s = fence[1]
  const a = s.indexOf('{')
  const b = s.lastIndexOf('}')
  if (a < 0 || b < a) return invalid
  let j
  try {
    j = JSON.parse(s.slice(a, b + 1))
  } catch {
    return invalid
  }
  if (!isObj(j)) return invalid
  const keys = Object.keys(j)
  if (keys.length !== 2 || !Object.hasOwn(j, 'exclude') || !Object.hasOwn(j, 'reason')) return invalid
  const { exclude, reason } = j
  if (!Array.isArray(exclude) || !exclude.every((t) => typeof t === 'string')) return invalid
  if (new Set(exclude).size !== exclude.length) return invalid
  const universe = new Set(stage1Tickers)
  if (!exclude.every((t) => universe.has(t))) return { status: 'OUT_OF_SET' }
  if (!isObj(reason)) return invalid
  const rk = Object.keys(reason)
  if (rk.length !== exclude.length || !rk.every((k) => exclude.includes(k))) return invalid
  for (const t of exclude) {
    const v = reason[t]
    if (typeof v !== 'string' || v.trim() === '' || [...v].length > 200) return invalid
  }
  return { status: 'OK', exclude: [...exclude], reason: Object.fromEntries(exclude.map((t) => [t, reason[t]])) }
}

/**
 * 1단계 후보 → 프롬프트 입력 3필드(R2-1). 가격·지표·계좌·키는 보내지 않는다(G-LX15).
 * 형식이 어긋나면 `null` — 반쪽 후보로 판정을 받지 않는다.
 */
function stage1Candidates(screen) {
  if (!isObj(screen) || !Array.isArray(screen.candidates) || screen.candidates.length === 0) return null
  const out = []
  for (const c of screen.candidates) {
    if (!isObj(c) || typeof c.ticker !== 'string' || c.ticker === '') return null
    out.push({ ticker: c.ticker, name: typeof c.name === 'string' ? c.name : '', market: typeof c.market === 'string' ? c.market : '' })
  }
  return new Set(out.map((c) => c.ticker)).size === out.length ? out : null
}

/** R1-5 판독 보조 — 오늘 이미 OK 이고 후보가 같으면 다시 부르지 않는다(1일 1회). 입력은 `readShadowEnrich` 결과. */
export function enrichDoneToday(read, tickers) {
  const d = read?.kind === 'ok' ? read.data : null
  return (
    isObj(d) &&
    d.status === 'OK' &&
    Array.isArray(d.stage1Tickers) &&
    Array.isArray(tickers) &&
    d.stage1Tickers.length === tickers.length &&
    d.stage1Tickers.every((t, i) => t === tickers[i])
  )
}


/** R4·R4-S 기록 한 벌 — 모든 결말이 같은 키 집합으로 쓴다. 응답 본문·stderr·env 값은 어떤 필드에도 없다. */
function record({ today, nowMs, startedMs, tickers, setting, status, exitCode = null, subtype = null, guard = null, verdict = null, names = null, obs = EMPTY_OBS }) {
  const ok = status === 'OK'
  const exclude = ok ? verdict.exclude : []
  return {
    asOfDate: today,
    generatedAt: new Date(nowMs()).toISOString(),
    stage1Tickers: tickers,
    provider: setting.provider ?? null,
    model: setting.kind === 'ok' ? CLAUDE_MODEL : null,
    enrichedBy: ok ? 'llm' : null,
    status,
    exitCode,
    subtype,
    guard,
    exclude,
    reason: ok ? verdict.reason : {},
    // 이름은 1단계 파일에서 온다(공개 정보) — LLM 응답이 아니다.
    excludeNames: ok ? Object.fromEntries(exclude.map((t) => [t, names.get(t) ?? ''])) : {},
    formatOk: ok ? true : status === 'INVALID_RESPONSE' || status === 'OUT_OF_SET' ? false : null,
    searchCount: obs.searchCount,
    numTurns: obs.numTurns,
    costUsdEstimate: obs.costUsdEstimate,
    durationMs: Math.max(0, Math.round(nowMs() - startedMs)),
    usage: obs.usage,
    modelUsageKeys: obs.modelUsageKeys,
    permissionDenialsCount: obs.permissionDenialsCount,
    toolUseCounts: obs.toolUseCounts,
    init: obs.init,
  }
}

/**
 * 호출 없는 기록(R1-4 `SKIPPED_NO_TIME` · 설정 오류 `CONFIG_INVALID`) — 꼬리가 spawn 없이 남긴다.
 * 파일 경로의 소유자가 여기라 premarket 은 이것을 부른다.
 */
export function recordWithoutCall(today, tickers, status, env = process.env, nowMs = Date.now) {
  const t = nowMs()
  const rec = record({ today, nowMs, startedMs: t, tickers, setting: providerSetting(env), status })
  writeJSON(enrichPath(today), rec)
  return rec
}

/**
 * 공통 계층(R0-3) — 설정 판정 → 프롬프트 조립 → 어댑터 → `parseExclusion` → 기록.
 * 꺼짐이면 아무것도 쓰지 않고 `null`. 그 밖 모든 결말은 enrich 파일 1개를 원자적으로 쓴다.
 */
export async function runEnrich({ stage1File, env = process.env, today = kstParts().isoDate, spawnImpl, spawnSyncImpl, nowMs = Date.now } = {}) {
  const startedMs = nowMs()
  const setting = providerSetting(env)
  if (setting.kind === 'off') return null

  let screen = null
  try {
    screen = readJSON(stage1File)
  } catch {
    screen = null
  }
  const cands = stage1Candidates(screen)
  const tickers = cands ? cands.map((c) => c.ticker) : []
  const base = { today, nowMs, startedMs, tickers, setting }
  const write = (rec) => {
    writeJSON(enrichPath(today), rec)
    return rec
  }

  if (setting.kind === 'invalid') return write(record({ ...base, status: 'CONFIG_INVALID' }))
  if (!cands) return write(record({ ...base, status: 'FAILED' }))

  const user = [
    `오늘(KST) ${today} 장 시작 전이다. 아래 후보 종목을 점검하라.`,
    `후보(JSON): ${JSON.stringify(cands)}`,
  ].join('\n')

  let res
  try {
    res = await PROVIDERS[setting.provider](
      { system: PROMPT_FILE, user, schema: JSON.stringify(EXCLUSION_SCHEMA) },
      {
        timeoutMs: ENRICH_TIMEOUT_MS - (nowMs() - startedMs),
        model: CLAUDE_MODEL,
        spawnImpl,
        spawnSyncImpl,
        env: llmChildEnv(env),
      },
    )
  } catch {
    res = { ok: false, status: 'FAILED', exitCode: null, subtype: null, guard: null }
  }
  const obs = { ...EMPTY_OBS, ...pickObs(res?.meta) }
  if (!res?.ok) {
    return write(record({ ...base, status: res?.status ?? 'FAILED', exitCode: res?.exitCode ?? null, subtype: res?.subtype ?? null, guard: res?.guard ?? null, obs }))
  }
  const verdict = parseExclusion(res.text, tickers)
  return write(
    record({
      ...base,
      status: verdict.status,
      exitCode: 0,
      subtype: 'success',
      guard: res.meta?.guard ?? null,
      verdict,
      names: new Map(cands.map((c) => [c.ticker, c.name])),
      obs,
    }),
  )
}

/** 어댑터 meta 에서 관측 키만 고른다 — 모르는 키가 기록으로 새지 않게(G-LX12). */
function pickObs(meta) {
  if (!isObj(meta)) return {}
  return Object.fromEntries(Object.keys(EMPTY_OBS).filter((k) => Object.hasOwn(meta, k)).map((k) => [k, meta[k]]))
}

// CLI 로 직접 실행할 때만 — test-gate 가 import 할 때 claude 가 spawn 되지 않게 한다.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const i = process.argv.indexOf('--stage1')
  const stage1File = i > 0 ? process.argv[i + 1] : undefined
  if (!stage1File) {
    process.stderr.write('[enrich] 사용법: node scripts/enrich-candidates.mjs --stage1 <1단계 파일 경로>\n')
    process.exit(2)
  }
  runEnrich({ stage1File })
    .then((rec) => {
      // 요약 1줄만(R4-S) — 이름·사유·자격 0. GUI 배치 로그에 남는다.
      process.stdout.write(rec ? `[enrich] status=${rec.status} durationMs=${rec.durationMs} exclude=${rec.exclude.length}\n` : `[enrich] 꺼짐 (${PROVIDER_ENV})\n`)
    })
    .catch((e) => {
      // 예외 메시지는 싣지 않는다(경로·본문이 섞일 수 있다) — 코드만.
      process.stderr.write(`[enrich] 예외로 끝났다 (${e?.code ?? e?.name ?? 'unknown'}) — 1단계 결과와 무관하다\n`)
    })
    .finally(() => {
      // 결과와 무관하게 exit 0(R1-6). 남은 핸들(죽지 않은 자식)이 있어도 1초 뒤 끝낸다.
      process.exitCode = 0
      setTimeout(() => process.exit(0), 1000).unref()
    })
}
