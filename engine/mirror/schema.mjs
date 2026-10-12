/**
 * 스키마 부트스트랩 감지 + 순차 마이그레이션 (docs/SystemDesign.md §8.1)
 *
 * 사용자마다 자기 Supabase를 쓰므로, 테이블 구조를 바꾸면 N개의 프로젝트를 전부 올려야 한다.
 * 손으로 SQL을 돌리게 하면 며칠 안에 버전이 제각각 갈라진다 → 데몬이 기동 시 자동 적용한다.
 *
 * **단 첫 삽은 사람이 뜬다.** PostgREST에는 DDL이 없으므로 DDL 통로(`exec_sql`)를 만들
 * 방법이 없다. `supabase/0000_bootstrap.sql`을 SQL Editor에 1회 붙여넣는 것이 그 삽이며,
 * 안 돼 있으면 여기서 **미러만 끄고 기동은 통과시킨다** — 미러는 매매의 전제가 아니다.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { REPO_ROOT } from '../paths.mjs'
import { MirrorError, rpc, select } from './rest.mjs'

/**
 * 마이그레이션은 **코드 루트**에 있다(데이터 루트가 아니다) — 코드와 함께 배포되는 자산이다.
 *
 * 설치본에서는 `engine/`이 `resources/engine/`이므로 `supabase/`도 같은 `resources/` 아래에
 * 들어가야 한다(단계 2.5의 `electron-builder.yml` `extraResources` 대상).
 */
const MIGRATIONS_DIR = join(REPO_ROOT, 'supabase', 'migrations')
const BOOTSTRAP_FILE = join(REPO_ROOT, 'supabase', '0000_bootstrap.sql')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** `0001_init.sql` → { version: 1, name, sql } */
export function loadMigrations(dir = MIGRATIONS_DIR) {
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter((f) => /^\d{4,}_.*\.sql$/.test(f))
    .sort()
    .map((f) => ({
      version: Number(f.slice(0, f.indexOf('_'))),
      name: f,
      sql: readFileSync(join(dir, f), 'utf8'),
    }))
    .filter((m) => Number.isFinite(m.version) && m.version > 0)
}

export const BOOTSTRAP_HINT =
  `Supabase 부트스트랩이 안 돼 있습니다. 대시보드 → SQL Editor 에서 아래 파일을 1회 실행하세요:\n` +
  `  ${BOOTSTRAP_FILE}\n` +
  `그 뒤 데몬을 다시 띄우면 나머지 스키마는 자동으로 적용됩니다. (미러 없이도 매매는 정상 동작합니다.)`

/**
 * 현재 스키마 버전. 대장 테이블이 없으면 null(= 부트스트랩 미적용).
 */
async function currentVersion(cfg, onDate) {
  try {
    const rows = await select(cfg, 'schema_version', 'select=version&order=version.desc&limit=1', { onDate })
    return Number(rows?.[0]?.version) || 0
  } catch (e) {
    if (e instanceof MirrorError && e.isMissingSchema) return null
    throw e
  }
}

/**
 * PostgREST 스키마 캐시가 새 객체(테이블·함수)를 볼 때까지의 재시도 정책.
 * `notify pgrst`가 비동기라 적용 직후의 첫 접근이 404로 튕긴다.
 *
 * **한 곳에서만 정한다** — `scripts/supabase-selftest.mjs`도 같은 목적으로 RPC를 기다리므로
 * 여기서 가져다 쓴다. 두 벌로 갈라지면 "왜 한쪽만 못 기다리나"가 재현 안 되는 버그가 된다.
 */
export const SCHEMA_CACHE_RETRY = { tries: 8, delayMs: 750 }

/**
 * 캐시가 새 테이블을 볼 때까지 짧게 기다린다.
 *
 * **못 기다려도 실패로 보지 않는다** — 다음 드레인 주기가 다시 시도한다.
 */
async function waitForSchemaCache(
  cfg,
  table,
  { tries = SCHEMA_CACHE_RETRY.tries, delayMs = SCHEMA_CACHE_RETRY.delayMs } = {},
) {
  for (let i = 0; i < tries; i++) {
    try {
      await select(cfg, table, 'select=1&limit=1')
      return true
    } catch (e) {
      if (!(e instanceof MirrorError && e.isMissingSchema)) return false
      await sleep(delayMs)
    }
  }
  return false
}

/**
 * 비-`MirrorError`(예: 200 본문 JSON 파싱 실패)는 일시로 본다 (후보 `CB` R1-3) — 틀리면 대가가
 * 60초당 GET 1건이고, 반대로 틀리면 그날 원격이 0이다.
 */
const transientOf = (e) => !(e instanceof MirrorError) || e.isTransient

/**
 * 스키마를 최신으로 만든다.
 *
 * @param {{ log?: (m: string) => void, onDate?: (ms: number) => void }} [opts]
 *        `onDate` 는 **버전 조회 select 하나에만** 넘긴다(후보 `CB` R1-5 · 응답의 서버 시각).
 * @returns {{ ok: boolean, version: number, applied: string[], reason?: string, hint?: string, transient?: boolean }}
 *          ok=false 면 `transient` 가 실린다 — true 면 호출부가 재시도하고(`CB`), false 면 이번
 *          세션 동안 미러를 끈다. **던지지 않는다** — 클라우드 문제로 데몬 기동이 막히면 안 된다(§3.1).
 *
 *          **부분 실패(version > 0)는 ok=true 다.** 부트스트랩된 스키마가 이미 있으면 미러는
 *          성립한다 — 포지션·하트비트·경보로그 push 가 원격 감시의 본체다. 나중 마이그레이션
 *          하나(예: Realtime publication)가 권한 문제로 실패했다고 본체를 끄면, 편의 기능이
 *          본체를 인질로 잡는다. 실패는 `reason` 으로 올려 보내 호출부가 알리게 한다.
 *          반대로 version 0 은 부트스트랩 자체가 안 된 상태라 미러가 성립하지 않는다 → ok=false.
 */
export async function ensureSchema(cfg, { log = () => {}, onDate } = {}) {
  let version
  try {
    version = await currentVersion(cfg, onDate)
  } catch (e) {
    return { ok: false, version: 0, applied: [], reason: `스키마 버전 조회 실패: ${e.message}`, transient: transientOf(e) }
  }
  if (version === null) {
    return { ok: false, version: 0, applied: [], reason: '부트스트랩 미적용', hint: BOOTSTRAP_HINT, transient: false }
  }

  // ★ **마이그레이션 디렉터리가 통째로 없으면 알린다** (단계 2.5 S4). `loadMigrations`는
  //   없는 디렉터리에 `[]`를 돌려주는데, DB가 이미 최신이면 그 상태가 **정상과 구분되지
  //   않는다** — 미러는 평소처럼 활성화되고 로그도 똑같다. 설치본에서 `extraResources`의
  //   `supabase/`를 빠뜨리면 바로 이 모습이 되고, 다음 스키마 변경 때까지 아무도 모른다
  //   (그때는 웹이 없는 컬럼을 읽는다). 적용할 것이 없다는 사실과 **적용할 목록을 못 찾았다는
  //   사실**은 다른 이야기다.
  const all = loadMigrations()
  if (all.length === 0) {
    log(`⚠️  마이그레이션 파일을 찾지 못했습니다 — 스키마 자동 적용이 꺼진 상태입니다: ${MIGRATIONS_DIR}`)
  }
  const pending = all.filter((m) => m.version > version)
  const applied = []
  let failure = null
  for (const m of pending) {
    try {
      // 마이그레이션 파일 자체가 schema_version insert 로 끝난다 — exec_sql 이 단일
      // 트랜잭션이므로 DDL 과 버전 기록이 함께 커밋되거나 함께 롤백된다.
      await rpc(cfg, 'exec_sql', { sql: m.sql })
      applied.push(m.name)
      version = m.version
      log(`미러 스키마 적용: ${m.name} → v${m.version}`)
    } catch (e) {
      failure =
        e instanceof MirrorError && e.isMissingSchema
          ? { reason: 'exec_sql 함수 없음 — 부트스트랩 미적용', hint: BOOTSTRAP_HINT, transient: false }
          : { reason: `마이그레이션 ${m.name} 실패: ${e.message}`, transient: transientOf(e) }
      // 밀린 마이그레이션은 순서가 의미를 가지므로 첫 실패에서 멈춘다.
      break
    }
  }

  if (applied.length > 0) await waitForSchemaCache(cfg, 'daemon_heartbeat')

  // ── FK NOT VALID → VALID 승격 시도 (§④ S2 FK 검증 마무리).
  //
  // v6 는 `positions_strategy_key_fk` 를 `NOT VALID` 로 부여했다. 이유는 0006 헤더 참조:
  // 미러 도입 이후 사람이 읽는 `strategyTag` 가 `strategy_key` 컬럼에 push 돼 있어
  // 즉시 검증하면 롤백된다. S2 에서 map.mjs 가 push 하는 값을 시딩 키로 정규화했으므로
  // **신규 push 는 안전**하고, 이제 기존 행까지 검증해 FK 를 완전 강제 상태로 승격한다.
  //
  // **실패는 경고만 남기고 계속** — 기존 무효 행이 있으면 사용자가 정리해야 하는 상황이라
  // 미러를 끄지 않는다(스펙 §④ S2 마지막 항목). 부팅 때마다 재시도해도 안전(멱등):
  // 이미 VALID 이면 no-op, 실패 후 재부팅이면 다시 시도.
  //
  // schema_version 을 건드리지 않는 이유: 승격은 마이그레이션이 아니라 데이터 정합 후처리라
  // 버전 번호로 관리하기 어렵다(같은 v6 상태에서 무효/유효가 갈린다). 부팅 시 시도가 자연스럽다.
  if (version >= 6) {
    try {
      await rpc(cfg, 'exec_sql', {
        sql: `alter table public.positions validate constraint positions_strategy_key_fk;`,
      })
      log('positions_strategy_key_fk validate 성공 — FK 가 기존 행까지 완전 강제 상태')
    } catch (e) {
      // 두 가지 경로: (1) 기존 무효 행이 남아 있음 (23503) — 사용자 정리 필요.
      // (2) 함수 없음/네트워크 오류 — 다음 부팅에서 재시도. 둘 다 미러 본체는 살린다.
      log(`⚠️ positions_strategy_key_fk validate 실패 (계속) — 무효 행이 남아 있거나 재시도 필요: ${e.message}`)
    }
  }

  // version 은 **마지막으로 성공한** 값이다(실패한 마이그레이션은 통째로 롤백된다).
  // `transient` 는 ok=false 에만 싣는다(`CB` R1-2) — 부분 실패(ok=true)는 재시도 대상이 아니다.
  if (failure) {
    const { transient, ...rest } = failure
    return version > 0 ? { ok: true, version, applied, ...rest } : { ok: false, version, applied, ...rest, transient }
  }
  return { ok: true, version, applied }
}
