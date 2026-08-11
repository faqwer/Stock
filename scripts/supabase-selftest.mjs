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
 *
 * **매매 상태를 건드리지 않는다.** 쓰는 것은 `daemon_heartbeat` 한 행뿐이다.
 * **✗ 가 하나라도 있으면 exit 1 이다.** 확인하지 못한 것은 "확인 불가"로 말하고 정상으로
 * 접지 않는다 — 성공 위장이 이 도구의 유일한 실패 방식이다.
 */

import { DAEMON_VERSION } from '../engine/version.mjs'
import { MirrorError, readConfig, rpc, select, upsert } from '../engine/mirror/rest.mjs'
import {
  BOOTSTRAP_HINT,
  ensureSchema,
  loadMigrations,
  SCHEMA_CACHE_RETRY,
} from '../engine/mirror/schema.mjs'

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
/** 구독하면 안 되는 테이블 — 데몬이 행을 지우고, DELETE 이벤트는 RLS 를 타지 않는다. */
const FORBIDDEN = ['positions', 'watchlist']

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

if (failures > 0) {
  say(`\n❌ ${failures}건이 걸렸습니다 — 위 ✗ 항목을 해결한 뒤 다시 실행하세요.\n`)
  process.exit(1)
}
say('\n✅ 미러 사용 준비 완료. 데몬을 띄우면 상태가 올라갑니다.\n')
