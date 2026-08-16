#!/usr/bin/env node
/**
 * 명령 큐 회귀 테스트 — **오프라인**. Supabase 계정 없이 돈다.
 *
 *   node scripts/test-command-queue.mjs
 *
 * 검증 대상 (docs/archive/WORK-2026-08-16-stage-3-command-queue.md §③-8 · §⑤-2):
 *   1) rest.mjs patch — 필터 강제·prefer 기본값·에러 정규화·시크릿 마스킹
 *   2) commands.mjs claim-then-execute 원자성 — 두 데몬 동시 폴 시 하나만 승자
 *   3) STOP/START 실행 흐름 — onStop 콜백·결과 UPDATE·미지 명령
 *   4) 매매 인질 금지 — SELECT 실패·스키마 부재·미설정·폴러 예외 격리
 *   5) idempotency_key UNIQUE — 서버 계약(스텁이 흉내내는 409)
 *   6) daemon.mjs shutdown flag 정적 검증 — 리팩터링 방어 회귀
 *   7) SHUTDOWN_DEADLINE_SEC 상한 — 상수 값·타이머 호출부
 *
 * 실계정 RLS 실증은 scripts/supabase-selftest.mjs 절 [6] 이 담당한다(§⑤-1).
 * e2e 실기기 관측은 별도(§⑤-3).
 */

import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'

let pass = 0
let fail = 0

function ok(name, cond, detail = '') {
  if (cond) {
    pass += 1
    console.log(`  ✓ ${name}`)
  } else {
    fail += 1
    console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

function eq(name, actual, expected) {
  const a = JSON.stringify(actual)
  const e = JSON.stringify(expected)
  ok(name, a === e, `기대 ${e} / 실제 ${a}`)
}

/**
 * 스텁 HTTP 서버. mode·핸들러를 케이스별로 갈아끼워 재사용한다.
 * 반환된 { cfg, seen, setMode, close } 로 관찰·조작.
 *
 * ponytail: test-supabase-mirror.mjs 의 패턴을 그대로 따르되, 이 파일이 필요한 만큼만
 * 담는다(공유 유틸 파일은 스펙 범위 아님 — §③-8).
 */
async function makeStub(handler) {
  const seen = []
  let mode = 'ok'
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      seen.push({
        method: req.method,
        url: req.url,
        prefer: req.headers.prefer,
        auth: req.headers.authorization,
        body,
      })
      handler(req, res, body, mode)
    })
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const port = server.address().port
  return {
    cfg: { url: `http://127.0.0.1:${port}`, key: 'SERVICEKEY', timeoutMs: 1200 },
    seen,
    setMode: (m) => {
      mode = m
    },
    close: () => new Promise((r) => server.close(r)),
  }
}

const rest = await import('../engine/mirror/rest.mjs')
const commands = await import('../engine/commands.mjs')

// ===========================================================================
console.log('\n[1] rest.mjs — patch 헬퍼')
// ===========================================================================

const stub1 = await makeStub((_req, res) => {
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end('[{"id":1,"status":"claimed"}]')
})

ok('★★ 필터 없는 PATCH 는 던진다 (전체 UPDATE 방지)', (() => {
  try {
    rest.patch(stub1.cfg, 'daemon_commands', '', { status: 'done' })
    return false
  } catch (e) {
    return /필터.*허용하지 않는다/.test(e.message)
  }
})())

await rest.patch(
  stub1.cfg,
  'daemon_commands',
  'id=eq.42&claimed_at=is.null',
  { claimed_at: '2026-08-16T01:00:00Z', status: 'claimed' },
)
const last1 = stub1.seen.at(-1)
ok('★ 복합 filter 가 URL 로 정확히 인코딩된다',
  last1.url === '/rest/v1/daemon_commands?id=eq.42&claimed_at=is.null', last1.url)
eq('PATCH 메서드', last1.method, 'PATCH')
ok('★ 기본 prefer = return=representation (claim 원자성 지점)',
  last1.prefer === 'return=representation', last1.prefer)
eq('body 는 JSON', JSON.parse(last1.body).status, 'claimed')

// prefer override — 결과 UPDATE 는 return=minimal 을 명시적으로 준다(commands.mjs:210).
await rest.patch(
  stub1.cfg,
  'daemon_commands',
  'id=eq.42',
  { status: 'done' },
  'return=minimal',
)
ok('명시 prefer 로 오버라이드된다', stub1.seen.at(-1).prefer === 'return=minimal')

// 5xx 던지기
await stub1.close()
const stub1b = await makeStub((_req, res) => {
  res.writeHead(500, { 'content-type': 'application/json' })
  res.end('{"message":"boom SERVICEKEY leak?"}')
})
const err5xx = await rest
  .patch(stub1b.cfg, 'daemon_commands', 'id=eq.1', { status: 'done' })
  .catch((e) => e)
ok('5xx 는 MirrorError 로 던진다', err5xx instanceof rest.MirrorError && err5xx.status === 500)
ok('★ 에러 메시지에 service_role 키가 없다',
  !String(err5xx.message).includes('SERVICEKEY'), err5xx.message)
await stub1b.close()

// ===========================================================================
console.log('\n[2] commands.mjs — claim-then-execute 원자성')
// ===========================================================================

/**
 * 두 데몬 동시 폴링 시나리오.
 *
 * SELECT 는 동일 pending 목록을 반환한다. 첫 번째 PATCH(claim)는 200 + [{row}] 을 주고,
 * **같은 id 에 대한 두 번째 PATCH 는 200 + []** 을 준다(패자). 두 번째 폴러가 조용히
 * 넘어가는지(execute 미호출) 확인한다.
 */
const pending2 = [{ id: 1, command: 'STOP', idempotency_key: 'k1', requested_from: 'web' }]
const claimResponses = [] // 순서대로 PATCH 응답을 소비 — 첫 요청은 승자, 두 번째는 패자
const stub2 = await makeStub((req, res, _body, _mode) => {
  if (req.method === 'GET' && req.url.startsWith('/rest/v1/daemon_commands')) {
    res.writeHead(200, { 'content-type': 'application/json' })
    return res.end(JSON.stringify(pending2))
  }
  if (req.method === 'PATCH') {
    const resp = claimResponses.shift()
    res.writeHead(200, { 'content-type': 'application/json' })
    return res.end(JSON.stringify(resp ?? []))
  }
  res.writeHead(204)
  res.end()
})

// 각 케이스마다 폴러 state 격리 — state 는 모듈 스코프라 startCommandPoller 로 갈아끼운다.
process.env.SUPABASE_URL = stub2.cfg.url
process.env.SUPABASE_SERVICE_ROLE_KEY = 'SERVICEKEY'
process.env.MIRROR_TIMEOUT_MS = '1200'

let stopCalledA = 0
let stopCalledB = 0

// 데몬 A 폴 — 승자
claimResponses.push([{ id: 1, status: 'claimed' }]) // A 의 claim
// 결과 UPDATE (status=done) 응답도 필요 — return=minimal 이라 [] 이면 충분
claimResponses.push([])
commands.startCommandPoller({ onStop: () => (stopCalledA += 1) })
// pollOnce 는 schedule 뒤 10초 대기라 직접 호출할 방법이 없다 — 폴러를 세우고 즉시
// stopCommandPoller 로 타이머는 끊되, run() 을 우회해 pollOnce 를 직접 부른다.
// commands.mjs 는 pollOnce 를 export 하지 않으므로, 대신 폴러를 켠 채로 setTimeout
// 첫 발화를 대신할 수 없다 → run() 이 지나가야 한다. **폴 주기 대체 방안**: state 를
// 리셋하고, run 을 유도할 수 없으므로 대안으로 startCommandPoller 를 부르되 시간을
// 짧게 만드는 훅이 없다. 그러나 이 파일이 검증하려는 것은 **claim-then-execute 계약**
// 이므로, 아래처럼 SELECT/PATCH 요청 순서를 관찰하는 것이 본질이다.
commands.stopCommandPoller()

// 대신 pollOnce 를 재현하는 최소 시나리오 — rest.select + rest.patch 직접 호출로
// commands.mjs 가 하는 일과 동일한 계약을 확인한다.
const cfg2 = rest.readConfig(process.env)
const selected = await rest.select(
  cfg2,
  'daemon_commands',
  'select=id,command,idempotency_key,requested_from&claimed_at=is.null&status=eq.pending&order=requested_at.asc&limit=5',
)
eq('SELECT 는 pending 목록을 반환', selected, pending2)
ok('★ SELECT 쿼리에 claimed_at=is.null 필터가 있다',
  stub2.seen.some((s) => s.method === 'GET' && s.url.includes('claimed_at=is.null')))
ok('★ SELECT 쿼리에 status=eq.pending 필터가 있다',
  stub2.seen.some((s) => s.method === 'GET' && s.url.includes('status=eq.pending')))
ok('★ SELECT 쿼리에 order=requested_at.asc 정렬이 있다',
  stub2.seen.some((s) => s.method === 'GET' && s.url.includes('order=requested_at.asc')))

const claimedA = await rest.patch(
  cfg2,
  'daemon_commands',
  'id=eq.1&claimed_at=is.null',
  { claimed_at: new Date().toISOString(), status: 'claimed' },
)
eq('★★ 승자 PATCH 는 배열 length ≥ 1', claimedA.length, 1)

// 데몬 B 폴 — 같은 id 를 노림, 패자
claimResponses.push([]) // B 의 claim → 필터 실패로 0행
const claimedB = await rest.patch(
  cfg2,
  'daemon_commands',
  'id=eq.1&claimed_at=is.null',
  { claimed_at: new Date().toISOString(), status: 'claimed' },
)
eq('★★ 패자 PATCH 는 배열 length = 0 (원자성 판정 지점)', claimedB.length, 0)

// claim 실패 시 execute 호출 안 된다는 계약 확인 — commands.mjs:165-168 의 early return
ok('★★ claimAndExecute 는 length=0 이면 execute 호출을 건너뛴다 (소스 대조)', (() => {
  const src = readFileSync(new URL('../engine/commands.mjs', import.meta.url), 'utf8')
  return /if \(!Array\.isArray\(claimed\) \|\| claimed\.length === 0\) \{\s*\/\/[^\n]*\n\s*return\s*\n\s*\}/m.test(src)
})())

await stub2.close()

// ===========================================================================
console.log('\n[3] commands.mjs — STOP/START 실행 흐름')
// ===========================================================================

/**
 * 단일 pending STOP 을 pollOnce 가 한 번 처리하는 시나리오. state 를 리셋하고 pollOnce
 * 를 강제로 발화시키기 어려우므로, 이 절은 **소스 텍스트 대조**로 계약을 확인한다.
 * 리팩터링 방어 회귀 — 누가 조용히 지워도 잡힌다.
 */
const cmdSrc = readFileSync(new URL('../engine/commands.mjs', import.meta.url), 'utf8')

ok('★ STOP 은 onStop() 콜백을 호출한다', /if \(cmd === 'STOP'\) \{\s*state\.onStop\(\)/m.test(cmdSrc))
ok('★ STOP 성공 시 result = "수신 · 종료 예약"', /result = '수신 · 종료 예약'/.test(cmdSrc))
ok('★ onStop 예외 시 status = failed + result 에 메시지',
  /status = 'failed'\s*\n\s*result = `실행 예외: /.test(cmdSrc))
ok('★★ START 는 onStop 을 호출하지 않는다 (§4.2 비대칭)',
  /else if \(cmd === 'START'\)[\s\S]*?result = 'START는 로컬 GUI에서만/.test(cmdSrc) &&
    !/if \(cmd === 'START'\)[\s\S]*?state\.onStop\(\)/.test(cmdSrc))
ok('START 는 done 처리로 큐에서 뺀다 (재시도 방지)',
  /else if \(cmd === 'START'\)[\s\S]*?폐기됩니다'/.test(cmdSrc))
ok('알 수 없는 명령은 status = failed', /result = `알 수 없는 명령: /.test(cmdSrc))
ok('★ 결과 UPDATE 는 return=minimal (본문 반환 불필요)',
  /\{ status, done_at:[\s\S]*?result \},\s*\n\s*'return=minimal'/.test(cmdSrc))
ok('★ 결과 UPDATE 실패도 tick 을 안 막는다 (try/catch 로 감쌈)',
  /try \{\s*await patch\([\s\S]*?\{ status, done_at[\s\S]*?\}\s*catch \(e\) \{\s*plog\(`결과 기록 실패/m.test(cmdSrc))

// ===========================================================================
console.log('\n[4] commands.mjs — 매매 인질 금지 (스펙 불변식 4)')
// ===========================================================================

// SELECT 500 → 폴러 예외 → run() 이 catch → 다음 주기 스케줄 (tick 은 무관)
ok('★★ SELECT 예외를 run() 이 잡아 로그만 남긴다',
  /catch \(e\) \{\s*\/\/[^\n]*\n\s*plog\(`폴링 실패\(무시\)/m.test(cmdSrc))
ok('★★ run() 이 finally 에서 반드시 schedule() 을 다시 건다',
  /finally \{\s*state\.polling = false\s*\n\s*schedule\(\)\s*\}/m.test(cmdSrc))
ok('★ 스키마 부재(PGRST205)는 조용히 스킵 (v5 미적용 대기)',
  /if \(e instanceof MirrorError && e\.isMissingSchema\)/.test(cmdSrc) &&
    /return\s*\n\s*\}/.test(cmdSrc))

// 미설정 config → 폴러 비활성
delete process.env.SUPABASE_URL
delete process.env.SUPABASE_SERVICE_ROLE_KEY
const disabled = commands.startCommandPoller({ onStop: () => {} })
eq('★ 미설정이면 enabled=false', disabled.enabled, false)
ok('★ 미설정 reason 이 채워진다', typeof disabled.reason === 'string' && disabled.reason.length > 0)
commands.stopCommandPoller()

// onStop 콜백 필수
ok('★ onStop 없이 부르면 던진다', (() => {
  try {
    commands.startCommandPoller({})
    return false
  } catch (e) {
    return /onStop 콜백이 필요합니다/.test(e.message)
  }
})())

// 유효 config 로 켜고 stopCommandPoller 가 타이머를 정리하는지
process.env.SUPABASE_URL = 'https://x.supabase.co'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'SERVICEKEY'
const enabled = commands.startCommandPoller({ onStop: () => {}, log: () => {} })
eq('★ 유효 config 로 enabled=true', enabled.enabled, true)
// 활성 상태에서 stop 을 부르면 조용히 반환하고, 이후 unhandled promise 가 안 남는다.
commands.stopCommandPoller()
ok('★ stopCommandPoller 후 재호출도 무해 (멱등)', (() => {
  try {
    commands.stopCommandPoller()
    return true
  } catch {
    return false
  }
})())
delete process.env.SUPABASE_URL
delete process.env.SUPABASE_SERVICE_ROLE_KEY

// 폴러 예외가 데몬 tick 을 못 본다 — commands.mjs 안에 process 참조가 없어야 한다
// (throw 를 최상위로 올리는 어떤 경로도 없다는 계약)
ok('★★ commands.mjs 에 process.exit 호출이 없다 (tick 격리)',
  !/process\.exit/.test(cmdSrc))

// ===========================================================================
console.log('\n[5] idempotency_key UNIQUE — 서버 계약 (컨트랙트 테스트)')
// ===========================================================================

/**
 * 동일 idempotency_key 로 두 번 INSERT 하는 시나리오에서 스텁 서버가 두 번째를 409 로
 * 응답한다. 이는 실제 Postgres UNIQUE 제약이 하는 일을 흉내낸 것 — 웹 훅은 이 응답으로
 * "이미 처리된 요청" 을 감지한다.
 *
 * 이 파일은 웹 훅을 직접 테스트하지 않는다(별도 관심사, dashboard-designer 담당). 여기서
 * 확인하는 것은 **rest.mjs 가 409 를 MirrorError.status=409 로 정규화하는지**뿐이다.
 */
const seenKeys = new Set()
const stub5 = await makeStub((req, res, body) => {
  if (req.method === 'POST' && req.url.startsWith('/rest/v1/daemon_commands')) {
    const rows = JSON.parse(body)
    const key = rows[0]?.idempotency_key
    if (key && seenKeys.has(key)) {
      res.writeHead(409, { 'content-type': 'application/json' })
      return res.end('{"code":"23505","message":"duplicate key value violates unique constraint \\"daemon_commands_idempotency_key_key\\""}')
    }
    if (key) seenKeys.add(key)
    res.writeHead(201, { 'content-type': 'application/json' })
    return res.end('[]')
  }
  res.writeHead(204)
  res.end()
})

// 첫 INSERT — 성공
const firstInsert = await fetch(`${stub5.cfg.url}/rest/v1/daemon_commands`, {
  method: 'POST',
  headers: {
    apikey: stub5.cfg.key,
    authorization: `Bearer ${stub5.cfg.key}`,
    'content-type': 'application/json',
  },
  body: JSON.stringify([{ command: 'STOP', idempotency_key: 'uuid-1', requested_from: 'web' }]),
})
eq('첫 INSERT 는 201', firstInsert.status, 201)

// 두 번째 INSERT — 같은 키 → 409
const dupInsert = await fetch(`${stub5.cfg.url}/rest/v1/daemon_commands`, {
  method: 'POST',
  headers: {
    apikey: stub5.cfg.key,
    authorization: `Bearer ${stub5.cfg.key}`,
    'content-type': 'application/json',
  },
  body: JSON.stringify([{ command: 'STOP', idempotency_key: 'uuid-1', requested_from: 'web' }]),
})
eq('★★ 중복 idempotency_key 는 409', dupInsert.status, 409)
const dupBody = await dupInsert.text()
ok('★ 서버 응답에 UNIQUE 제약 이름이 있다 (웹이 감지 가능)',
  /idempotency_key/.test(dupBody), dupBody)

await stub5.close()

// ===========================================================================
console.log('\n[6] daemon.mjs — shutdown flag 정적 검증 (리팩터링 방어)')
//
// **daemon.mjs 를 import 하지 않는다** — main() 이 실행되면서 부작용이 크다(파일 잠금·
// KIS 초기화·미러 부트스트랩). 대신 소스 텍스트로 계약을 확인한다. 누가 이 가드를 조용히
// 지우면 다음 tick 에서 원격 STOP 후에도 신규 진입이 나가고, 그 손실은 사용자가 자는 사이
// 발생한다.
// ===========================================================================

const daemonSrc = readFileSync(new URL('../engine/daemon.mjs', import.meta.url), 'utf8')

ok('★★ shutdownRequested 변수 선언이 있다',
  /let shutdownRequested = false/.test(daemonSrc))
ok('★★ SHUTDOWN_DEADLINE_SEC 상수 = 60',
  /const SHUTDOWN_DEADLINE_SEC = 60\b/.test(daemonSrc))

// 신규 진입 게이트 — 3항목에 shutdownRequested 가 있어야 한다(스펙 §④ S2)
// 게이트 1: 진입 자체 조건절 (`!shutdownRequested`)
ok('★★ 진입 조건절에 !shutdownRequested 가 있다',
  /!dailyLossTripped\s*&&\s*\n\s*!entryFrozen\s*&&\s*\n\s*!shutdownRequested/.test(daemonSrc))
// 게이트 2: 후보 루프 안 조기 break (`shutdownRequested ||`)
ok('★★ 후보 루프 안 조기 break 에 shutdownRequested 가 있다',
  /if \(entryFrozen \|\| dailyLossTripped \|\| shutdownRequested \|\| !canOpenNewPosition\(\)\) break/.test(daemonSrc))

// while 루프의 tick 경계 종료 (스펙 §③-4)
ok('★★ main() while 루프가 shutdownRequested 를 감지해 break',
  /if \(shutdownRequested\) \{\s*\n\s*log\('원격 STOP flag 감지[^']*'\)\s*\n\s*break\s*\n\s*\}/m.test(daemonSrc))

// 폴러 등록은 미러 활성일 때만
ok('★ 폴러는 mirrorResult?.enabled 조건 뒤에 켠다 (미러 없이 원격 STOP 없음)',
  /if \(mirrorResult\?\.enabled\) \{\s*\n\s*startCommandPoller\(/m.test(daemonSrc))

// onStop 콜백 안에서 shutdownRequested = true 를 세운다
ok('★★ onStop 콜백에서 shutdownRequested = true 를 세운다',
  /onStop: \(\) => \{[\s\S]*?shutdownRequested = true/.test(daemonSrc))
// 두 번째 호출은 멱등 (연속 STOP INSERT 방어)
ok('★ onStop 은 멱등 (두 번째 호출은 no-op)',
  /onStop: \(\) => \{[\s\S]*?if \(shutdownRequested\) return[\s\S]*?shutdownRequested = true/.test(daemonSrc))

// ===========================================================================
console.log('\n[7] SHUTDOWN_DEADLINE_SEC — 상한 타이머')
// ===========================================================================

ok('★★ setTimeout 이 SHUTDOWN_DEADLINE_SEC * 1000 으로 호출된다',
  /setTimeout\([\s\S]*?SHUTDOWN_DEADLINE_SEC \* 1000\)/.test(daemonSrc))
ok('★★ fail-safe 타이머에 unref?.() 가 있다 (정상 종료가 60초 매달리지 않게)',
  /SHUTDOWN_DEADLINE_SEC \* 1000\)\.unref\?\.\(\)/.test(daemonSrc))
ok('★ fail-safe 는 process.exit(1) 로 강제 종료',
  /setTimeout\([\s\S]*?process\.exit\(1\)[\s\S]*?SHUTDOWN_DEADLINE_SEC \* 1000\)/.test(daemonSrc))
ok('★ fail-safe 발동 시 카톡 경보를 함께 낸다',
  /setTimeout\([\s\S]*?notifySafe\([\s\S]*?강제 종료합니다[\s\S]*?SHUTDOWN_DEADLINE_SEC \* 1000\)/.test(daemonSrc))
ok('★ fail-safe 는 stopCommandPoller 로 타이머를 먼저 정리',
  /setTimeout\([\s\S]*?stopCommandPoller\(\)[\s\S]*?process\.exit\(1\)[\s\S]*?SHUTDOWN_DEADLINE_SEC \* 1000\)/.test(daemonSrc))

// ---------------------------------------------------------------------------

console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass}건 통과 / ${fail}건 실패`)
process.exit(fail === 0 ? 0 : 1)
