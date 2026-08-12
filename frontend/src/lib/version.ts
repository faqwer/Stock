import { MIN_DAEMON_VERSION, MIN_SCHEMA_VERSION } from './constants'
import type { DaemonHeartbeat } from './types'

/**
 * 버전 스큐 판정(§7·§8.2).
 *
 * 웹이 먼저 배포되고 데몬이 낡은 채로 남는 조합이 실제로 생긴다 — Vercel은 push마다 갱신되지만
 * 데몬은 사용자가 직접 올려야 한다. 그때 화면이 조용히 빈 값을 보여주는 대신 이유를 말해야 한다.
 */

/**
 * semver 느슨한 비교. `1.0.0` 대 `1.2` 같은 자리수 차이를 허용한다.
 * 숫자가 아닌 파트(`-beta` 등)는 0으로 접는다 — 정밀한 semver 우선순위가 필요한 판정이 아니다.
 */
function compareVersions(a: string, b: string): number {
  const pa = a.split('.')
  const pb = b.split('.')
  const len = Math.max(pa.length, pb.length)
  for (let i = 0; i < len; i++) {
    const na = parseInt(pa[i] ?? '0', 10) || 0
    const nb = parseInt(pb[i] ?? '0', 10) || 0
    if (na !== nb) return na < nb ? -1 : 1
  }
  return 0
}

export interface VersionSkew {
  daemon: boolean
  schema: boolean
  any: boolean
}

/** 하트비트 행이 없으면 판정하지 않는다 — "데몬 응답 없음"(§9)이 먼저 말할 상황이다. */
export function versionSkewOf(hb: DaemonHeartbeat | null): VersionSkew {
  if (!hb) return { daemon: false, schema: false, any: false }
  const daemon = compareVersions(hb.daemon_version ?? '0', MIN_DAEMON_VERSION) < 0
  const schema = (hb.schema_version ?? 0) < MIN_SCHEMA_VERSION
  return { daemon, schema, any: daemon || schema }
}
