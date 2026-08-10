#!/usr/bin/env node
/**
 * Supabase 미러 실연결 점검 (docs/WORK-2026-08-10-supabase-mirror.md §4)
 *
 *   node --env-file=.env scripts/supabase-selftest.mjs
 *   node --env-file=.env scripts/supabase-selftest.mjs --read-only   # 마이그레이션·쓰기 없음
 *
 * 확인 순서:
 *   1) `.env` 설정과 URL 형식
 *   2) 부트스트랩 여부 (`schema_version` · `exec_sql`)
 *   3) 밀린 마이그레이션 자동 적용
 *   4) 하트비트 왕복 (쓰기 → 읽기)
 *   5) ★ RLS 실측 — anon 키로 읽히면 안 된다
 *
 * **매매 상태를 건드리지 않는다.** 쓰는 것은 `daemon_heartbeat` 한 행뿐이다.
 */

import { DAEMON_VERSION } from '../engine/version.mjs'
import { MirrorError, readConfig, select, upsert } from '../engine/mirror/rest.mjs'
import { BOOTSTRAP_HINT, ensureSchema, loadMigrations } from '../engine/mirror/schema.mjs'

const READ_ONLY = process.argv.includes('--read-only')

const say = (s = '') => process.stdout.write(`${s}\n`)
const ok = (s) => say(`  ✓ ${s}`)
const bad = (s) => say(`  ✗ ${s}`)
const note = (s) => say(`    ${s}`)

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
else ok('밀린 마이그레이션 없음')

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
// 0002 마이그레이션이 등록 직후 자기 검증한다 — 스키마 v2 적용 = 5종 등록 완료.
// pg_publication_tables 는 pg_catalog 뷰라 PostgREST 로 여기서 직접 조회할 수 없다.
say('\n[4] Realtime publication')
if (r.version >= 2) {
  ok('5종 등록 (daemon_heartbeat · positions · watchlist · orders · fills)')
  note('마이그레이션 0002 가 등록 후 pg_publication_tables 자기 검증을 통과했습니다.')
} else {
  bad(`스키마가 v${r.version} 입니다 — v2 (모바일 웹) 미적용`)
  note('데몬 재기동으로 자동 적용되지 않으면 supabase/migrations/0002_web_viewer.sql 을 손으로 확인하세요.')
}

// ---------------------------------------------------------------------------
// RLS 실측. anon 키가 있을 때만 — 없으면 건너뛴다(단계 2에서 발급한다).
say('\n[5] RLS')
const anon = (process.env.SUPABASE_ANON_KEY ?? '').trim()
if (!anon) {
  note('SUPABASE_ANON_KEY 미설정 — 실측 생략. 단계 2(모바일 웹) 전에 반드시 확인하세요.')
  note('RLS가 꺼져 있으면 URL과 anon 키를 아는 사람이 전부 읽습니다(§4.1).')
} else {
  const res = await fetch(`${cfg.url}/rest/v1/positions?select=ticker&limit=1`, {
    headers: { apikey: anon, authorization: `Bearer ${anon}` },
    signal: AbortSignal.timeout(cfg.timeoutMs),
  })
  const body = await res.text()
  // anon에는 어떤 정책도 만들지 않았다 → 200이면 빈 배열이어야 한다. 행이 나오면 RLS가 없다.
  const leaked = res.ok && body.trim() !== '[]'
  if (leaked) {
    bad('★★ anon 키로 positions가 읽힙니다 — RLS가 걸려 있지 않습니다.')
    note('supabase/migrations/0001_init.sql의 RLS 블록이 적용됐는지 확인하세요.')
    say()
    process.exit(1)
  }
  ok('anon 키로는 읽히지 않습니다 (RLS 정상)')
}

say('\n✅ 미러 사용 준비 완료. 데몬을 띄우면 상태가 올라갑니다.\n')
