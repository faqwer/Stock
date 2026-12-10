#!/usr/bin/env node
/**
 * Supabase 미러 실연결 점검 (docs/WORK-2026-08-10-supabase-mirror.md §4)
 *
 *   node --env-file=.env scripts/supabase-selftest.mjs
 *   node --env-file=.env scripts/supabase-selftest.mjs --read-only   # 마이그레이션·쓰기 없음
 *
 * 확인 순서(화면의 절 번호와 같다):
 *   [1] `.env` 설정과 URL 형식
 *   [2] 부트스트랩(`schema_version`·`exec_sql`) + 밀린 마이그레이션 자동 적용
 *       — 부분 실패 시 사유를 그대로 보여준다
 *   [3] 하트비트 왕복 (쓰기 → 읽기)
 *   [4] ★ Realtime publication **실조회** — positions·watchlist 가 등록돼 있으면 유출이다
 *   [5] ★ RLS 실측 — anon 키로 읽히면 안 된다
 *   [6] 명령 큐(v5) — anon 이 STOP·START 를 못 넣는다
 *   [7] 전략 테이블(v6) — 시딩·FK·CHECK
 *   [8] 클라우드 감시자(v7) — 크론·확장·Vault 시크릿 이름·Edge Function 배포
 *
 * **매매 상태를 건드리지 않는다.** 쓰는 것은 `daemon_heartbeat` 한 행뿐이다.
 * **✗ 가 하나라도 있으면 exit 1 이다.** 확인하지 못한 것은 "확인 불가"로 말하고 정상으로
 * 접지 않는다 — 성공 위장이 이 도구의 유일한 실패 방식이다.
 */

import { DAEMON_VERSION } from '../engine/version.mjs'
import { MirrorError, readConfig, remove, rpc, select, upsert } from '../engine/mirror/rest.mjs'
import {
  BOOTSTRAP_HINT,
  ensureSchema,
  loadMigrations,
  SCHEMA_CACHE_RETRY,
} from '../engine/mirror/schema.mjs'
import { configureWatchdog, functionUrl, invokeKeyState } from '../engine/mirror/watchdog.mjs'
import { S6_REMOVED_STRATEGY_KEYS, STRATEGIES } from './seed-strategies.mjs'

const READ_ONLY = process.argv.includes('--read-only')

const say = (s = '') => process.stdout.write(`${s}\n`)
const ok = (s) => say(`  ✓ ${s}`)
const note = (s) => say(`    ${s}`)

/**
 * ✗ 는 **종료 코드에 반영된다.** 이 도구의 값은 "안 된다"를 말하는 데 있는데, 화면에 ✗ 를
 * 찍고도 마지막에 ✅ + exit 0 으로 끝나면 자동화도 사람도 통과로 읽는다(재리뷰 차단 1).
 */
let failures = 0
const bad = (s) => {
  failures += 1
  say(`  ✗ ${s}`)
}

function die(msg, hint) {
  bad(msg)
  if (hint) for (const line of hint.split('\n')) note(line)
  say()
  process.exit(1)
}

say('\n== Supabase 미러 점검 ==\n')

// ---------------------------------------------------------------------------
say('[1] 설정')
let cfg
try {
  cfg = readConfig()
} catch (e) {
  die(e.message)
}
if (!cfg) {
  die(
    'SUPABASE_URL·SUPABASE_SERVICE_ROLE_KEY가 비어 있습니다 — 미러는 비활성입니다.',
    'GUI 설정 화면의 "모바일 조회(Supabase)" 항목에 넣거나 .env에 직접 적으세요.\n' +
      '이 상태로도 매매는 정상 동작합니다. 웹에서 조회만 되지 않습니다.',
  )
}
ok(`URL ${cfg.url}`)
ok(`service_role 키 ${cfg.key.length}자 · 타임아웃 ${cfg.timeoutMs}ms`)
note('※ 이 키는 RLS를 우회합니다. 브라우저·프론트엔드에는 절대 넣지 마세요.')

// ---------------------------------------------------------------------------
say('\n[2] 부트스트랩 · 스키마')
const local = loadMigrations()
ok(`로컬 마이그레이션 ${local.length}건 (최신 v${local.at(-1)?.version ?? 0})`)

if (READ_ONLY) {
  try {
    const rows = await select(cfg, 'schema_version', 'select=version&order=version.desc&limit=1')
    ok(`원격 스키마 v${rows?.[0]?.version ?? 0}`)
  } catch (e) {
    if (e instanceof MirrorError && e.isMissingSchema) die('부트스트랩 미적용', BOOTSTRAP_HINT)
    die(`조회 실패: ${e.message}`)
  }
  say('\n--read-only — 여기서 멈춥니다.\n')
  process.exit(0)
}

const r = await ensureSchema(cfg, { log: (m) => note(m) })
if (!r.ok) die(r.reason, r.hint)
ok(`원격 스키마 v${r.version}`)
if (r.applied.length) ok(`이번에 적용: ${r.applied.join(', ')}`)

// ★ 부분 실패(ok=true + reason). ensureSchema 는 미러를 살리려고 실패를 접어 반환하는데,
//   그 사유를 여기서 버리면 근본 원인 문자열("must be owner of publication ...")이 사용자
//   눈에 닿는 곳이 한 군데도 없게 된다 — 그걸 보여주는 게 이 스크립트의 존재 이유다.
if (r.reason) {
  bad(`마이그레이션이 끝까지 가지 않았습니다: ${r.reason}`)
  if (r.hint) for (const line of r.hint.split('\n')) note(line)
  note(`로컬 최신 v${local.at(-1)?.version ?? 0} · 원격 v${r.version} — 미러 자체는 이 상태로도 동작합니다.`)
} else if (!r.applied.length) {
  ok('밀린 마이그레이션 없음')
}

// ---------------------------------------------------------------------------
say('\n[3] 하트비트 왕복')
const probe = {
  id: 1,
  last_seen_at: new Date().toISOString(),
  daemon_version: DAEMON_VERSION,
  schema_version: r.version,
  mode: (process.env.TRADING_MODE ?? 'paper').toLowerCase(),
  dry_run: true, // 점검용 기록이지 매매 세션이 아니다
  running: false,
  active_strategy_key: null,
  started_at: null,
  pid: process.pid,
}
try {
  await upsert(cfg, 'daemon_heartbeat', [probe], 'id')
  const back = await select(cfg, 'daemon_heartbeat', 'select=*&id=eq.1')
  if (!back?.[0]) die('쓰기는 됐는데 읽히지 않습니다 — RLS·PostgREST 상태를 확인하세요.')
  ok(`왕복 성공 — daemon_version=${back[0].daemon_version} · schema_version=${back[0].schema_version}`)
  note('running=false로 기록됐습니다. 데몬을 띄우면 true로 바뀝니다.')
} catch (e) {
  die(`하트비트 실패: ${e.message}`)
}

// ---------------------------------------------------------------------------
// Realtime publication (단계 2 · WORK-2026-08-11-mobile-web-viewer.md §10)
//
// **스키마 버전으로 추정하지 않고 실제 상태를 읽는다.** 버전은 "0002 가 커밋됐다"까지만
// 말해 주며, 그 뒤에 사용자가 대시보드에서 positions 의 Realtime 토글을 다시 켰는지는
// 모른다. 0003 은 이미 기록된 버전이라 다시 돌지 않으므로, 조회만이 그 상태를 잡는다.
say('\n[4] Realtime publication')

/** 구독해도 되는 테이블 — 데몬이 행을 **지우지 않는다**(upsert·append 전용). */
const SUBSCRIBED = ['daemon_heartbeat', 'orders', 'fills']
/**
 * 구독하면 안 되는 테이블 — 데몬이 행을 지우거나(positions·watchlist), 향후 GC 로 DELETE 를
 * 붙일 여지가 있어(daemon_commands · WORK-2026-08-16 §③-2) DELETE 이벤트의 RLS 우회 위험선상에 있다.
 */
const FORBIDDEN = ['positions', 'watchlist', 'daemon_commands']

/**
 * @returns {{ rows?: object[], error?: string }} — 던지지 않는다. RPC 가 없는 구버전
 *          프로젝트에서 스크립트가 죽으면 뒤의 RLS 실측까지 못 본다. 대신 **"확인 불가"로
 *          말한다** — 확인 못 한 것을 정상으로 적는 것이 이번 차단의 원인이었다.
 */
async function publicationStatus() {
  // 방금 v4 를 적용했다면 PostgREST 캐시가 아직 함수를 모를 수 있다(notify pgrst 는 비동기).
  // 재시도 정책은 schema.mjs 와 **같은 상수**를 쓴다 — 같은 목적에 두 벌을 두지 않는다.
  const { tries, delayMs } = SCHEMA_CACHE_RETRY
  for (let i = 0; i < tries; i++) {
    try {
      const rows = await rpc(cfg, 'realtime_publication_status', {})
      return { rows: Array.isArray(rows) ? rows : [] }
    } catch (e) {
      if (e instanceof MirrorError && e.isMissingSchema) {
        if (i < tries - 1) {
          await new Promise((res) => setTimeout(res, delayMs))
          continue
        }
        return { error: '조회용 RPC public.realtime_publication_status 가 없습니다 (스키마 v4 미적용)' }
      }
      return { error: e.message }
    }
  }
  return { error: '조회 실패' }
}

const pub = await publicationStatus()
if (pub.error) {
  bad(`publication 상태를 **확인하지 못했습니다** — ${pub.error}`)
  note('이 항목은 "확인 불가"이며 "정상"이 아닙니다. 등록 상태를 모르는 채로 남습니다.')
  note('데몬을 한 번 띄우면 v4 가 자동 적용됩니다. 안 되면 supabase/migrations/0004_realtime_status_rpc.sql 을 SQL Editor 에서 실행하세요.')
} else {
  const names = pub.rows.map((x) => x?.table_name)
  const leaking = FORBIDDEN.filter((t) => names.includes(t))
  const missing = SUBSCRIBED.filter((t) => !names.includes(t))

  if (leaking.length > 0) {
    bad(`★★ ${leaking.join('·')} 가 Realtime publication 에 등록돼 있습니다 — 청산·후보 탈락이 anon 으로 샙니다.`)
    note('Realtime 의 DELETE 이벤트는 RLS 를 타지 않습니다(§10). 데몬은 이 테이블들의 행을 실제로 지웁니다.')
    note('→ 대시보드 Database → Replication 에서 해당 테이블의 Realtime 을 끄거나,')
    note('  supabase/migrations/0003_realtime_no_delete_leak.sql 의 do 블록을 SQL Editor 에서 실행하세요.')
  } else {
    ok('positions·watchlist 미등록 확인 — 청산 시점이 anon 으로 새지 않습니다')
  }

  if (missing.length > 0) {
    bad(`구독 대상 미등록: ${missing.join('·')} — 웹이 실시간 갱신 없이 폴링만 씁니다.`)
    note('기능은 돌지만 UX 가 저하됩니다. 0002 가 적용됐는지 확인하세요.')
  } else {
    ok(`구독 3종 등록 확인 (${SUBSCRIBED.join(' · ')})`)
  }

  // 위 두 목록은 **코드가 아는 테이블**만 판정한다. 그 밖의 이름이 등록돼 있으면 조용히
  // 통과하는데, 그게 정확히 하드코딩 목록의 사각지대다 — 모르는 것은 모른다고 말한다.
  const unexpected = names.filter((n) => !SUBSCRIBED.includes(n) && !FORBIDDEN.includes(n))
  if (unexpected.length > 0) {
    bad(`예상 밖의 테이블이 구독 중입니다: ${unexpected.join('·')}`)
    note('데몬이 그 테이블의 행을 지우면 DELETE 이벤트로 내용이 샙니다(RLS 를 타지 않습니다).')
    note('의도한 등록이 아니면 대시보드 Database → Replication 에서 끄세요.')
  }

  // replica identity full 이면 DELETE 페이로드에 삭제된 행 전체가 실린다 — 남은 3종이
  // 안전한 이유의 절반이 무너진다(대시보드에서 old_record 수신을 켜면 이 설정이 걸린다).
  const full = pub.rows.filter((x) => x?.replica_identity === 'full').map((x) => x.table_name)
  if (full.length > 0) {
    bad(`★ replica identity 가 full 입니다: ${full.join('·')}`)
    note('DELETE 이벤트 페이로드에 삭제된 행 전체가 실립니다 — RLS 를 안 타는 경로로 종목·가격이 나갑니다.')
    note('→ alter table public.<테이블> replica identity default;')
  } else if (pub.rows.length > 0) {
    ok('구독 테이블의 replica identity 가 전부 기본값 — DELETE 페이로드에 행 내용이 실리지 않습니다')
  }

  note(
    `등록 목록: ${pub.rows.map((x) => `${x?.table_name}(${x?.replica_identity})`).join(', ') || '(없음)'}`,
  )
}

// ---------------------------------------------------------------------------
// RLS 실측. anon 키가 있을 때만 — 없으면 건너뛴다(단계 2에서 발급한다).
say('\n[5] RLS')
const anon = (process.env.SUPABASE_ANON_KEY ?? '').trim()
if (!anon) {
  note('SUPABASE_ANON_KEY 미설정 — 실측 생략. 단계 2(모바일 웹) 전에 반드시 확인하세요.')
  note('RLS가 꺼져 있으면 URL과 anon 키를 아는 사람이 전부 읽습니다(§4.1).')
} else {
  // 네트워크 오류·타임아웃을 잡지 않으면 여기서 프로세스가 죽고, 사용자는 "RLS가 확인됐는지"
  // 조차 모른 채 스택트레이스만 본다. **확인 실패는 확인 실패로 말한다.**
  let res, body
  try {
    res = await fetch(`${cfg.url}/rest/v1/positions?select=ticker&limit=1`, {
      headers: { apikey: anon, authorization: `Bearer ${anon}` },
      signal: AbortSignal.timeout(cfg.timeoutMs),
    })
    body = await res.text()
  } catch (e) {
    res = null
    bad(`anon 조회를 못 했습니다 — RLS 확인 불가: ${e?.name === 'TimeoutError' ? `타임아웃 ${cfg.timeoutMs}ms` : (e?.message ?? String(e))}`)
    note('네트워크·URL 문제일 수 있습니다. RLS 가 정상이라는 뜻은 아닙니다.')
  }
  if (res) {
    // anon에는 어떤 정책도 만들지 않았다 → 200이면 빈 배열이어야 한다. 행이 나오면 RLS가 없다.
    const leaked = res.ok && body.trim() !== '[]'
    if (leaked) {
      bad('★★ anon 키로 positions가 읽힙니다 — RLS가 걸려 있지 않습니다.')
      note('supabase/migrations/0001_init.sql의 RLS 블록이 적용됐는지 확인하세요.')
    } else {
      ok('anon 키로는 읽히지 않습니다 (RLS 정상)')
    }
  }
}

// ---------------------------------------------------------------------------
// 명령 큐 (v5 · docs/archive/WORK-2026-08-16-stage-3-command-queue.md §⑤-1)
//
// 이 절이 실증하는 것:
//   1) v5 스키마가 적용됐다 (테이블 존재)
//   2) anon 은 STOP 도 START 도 INSERT 하지 못한다 (RLS + check 조합)
//   3) `daemon_commands` 가 Realtime publication 에 등록돼 있지 않다
//      — 절 [4] 의 FORBIDDEN 목록 확장으로 이미 검사됐다. 여기서는 근거만 못박는다.
//
// Realtime 검사를 이 절에 다시 넣지 않는 이유: 검사 규칙이 두 벌로 갈라지면 회귀가 한쪽만
// 잡히는 사고가 난다(schema.mjs·selftest 의 SCHEMA_CACHE_RETRY 를 한 곳에 둔 것과 같은 원칙).
say('\n[6] 명령 큐 (v5)')

// v5 스키마 존재 확인 — service_role 로 select. RLS 를 우회하므로 정책과 무관하게 답한다.
//
// **첫 실행 위양성 방어.** ensureSchema 는 v5 를 적용한 뒤 기존 테이블(daemon_heartbeat)
// 하나로만 캐시를 기다리는데, **새로 만든 daemon_commands 는 아직 PostgREST 스키마 캐시에
// 없다** (`notify pgrst` 가 비동기). 재시도 없이 한 번만 조회하면 첫 실행이 항상 404 로
// 실패하고, 두 번째 실행부터 통과한다 — 정확히 "실패 위장"이라 selftest 존재 이유와 반대다.
// 절 [4] publicationStatus 와 같은 SCHEMA_CACHE_RETRY 재시도 루프로 접는다.
let v5Ready = false
{
  const { tries, delayMs } = SCHEMA_CACHE_RETRY
  let lastError = null
  for (let i = 0; i < tries; i++) {
    try {
      await select(cfg, 'daemon_commands', 'select=id&limit=1')
      ok('daemon_commands 테이블 존재 (v5 적용됨)')
      v5Ready = true
      break
    } catch (e) {
      lastError = e
      if (e instanceof MirrorError && e.isMissingSchema && i < tries - 1) {
        await new Promise((res) => setTimeout(res, delayMs))
        continue
      }
      break
    }
  }
  if (!v5Ready) {
    if (lastError instanceof MirrorError && lastError.isMissingSchema) {
      bad('daemon_commands 테이블이 없습니다 — 마이그레이션 v5 가 아직 적용되지 않았습니다.')
      note('데몬을 한 번 띄우거나 이 스크립트를 --read-only 없이 다시 돌리면 자동 적용됩니다.')
    } else {
      bad(`daemon_commands 조회 실패: ${lastError?.message ?? '알 수 없는 오류'}`)
    }
  }
}

// anon 이 STOP·START 를 넣지 못하는지 실증. anon 키가 없으면 절 [5] 와 같이 "실측 생략" 처리.
if (!v5Ready) {
  note('테이블이 없어 anon INSERT 실증도 건너뜁니다.')
} else if (!anon) {
  note('SUPABASE_ANON_KEY 미설정 — anon INSERT 실증 생략. 단계 3 완료 전에 반드시 확인하세요.')
} else {
  // POST /rest/v1/daemon_commands. return=minimal 로 응답 본문을 요구하지 않는다.
  // AbortSignal.timeout 로 네트워크 지연이 스크립트를 멈추지 않게 한다.
  const stamp = Date.now()
  const tryAnonInsert = async (label, payload) => {
    let res, body
    try {
      res = await fetch(`${cfg.url}/rest/v1/daemon_commands`, {
        method: 'POST',
        headers: {
          apikey: anon,
          authorization: `Bearer ${anon}`,
          'content-type': 'application/json',
          prefer: 'return=minimal',
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(cfg.timeoutMs),
      })
      body = await res.text().catch(() => '')
    } catch (e) {
      // 네트워크·타임아웃은 "확인 불가" — 절 [5] 와 같은 규칙. 정상으로 접지 않는다.
      bad(`anon ${label} 시도를 못 했습니다 — RLS 확인 불가: ${e?.name === 'TimeoutError' ? `타임아웃 ${cfg.timeoutMs}ms` : (e?.message ?? String(e))}`)
      note('네트워크·URL 문제일 수 있습니다. RLS 가 정상이라는 뜻은 아닙니다.')
      return
    }
    // 성공(2xx)이면 정책이 뚫린 것. 실패 코드(401/403/409 등)면 정상 차단.
    if (res.ok) {
      bad(`★★ anon 이 ${label} INSERT 에 성공했습니다 — RLS 정책이 뚫렸습니다.`)
      note(`응답 본문(앞 200자): ${body.slice(0, 200)}`)
      note('supabase/migrations/0005_daemon_commands.sql 의 web_stop_only 정책이 적용됐는지 확인하세요.')
    } else {
      ok(`anon ${label} INSERT 차단 확인 (HTTP ${res.status})`)
    }
  }
  await tryAnonInsert('STOP', {
    command: 'STOP',
    idempotency_key: `selftest-anon-stop-${stamp}`,
    requested_from: 'web',
  })
  await tryAnonInsert('START', {
    command: 'START',
    idempotency_key: `selftest-anon-start-${stamp}`,
    requested_from: 'web',
  })
  note('※ Realtime publication 미등록은 [4] 절이 함께 검사합니다 (FORBIDDEN 목록에 포함).')
}

// ---------------------------------------------------------------------------
// 전략 테이블 (v6 · docs/WORK-2026-08-17-stage-4-strategies.md §⑤-1)
//
// 이 절이 실증하는 것:
//   1) v6 스키마가 적용됐다 (`strategies`·`settings` 테이블 존재)
//   2) 시딩이 로컬 SSOT(`seed-strategies.mjs::STRATEGIES`)와 같은 키 집합을 갖는다
//      (⑤ S6 이 옛 `default-*` 3종을 지우고 일간 전략 8행으로 갈아탔다 · 0018)
//   3) FK 위반: `settings.uptrend_strategy_key = 'nonexistent'` INSERT → 에러
//   4) CHECK 위반: `strategies.allowed_regimes = array['DOWNTREND']` INSERT → 에러
//   5) 재실행 안전 — 위 위반 케이스가 쓰기 부산물을 남기지 않는다
//      (위반은 원자적으로 롤백되지만, 성공한 위반이 있다면 뒷정리한다)
//
// **뒷정리 규약.** 위반 케이스가 예상과 달리 성공하면 (= 방어선이 뚫린 것) selftest 은 그
// 사실을 실패로 보고하고 **행을 즉시 삭제**한다. 실패 보고와 뒷정리를 함께 하지 않으면
// 재실행 시 이 절이 "이미 존재하는 잘못된 행" 때문에 다른 이유로 다시 실패한다.
// ---------------------------------------------------------------------------
say('\n[7] 전략 테이블 (v6)')

let v6Ready = false
{
  const { tries, delayMs } = SCHEMA_CACHE_RETRY
  let lastError = null
  for (let i = 0; i < tries; i++) {
    try {
      await select(cfg, 'strategies', 'select=strategy_key&limit=1')
      await select(cfg, 'settings', 'select=id&limit=1')
      ok('strategies·settings 테이블 존재 (v6 적용됨)')
      v6Ready = true
      break
    } catch (e) {
      lastError = e
      if (e instanceof MirrorError && e.isMissingSchema && i < tries - 1) {
        await new Promise((res) => setTimeout(res, delayMs))
        continue
      }
      break
    }
  }
  if (!v6Ready) {
    if (lastError instanceof MirrorError && lastError.isMissingSchema) {
      bad('strategies/settings 테이블이 없습니다 — 마이그레이션 v6 가 아직 적용되지 않았습니다.')
      note('데몬을 한 번 띄우거나 이 스크립트를 --read-only 없이 다시 돌리면 자동 적용됩니다.')
    } else {
      bad(`strategies 조회 실패: ${lastError?.message ?? '알 수 없는 오류'}`)
    }
  }
}

if (v6Ready) {
  // 시딩 존재 확인 — **기대 목록의 원천은 로컬 SSOT 상수 하나다**(사본을 두면 갈라진다).
  // ⑤ S6 이 옛 `default-*` 3종을 지웠으므로 그 잔존도 함께 본다 — 남아 있으면 사용자가
  // GUI 에서 다시 켤 수 있고, 그 전략들은 진입 조건이 없어 아무 종목이나 통과시킨다.
  try {
    const seeded = await select(cfg, 'strategies', 'select=strategy_key')
    const keys = (seeded ?? []).map((r) => r.strategy_key)
    const expected = Object.keys(STRATEGIES)
    const missing = expected.filter((k) => !keys.includes(k))
    // ⑤ S6 이 지운 3종. **리터럴 목록이다** — `startsWith('default-')` 로 재면 사용자가
    // `default-` 로 시작하는 키를 만들었을 때 거짓 경보가 난다(GUI 는 임의 키를 허용한다).
    // EU ③ — `core-monthly-factor` 는 로컬 맵에서만 지우고 DB 행은 남긴다(positions FK · 마이그레이션 없음 · 스펙 §2).
    //   남아 있는 것이 정상이므로 잔재로 판정하지 않는다(⛔ 넣으면 v18+ 전 설치가 영구 exit 1).
    const DB_KEPT_KEYS = ['core-monthly-factor']
    const stale = keys.filter((k) => S6_REMOVED_STRATEGY_KEYS.includes(k) && !DB_KEPT_KEYS.includes(k))
    // ⚠️ **버전 인지형이다.** `0018` 3절 DELETE 는 `positions.strategy_key` FK 참조가 남아
    //    있으면 `23503` 으로 트랜잭션 전체를 롤백하고, 그러면 `schema_version` 도 안 올라
    //    **다음 부팅에 자동 재시도**된다(`engine/mirror/schema.mjs:126`). 그 정상적인 재시도
    //    중간 상태를 `bad()` 로 찍으면 사용자가 있지도 않은 결함을 쫓는다.
    const applied = Number(r.version) >= 18
    if (missing.length === 0 && stale.length === 0) {
      ok(`전략 시딩 확인 ${expected.length}건 (로컬 SSOT 와 키 집합 일치)`)
    } else {
      if (missing.length > 0) bad(`전략 시딩 누락: ${missing.join(', ')}`)
      if (stale.length > 0) {
        if (applied) {
          bad(`삭제됐어야 할 옛 전략이 남아 있습니다: ${stale.join(', ')}`)
          note(
            '데몬을 한 번 기동하면 ensureLocalSeed 규칙 11 이 로컬 맵에서 지우고 미러가 따라옵니다. ' +
              '그래도 남으면 로컬 state/strategies.json 을 확인하세요.',
          )
        } else {
          note(
            `옛 전략 ${stale.join(', ')} 이(가) 남아 있습니다 — schema_version=${r.version} 이라 ` +
              '마이그레이션 0018(⑤ 일간 전략 8행 + 전환 + 옛 3행 삭제)이 아직 적용되지 않았습니다. ' +
              '데몬을 기동하면 자동 적용됩니다.',
          )
        }
      }
    }
  } catch (e) {
    bad(`시딩 조회 실패: ${e.message}`)
  }

  // FK 위반 실증. `settings.uptrend_strategy_key = 'nonexistent'` INSERT 시도.
  // settings 는 단일 행 (id=1) 이라 update-by-insert 도 안 되므로 임시 id 로 넣어 본다 —
  // 하지만 `check (id = 1)` 이 먼저 걸린다. 그래서 FK 위반을 실증하는 자연스러운 경로는
  // strategies 에 존재하지 않는 키를 참조하는 **다른 방식**이 아니라, id=1 을 그대로 두고
  // `on conflict do update` 로 값을 바꿔 보는 것이다. 하지만 이 selftest 는 매매 상태를
  // 건드리지 않아야 하므로(파일 헤더 규약), **service_role 로 FK 위반이 실제로 던져지는지**
  // 만 확인하고 성공 케이스는 만들지 않는다.
  //
  // 대안: strategies 에 존재하지 않는 키로 settings 신규 INSERT (id=2 는 CHECK 위반이라
  // 순서상 CHECK 가 먼저 터지고 FK 는 시험되지 않는다). 이 절은 그래서 **CHECK 와 FK 를
  // 분리하지 않고** id=1 upsert 로 FK 를 시험한다. upsert 는 update 로 접히므로 원본 값이
  // 유지된다 — 위반이 던지면 트랜잭션 롤백, 던지지 않으면 우리가 원복.
  try {
    // 원본 값 백업 (원복용)
    const original = await select(cfg, 'settings', 'select=*&id=eq.1')
    if (!original?.[0]) {
      bad('settings 행이 없습니다 — 시딩이 안 된 상태')
    } else {
      const backup = original[0]
      let violated = false
      try {
        await upsert(
          cfg,
          'settings',
          [{ ...backup, uptrend_strategy_key: 'nonexistent-strategy' }],
          'id',
        )
      } catch (e) {
        if (e instanceof MirrorError && /violates foreign key|foreign key/i.test(e.body ?? e.message ?? '')) {
          ok('FK 제약 확인 — 존재하지 않는 strategy_key 는 거부')
          violated = true
        } else {
          bad(`FK 시험이 예상과 다른 에러: ${e.message}`)
          violated = true
        }
      }
      if (!violated) {
        // upsert 가 성공했다 = FK 가 안 걸렸다. 즉시 원복하고 실패 보고.
        bad('★★ FK 제약이 없습니다 — `settings.uptrend_strategy_key` 가 존재하지 않는 값을 받았습니다.')
        try {
          await upsert(cfg, 'settings', [backup], 'id')
          note('원본 값으로 원복했습니다.')
        } catch (e) {
          note(`원복 실패: ${e.message} — 손으로 settings 를 확인하세요.`)
        }
      }
    }
  } catch (e) {
    bad(`FK 시험 준비 실패: ${e.message}`)
  }

  // CHECK 위반 실증. `strategies.allowed_regimes = array['DOWNTREND']` INSERT 시도.
  // 임시 키로 넣어 본다 — 성공하면(=CHECK 가 없음) 즉시 삭제.
  const stamp = Date.now()
  const canaryKey = `selftest-canary-${stamp}`
  let canaryLeft = false
  try {
    await upsert(
      cfg,
      'strategies',
      [{
        strategy_key: canaryKey,
        display_name: 'selftest canary (immediate delete)',
        max_positions: 0,
        position_size_pct: 0,
        stop_loss_pct: -1,
        take_profit_1_pct: 1,
        take_profit_2_pct: null,
        trailing_stop_pct: 1,
        max_daily_loss_pct: -1,
        allow_new_entry: false,
        allowed_regimes: ['DOWNTREND'],
        active: false,
      }],
      'strategy_key',
    )
    // 여기 도달했다 = CHECK 가 없다. 방어선이 뚫린 것.
    canaryLeft = true
    bad('★★ DOWNTREND CHECK 제약이 없습니다 — allowed_regimes 에 DOWNTREND 가 들어갑니다.')
    note('supabase/migrations/0006_strategies_and_settings.sql 의 `no_downtrend_strategy` 제약이 적용됐는지 확인하세요.')
  } catch (e) {
    if (e instanceof MirrorError && /violates check constraint|check constraint/i.test(e.body ?? e.message ?? '')) {
      ok('CHECK 제약 확인 — allowed_regimes 에 DOWNTREND 는 거부')
    } else {
      bad(`CHECK 시험이 예상과 다른 에러: ${e.message}`)
    }
  }
  if (canaryLeft) {
    // 방어선이 뚫린 상태에서도 뒷정리는 한다 — 재실행 시 다른 이유로 실패하지 않게.
    try {
      await remove(cfg, 'strategies', `strategy_key=eq.${encodeURIComponent(canaryKey)}`)
      note('canary 행을 원복 삭제했습니다.')
    } catch (e) {
      note(`canary 삭제 실패: ${e.message} — 손으로 strategies 를 확인하세요 (strategy_key=${canaryKey}).`)
    }
  }

  // ── §④ S2 FK 신규 강제 실증. v6 는 FK 를 NOT VALID 로 부여했고 S2 에서 validate 를 시도한다.
  // 상태와 무관하게 **신규 INSERT/UPDATE 는 항상 강제**되어야 한다(NOT VALID 의 정의). 존재하지
  // 않는 strategy_key 를 가진 positions 행을 INSERT 시도 → 23503 + positions_strategy_key_fk 응답.
  //
  // 방어선이 뚫려 있으면(=행이 통과) 즉시 삭제하고 실패 보고한다. 뚫린 상태에서도 뒷정리는
  // 한다(재실행 시 다른 이유로 실패하지 않게 · CHECK 절 규약과 동일).
  {
    const canaryTicker = `SELF${Date.now().toString().slice(-6)}`
    const nonexistentKey = `nonexistent-strategy-canary-${Date.now()}`
    let positionLeft = false
    try {
      await upsert(
        cfg,
        'positions',
        [{
          ticker: canaryTicker,
          dry_run: true, // 실거래 파티션을 건드리지 않는다 — 매매 안전 파일 헤더 규약
          qty: 0,
          avg_price: 0,
          pending: false,
          strategy_key: nonexistentKey,
        }],
        'ticker,dry_run',
      )
      positionLeft = true
      bad('★★ positions.strategy_key FK 가 없습니다 — 존재하지 않는 키가 통과됐습니다.')
      note('supabase/migrations/0006 의 positions_strategy_key_fk 부여와 데몬 부팅 시 validate 로그를 확인하세요.')
    } catch (e) {
      const body = e instanceof MirrorError ? (e.body ?? e.message ?? '') : String(e.message ?? '')
      if (e instanceof MirrorError && /positions_strategy_key_fk|foreign key/i.test(body)) {
        ok('positions FK 신규 강제 확인 — 존재하지 않는 strategy_key 는 거부 (23503)')
      } else {
        bad(`FK 신규 강제 시험이 예상과 다른 에러: ${e.message}`)
      }
    }
    if (positionLeft) {
      try {
        await remove(
          cfg,
          'positions',
          `ticker=eq.${encodeURIComponent(canaryTicker)}&dry_run=eq.true`,
        )
        note('canary positions 행을 원복 삭제했습니다.')
      } catch (e) {
        note(`canary positions 삭제 실패: ${e.message} — 손으로 positions 를 확인하세요 (ticker=${canaryTicker}, dry_run=true).`)
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 클라우드 감시자 (v7 · docs/WORK-2026-08-17-stage-5-failure-defense.md §④ S2)
//
// 이 절이 실증하는 것:
//   1) v7 스키마가 적용됐다 (감시자 컬럼 2개 + `watchdog_status()` 함수)
//   2) `pg_cron`·`pg_net` 확장이 켜져 있고 1분 크론이 등록돼 활성이다
//   3) Vault 에 감시자 시크릿 3종이 있다 — **이름만 본다. 값은 조회하지 않는다**
//   4) Edge Function 이 배포돼 있다 (health-check 200)
//
// **엄격도는 `.env` 가 정한다.** `WATCHDOG_INVOKE_KEY` 가 있으면 "감시자를 쓰겠다"는
// 선언이므로 위 항목이 하나라도 어긋나면 ✗ 다. 없으면 감시자를 안 쓰는 설치이므로 안내만
// 남긴다 — 절 [5]·[6]의 anon 키 규약과 같은 패턴이다. 반대로 **v7 스키마 자체는 선택이
// 아니다**(마이그레이션은 모두에게 적용된다).
// ---------------------------------------------------------------------------
say('\n[8] 클라우드 감시자 (v7)')

// ★ **"안 쓴다"와 "잘못 넣었다"를 가른다.** 짧은 키를 관대 모드로 접으면 감시자를 켰다고
// 믿는 사용자에게 "쓰지 않는 설치로 봅니다"가 뜨고, 사고 때 아무 알림도 안 온다.
const keyState = invokeKeyState()
if (keyState === 'too-short') {
  bad('WATCHDOG_INVOKE_KEY 가 너무 짧습니다(16자 이상 필요) — 감시자가 꺼져 있습니다.')
  note('.env.example 의 생성 명령으로 다시 만들고 Edge Function 시크릿과 같은 값으로 맞추세요.')
}
const strict = keyState === 'ok'
const flag = strict ? bad : note

let status = null
{
  const { tries, delayMs } = SCHEMA_CACHE_RETRY
  let lastError = null
  for (let i = 0; i < tries; i++) {
    try {
      status = await rpc(cfg, 'watchdog_status', {})
      break
    } catch (e) {
      lastError = e
      if (e instanceof MirrorError && e.isMissingSchema && i < tries - 1) {
        await new Promise((res) => setTimeout(res, delayMs))
        continue
      }
      break
    }
  }
  if (status === null) {
    if (lastError instanceof MirrorError && lastError.isMissingSchema) {
      bad('watchdog_status 함수가 없습니다 — 마이그레이션 v7 이 아직 적용되지 않았습니다.')
      note('데몬을 한 번 띄우거나 이 스크립트를 --read-only 없이 다시 돌리면 자동 적용됩니다.')
    } else {
      bad(`watchdog_status 조회 실패: ${lastError?.message ?? '알 수 없는 오류'}`)
    }
  } else {
    ok('watchdog_status 함수 존재 (v7 적용됨)')
  }
}

// 감시자 컬럼 2개. PostgREST 는 없는 컬럼을 지목하면 400 을 준다 — 조회 성공이 곧 존재 증명이다.
try {
  await select(cfg, 'daemon_heartbeat', 'select=stale_alerted_at,last_alive_check_at&limit=1')
  ok('daemon_heartbeat 감시자 컬럼 2개 존재 (stale_alerted_at · last_alive_check_at)')
} catch (e) {
  bad(`감시자 컬럼 조회 실패 — v7 이 덜 적용됐을 수 있습니다: ${e.message}`)
}

// 감시자 설정 주입. **데몬만 이걸 하면 실측이 "데몬을 띄웠다가 다시 selftest" 왕복이 된다** —
// 이 스크립트는 "미러 사용 준비"를 완결시키는 도구이므로 같은 주입을 여기서도 한다(데몬 부팅
// 경로와 같은 함수라 두 벌로 갈라지지 않는다). `--read-only` 에서는 하지 않는다.
if (strict && !READ_ONLY && status) {
  const w = await configureWatchdog(cfg, { log: (m) => note(m) })
  if (!w.configured) bad(`감시자 설정 주입 실패: ${w.reason}`)
  else {
    // 4종은 **전부 아니면 전무**로 올라간다(engine/mirror/watchdog.mjs) — 부분 성공 분기가 없다.
    ok('감시자 설정 주입 완료 (함수 주소·호출 키·텔레그램 자격)')
    // 주입 직후의 상태로 아래 판정을 하도록 다시 읽는다.
    status = await rpc(cfg, 'watchdog_status', {}).catch(() => status)
  }
}

if (status) {
  const names = Array.isArray(status.secret_names) ? status.secret_names : []
  // 0019 의 `watchdog_status()` 가 세는 4종과 같은 집합이어야 한다 — 여기만 늘리면 "누락"
  // 판정이 영원히 참이 되고, 저쪽만 늘리면 빠진 시크릿을 아무도 알려 주지 않는다.
  const need = ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID', 'WATCHDOG_FUNCTION_URL', 'WATCHDOG_INVOKE_KEY']
  const missing = need.filter((n) => !names.includes(n))

  if (!strict) {
    note('WATCHDOG_INVOKE_KEY 미설정 — 감시자를 쓰지 않는 설치로 봅니다(경보 없음).')
    note('켜려면: .env 에 WATCHDOG_INVOKE_KEY 를 넣고 → supabase functions deploy notify-daemon-stale --no-verify-jwt')
    note(`현재 상태: pg_cron=${status.pg_cron} · pg_net=${status.pg_net} · 크론=${status.job_scheduled} · 시크릿 ${names.length}/4`)
  } else {
    if (status.pg_cron === true) ok('pg_cron 확장 활성')
    else flag('pg_cron 확장이 꺼져 있습니다 — 감시자가 돌지 않습니다 (대시보드 → Database → Extensions).')

    if (status.pg_net === true) ok('pg_net 확장 활성')
    else flag('pg_net 확장이 꺼져 있습니다 — 경보를 보낼 통로가 없습니다.')

    if (status.job_scheduled === true && status.job_active !== false) {
      ok(`크론 daemon-alive-check 등록·활성 (${status.job_schedule ?? '?'})`)
    } else if (status.job_scheduled === true) {
      flag('크론이 등록됐지만 비활성 상태입니다 (cron.job.active = false).')
    } else {
      flag('크론 daemon-alive-check 이 등록되지 않았습니다 — 확장을 켠 뒤 데몬을 다시 띄우세요.')
    }

    if (missing.length === 0) ok('Vault 감시자 시크릿 4종 등록 확인 (이름만 조회)')
    else {
      flag(`Vault 시크릿 누락: ${missing.join(', ')}`)
      if (missing.includes('TELEGRAM_BOT_TOKEN') || missing.includes('TELEGRAM_CHAT_ID')) {
        note('.env 의 TELEGRAM_BOT_TOKEN·TELEGRAM_CHAT_ID 를 채우고 데몬을 한 번 띄우세요 — 둘 다 있어야 4종이 함께 올라갑니다(부분 주입은 하지 않습니다).')
      }
      if (missing.includes('WATCHDOG_FUNCTION_URL') || missing.includes('WATCHDOG_INVOKE_KEY')) {
        note('이 둘은 데몬 기동 시 자동으로 채워집니다(engine/mirror/watchdog.mjs).')
      }
    }

    note(`임계 ${status.stale_threshold_sec ?? '?'}초 · 마지막 감시 ${status.last_alive_check_at ?? '(아직 없음)'} · 경보 상태 ${status.stale_alerted_at ?? 'null(정상)'}`)
    if (status.job_scheduled === true && !status.last_alive_check_at) {
      note('※ 크론은 등록됐지만 아직 한 번도 돌지 않았습니다 — 1분 뒤 다시 확인하세요.')
    }
  }
}

// Edge Function health-check. URL 은 SUPABASE_URL 에서 파생한다(감시 함수가 쓰는 값과 같은
// 규칙 — engine/mirror/watchdog.mjs 가 한 곳에서 만든다).
{
  const url = functionUrl(cfg.url)
  if (!strict) {
    note(`Edge Function 확인 생략 — 감시자 비활성. (배포되면 ${url})`)
  } else {
    try {
      const res = await fetch(url, { method: 'GET', signal: AbortSignal.timeout(cfg.timeoutMs) })
      if (res.ok) ok('Edge Function notify-daemon-stale 배포 확인 (health 200)')
      else if (res.status === 401) {
        bad(`Edge Function 이 401 을 냈습니다 — JWT 검증이 켜져 있습니다 (HTTP ${res.status}).`)
        note('supabase functions deploy notify-daemon-stale --no-verify-jwt 로 다시 배포하세요. 인증은 함수 자체가 WATCHDOG_INVOKE_KEY 로 합니다.')
      } else {
        bad(`Edge Function health-check 실패 (HTTP ${res.status}) — 배포되지 않았을 수 있습니다.`)
        note(`URL: ${url}`)
      }
    } catch (e) {
      // 네트워크·타임아웃은 "확인 불가"다. 정상으로 접지 않는다(절 [5] 규약).
      bad(`Edge Function 을 확인하지 못했습니다: ${e?.name === 'TimeoutError' ? `타임아웃 ${cfg.timeoutMs}ms` : (e?.message ?? String(e))}`)
      note(`URL: ${url}`)
    }
  }
}

if (failures > 0) {
  say(`\n❌ ${failures}건이 걸렸습니다 — 위 ✗ 항목을 해결한 뒤 다시 실행하세요.\n`)
  process.exit(1)
}
say('\n✅ 미러 사용 준비 완료. 데몬을 띄우면 상태가 올라갑니다.\n')
