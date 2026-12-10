/**
 * 후보 M — 장전 LLM 뉴스 점검의 제공자 어댑터 (docs/archive/WORK-2026-10-19-m-llm-exclusion.md R0-2·R0-4·R2·R4-S).
 *
 * 어댑터는 **"프롬프트 → 원시 텍스트"** 만 책임진다. 응답의 의미(제외 목록·사유·후보 집합)는 모른다 —
 * 판정은 공통 계층(`enrich-candidates.mjs`)의 `parseExclusion` 한 벌이 한다(⛔ 여기 사본 금지 · G-LX11).
 * 봉인 판정(`subscriptionVerdict`·`initVerdict`)도 공통 계층 소유이고 여기서는 import 해서 부른다.
 *
 * ⚠️ 두 모듈은 서로 import 한다(ESM 순환). 함수 선언만 주고받으므로 안전하다 — ⛔ 이 파일의 최상위
 *    코드에서 `enrich-candidates.mjs` 의 바인딩을 만지지 마라(로드 순서에 따라 TDZ 예외가 난다).
 *
 * ⛔ 어댑터는 던지지 않는다 · 실패 결과에 응답 본문·stderr·예외 메시지를 싣지 않는다(G-LX12).
 */

import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cleanStr, initVerdict, subscriptionVerdict } from './enrich-candidates.mjs'

/**
 * 모델 — Sonnet 고정(Q13). **별칭**이라 CLI 가 현행 Sonnet 으로 해석한다 — 전체 모델 ID 를 박으면
 * 그 모델 퇴역일부터 매일 실패한다. ⛔ env 로 받지 마라 · ⛔ 전체 ID 리터럴 금지(G-LX14).
 */
export const CLAUDE_MODEL = 'sonnet'

/** PATH 로 해석한다(`shell: false` — Windows 에서 `.exe` 만 찾는다 · npm `.cmd` shim 은 CLI_NOT_FOUND). */
const CLI_COMMAND = 'claude'

/** R8 ③ `claude auth status` 상한 — 그 안에 못 끝나면 양성 판정 실패 = 차단. */
const AUTH_TIMEOUT_MS = 15_000

/**
 * kill 뒤 `close` 를 기다리는 유예. 넘기면 SIGKILL 을 보내고 **close 없이 종결**한다 — close 이벤트에만 기대면
 * 죽지 않는 자식 하나가 꼬리를 상위 spawnSync 상한까지 붙잡고, 그 kill 은 결과(BILLING_GUARD·TIMEOUT)를 지운다.
 * 이 값은 `enrich-candidates.mjs::ENRICH_TAIL_MAX_MS` 의 15초 여유 안에 있어야 한다.
 */
const KILL_GRACE_MS = 3_000

/** 한 줄이 이보다 길면 정상 stream 이 아니다 — 메모리를 지키려고 끊는다(결과는 FAILED). */
const MAX_LINE_CHARS = 32 * 1024 * 1024

/**
 * 본 호출 인자 — **정확히 이 집합**(R2-3 · G-LX5). 봉인층이 섞여 있다:
 * - `--tools`·`--allowedTools` = `{WebSearch, WebFetch}` 정확히(Q15) — Read·Bash 가 들어오면 기사 속 지시문이 `.env` 를 읽는다.
 * - `--disallowedTools mcp__*` — `--tools` 는 MCP 도구에 무효라 따로 막는다.
 * - `--setting-sources local` + 임시 cwd + `--safe-mode` — R8 ② (사용자 설정의 env·apiKeyHelper·훅을 읽지 않는다).
 * - `stream-json`+`--verbose` — R8 ④ 의 init 판정에 이벤트 스트림이 필요하다.
 * - `--max-budget-usd 1` — Q14 잔여 위험의 최악 상한. ⛔ 먼저 올리지 마라.
 * - `--json-schema` — 형식 보조일 뿐이다(스키마는 공통 계층이 소유 · 판정은 공통 계층이 다시 한다).
 * ⛔ `--bare` 금지 — 구독 로그인을 읽지 않고 API 키만 쓴다(종량 과금 경로).
 */
export function claudeArgs(model, systemFile, schemaJson) {
  return [
    '-p',
    '--model', model,
    '--system-prompt-file', systemFile,
    '--tools', 'WebSearch,WebFetch',
    '--allowedTools', 'WebSearch,WebFetch',
    '--disallowedTools', 'mcp__*',
    '--permission-mode', 'dontAsk',
    '--permission-prompts', 'none',
    '--strict-mcp-config',
    '--setting-sources', 'local',
    '--safe-mode',
    '--no-session-persistence',
    '--output-format', 'stream-json',
    '--verbose',
    '--json-schema', schemaJson,
    '--max-turns', '40',
    '--max-budget-usd', '1',
  ]
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
/** 음 아닌 정수만 — ⛔ `Number(v) || 0` 세탁 금지(문자열 "150"·NaN·음수·소수는 null). */
const nonNegInt = (v) => (Number.isInteger(v) && v >= 0 ? v : null)
const strList = (v) => (Array.isArray(v) ? v.slice(0, 50).map((x) => cleanStr(x) ?? '<invalid>') : null)

/** 관측 필드(R4-S) — 봉투 판독뿐이다(의미 해석 0). 성공·실패 공통으로 싣는다. */
function observe(result, initObj, tools) {
  const u = isObj(result?.usage) ? result.usage : null
  return {
    searchCount: nonNegInt(u?.server_tool_use?.web_search_requests),
    costUsdEstimate: Number.isFinite(result?.total_cost_usd) && result.total_cost_usd >= 0 ? result.total_cost_usd : null,
    numTurns: nonNegInt(result?.num_turns),
    usage: u
      ? {
          inputTokens: nonNegInt(u.input_tokens),
          outputTokens: nonNegInt(u.output_tokens),
          cacheReadTokens: nonNegInt(u.cache_read_input_tokens),
          cacheCreationTokens: nonNegInt(u.cache_creation_input_tokens),
        }
      : null,
    modelUsageKeys: isObj(result?.modelUsage) ? strList(Object.keys(result.modelUsage)) : null,
    permissionDenialsCount: Array.isArray(result?.permission_denials) ? result.permission_denials.length : null,
    toolUseCounts: tools,
    init: isObj(initObj)
      ? {
          tools: strList(initObj.tools),
          mcpServersCount: Array.isArray(initObj.mcp_servers) ? initObj.mcp_servers.length : null,
          model: cleanStr(initObj.model),
          cliVersion: cleanStr(initObj.claude_code_version),
        }
      : null,
  }
}

/**
 * 본 호출 1회 — stdout 을 줄 단위로 읽는다. 첫 줄이 R8 ④ init 판정에 불합격이면 **즉시 kill**.
 * 그 뒤 줄은 도구 사용 집계와 마지막 `result` 줄만 남긴다(본문을 쌓지 않는다 · stderr 는 버린다).
 */
function runMain(spawnImpl, args, opts, user, timeoutMs, killGraceMs) {
  return new Promise((resolve) => {
    const st = { first: false, billing: false, timedOut: false, overflow: false, spawnError: null, result: null, initObj: null, apiKeySource: null }
    const tools = { WebSearch: 0, WebFetch: 0, other: 0 }
    let toolShapeOk = true
    let sawAssistant = false
    let child
    let done = false
    let timer = null
    let grace = null
    const kill = () => {
      try {
        child?.kill()
      } catch {
        // 실패해도 아래 유예 타이머가 SIGKILL·강제 종결한다.
      }
      grace ??= setTimeout(() => {
        try {
          child?.kill('SIGKILL')
        } catch {
          // 그래도 남으면 상위 spawnSync 상한(ENRICH_TAIL_MAX_MS)이 받친다.
        }
        finish(null, 'SIGKILL')
      }, killGraceMs)
    }
    const onLine = (line) => {
      if (!line.trim()) return
      if (!st.first) {
        st.first = true
        const v = initVerdict(line)
        st.initObj = v.init
        st.apiKeySource = v.apiKeySource
        if (!v.ok) {
          // R8 ④ — 구독 외 자격이 보이면 더 진행하지 않는다(fail-closed).
          st.billing = true
          kill()
        }
        return
      }
      if (st.billing) return
      let j
      try {
        j = JSON.parse(line)
      } catch {
        return
      }
      if (!isObj(j)) return
      if (j.type === 'result') st.result = j
      else if (j.type === 'assistant') {
        sawAssistant = true
        const content = j.message?.content
        if (!Array.isArray(content)) {
          toolShapeOk = false
          return
        }
        for (const c of content) {
          if (!isObj(c) || c.type !== 'tool_use') continue
          if (c.name === 'WebSearch' || c.name === 'WebFetch') tools[c.name] += 1
          else tools.other += 1
        }
      }
    }
    let buf = ''
    const finish = (code, signal) => {
      if (done) return
      done = true
      clearTimeout(timer)
      clearTimeout(grace)
      if (buf) onLine(buf)
      buf = ''
      resolve({ ...st, code, signal, tools: sawAssistant && toolShapeOk ? tools : null })
    }
    try {
      child = spawnImpl(CLI_COMMAND, args, opts)
    } catch (e) {
      st.spawnError = e
      finish(null, null)
      return
    }
    timer = setTimeout(() => {
      st.timedOut = true
      kill()
    }, timeoutMs)
    child.on('error', (e) => {
      st.spawnError ??= e
      // 실행 자체가 실패했으면(ENOENT 등) close 가 오지 않을 수 있다.
      if (!child.pid) finish(null, null)
    })
    child.on('close', (code, signal) => finish(code, signal))
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (d) => {
      buf += d
      for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
        onLine(buf.slice(0, i))
        buf = buf.slice(i + 1)
      }
      if (buf.length > MAX_LINE_CHARS) {
        st.overflow = true
        buf = ''
        kill()
      }
    })
    // stderr 는 읽어서 버린다 — 파이프가 차면 자식이 멈추고, 내용은 진단에 싣지 않는다(G-LX12).
    child.stderr.on('data', () => {})
    child.stdin.on('error', () => {})
    // 사용자 프롬프트는 stdin 으로 — argv 에 후보 이름이 실리지 않는다(G-LX5).
    child.stdin.end(user)
  })
}

/**
 * `claude-cli` 어댑터 (R2). 계약: `({ system, user, schema }, { timeoutMs, model, spawnImpl, spawnSyncImpl, env })`.
 * `system` 은 시스템 프롬프트 **파일 경로**(`--system-prompt-file`) · `schema` 는 `--json-schema` 문자열이다 —
 * 응답 형식은 공통 계층 소유라 어댑터는 그대로 넘길 뿐이다.
 */
async function claudeCli({ system, user, schema }, { timeoutMs, model, spawnImpl = spawn, spawnSyncImpl = spawnSync, env, nowMs = Date.now, killGraceMs = KILL_GRACE_MS }) {
  const t0 = nowMs()
  const empty = EMPTY_OBS
  let cwd = null
  try {
    // R8 ② — 실재 설정 파일 0 인 빈 폴더. `--setting-sources local` 이 이 폴더의 `.claude/settings.local.json` 만 본다.
    cwd = mkdtempSync(join(tmpdir(), 'm-enrich-'))
    // R8 ③ — spawn 전 양성 판정. 통과하지 못하면 본 호출은 없다.
    const a = spawnSyncImpl(CLI_COMMAND, ['auth', 'status'], {
      cwd,
      env,
      shell: false,
      windowsHide: true,
      timeout: AUTH_TIMEOUT_MS,
      encoding: 'utf8',
    })
    const v = subscriptionVerdict(a)
    if (!v.ok) return { ok: false, status: v.status, exitCode: nonNegInt(a?.status), subtype: null, guard: v.guard, meta: empty }

    const remaining = timeoutMs - (nowMs() - t0)
    if (!(remaining > 0)) return { ok: false, status: 'TIMEOUT', exitCode: null, subtype: null, guard: v.guard, meta: empty }
    const r = await runMain(
      spawnImpl,
      claudeArgs(model, system, schema),
      { cwd, env, shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] },
      user,
      remaining,
      killGraceMs,
    )
    const guard = { ...v.guard, apiKeySource: r.apiKeySource }
    const meta = observe(r.result, r.initObj, r.tools)
    const exitCode = nonNegInt(r.code)
    const subtype = cleanStr(r.result?.subtype)
    const failed = (status) => ({ ok: false, status, exitCode, subtype, guard, meta })

    if (r.spawnError?.code === 'ENOENT') return failed('CLI_NOT_FOUND')
    if (r.billing) return failed('BILLING_GUARD')
    if (r.timedOut) return failed('TIMEOUT')
    if (r.spawnError || r.overflow) return failed('FAILED')
    if (!r.first) {
      // stream 이 한 줄도 없었다. 정상 종료인데 init 이 없으면 봉인 판정 불가 = 차단(R8 ④ fail-closed).
      // 비정상 종료(플래그 거부 등)는 요청 전에 죽은 것이라 FAILED 로 남겨 §7.3 진단 분기가 읽게 한다.
      return failed(exitCode === 0 ? 'BILLING_GUARD' : 'FAILED')
    }
    const res = r.result
    if (res && r.code === 0 && res.subtype === 'success' && res.is_error === false) {
      if (res.structured_output !== undefined && res.structured_output !== null) {
        return { ok: true, text: JSON.stringify(res.structured_output), meta: { ...meta, guard } }
      }
      if (typeof res.result === 'string' && res.result.trim() !== '') return { ok: true, text: res.result, meta: { ...meta, guard } }
    }
    // 재시도 0 — 사용 한도(5시간 창)는 몇 초 뒤 풀리지 않고, 실패 = 그날 룰 그대로다.
    return failed('FAILED')
  } catch {
    return { ok: false, status: 'FAILED', exitCode: null, subtype: null, guard: null, meta: empty }
  } finally {
    // 정리 실패가 결과(BILLING_GUARD·TIMEOUT)를 FAILED 로 바꾸지 않게 삼킨다 — 빈 임시 폴더 하나가 남을 뿐이다.
    try {
      if (cwd) rmSync(cwd, { recursive: true, force: true })
    } catch {
      // 무시
    }
  }
}

/** 관측 필드의 빈 값 — 키 집합의 원천이다(공통 계층의 기록 기본값·선별이 이것을 쓴다). */
export const EMPTY_OBS = Object.freeze(observe(null, null, null))

/** 제공자 등록 — 추가는 함수 1개 + 키 1개 + 그 제공자의 M0-c + 게이트 행(R0-4). */
export const PROVIDERS = Object.freeze({ 'claude-cli': claudeCli })
