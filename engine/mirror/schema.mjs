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
async function currentVersion(cfg) {
  try {
    const rows = await select(cfg, 'schema_version', 'select=version&order=version.desc&limit=1')
    return Number(rows?.[0]?.version) || 0
  } catch (e) {
    if (e instanceof MirrorError && e.isMissingSchema) return null
    throw e
  }
}

/**
 * PostgREST는 스키마를 캐시한다. 마이그레이션 끝의 `notify pgrst`가 비동기라, 적용 직후의
 * 첫 쓰기가 404로 튕길 수 있다. 캐시가 새 테이블을 볼 때까지 짧게 기다린다.
 *
 * **못 기다려도 실패로 보지 않는다** — 다음 드레인 주기가 다시 시도한다.
 */
async function waitForSchemaCache(cfg, table, { tries = 8, delayMs = 750 } = {}) {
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
 * 스키마를 최신으로 만든다.
 *
 * @returns {{ ok: boolean, version: number, applied: string[], reason?: string, hint?: string }}
 *          ok=false 면 미러를 이번 세션 동안 끈다. **던지지 않는다** — 클라우드 문제로
 *          데몬 기동이 막히면 안 된다(§3.1).
 */
export async function ensureSchema(cfg, { log = () => {} } = {}) {
  let version
  try {
    version = await currentVersion(cfg)
  } catch (e) {
    return { ok: false, version: 0, applied: [], reason: `스키마 버전 조회 실패: ${e.message}` }
  }
  if (version === null) {
    return { ok: false, version: 0, applied: [], reason: '부트스트랩 미적용', hint: BOOTSTRAP_HINT }
  }

  const pending = loadMigrations().filter((m) => m.version > version)
  const applied = []
  for (const m of pending) {
    try {
      // 마이그레이션 파일 자체가 schema_version insert 로 끝난다 — exec_sql 이 단일
      // 트랜잭션이므로 DDL 과 버전 기록이 함께 커밋되거나 함께 롤백된다.
      await rpc(cfg, 'exec_sql', { sql: m.sql })
      applied.push(m.name)
      version = m.version
      log(`미러 스키마 적용: ${m.name} → v${m.version}`)
    } catch (e) {
      if (e instanceof MirrorError && e.isMissingSchema) {
        return {
          ok: false,
          version,
          applied,
          reason: 'exec_sql 함수 없음 — 부트스트랩 미적용',
          hint: BOOTSTRAP_HINT,
        }
      }
      // 밀린 마이그레이션은 순서가 의미를 가지므로 첫 실패에서 멈춘다.
      return { ok: false, version, applied, reason: `마이그레이션 ${m.name} 실패: ${e.message}` }
    }
  }

  if (applied.length > 0) await waitForSchemaCache(cfg, 'daemon_heartbeat')
  return { ok: true, version, applied }
}
