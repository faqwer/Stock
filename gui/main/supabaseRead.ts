/**
 * GUI 의 Supabase 읽기 경로 (WORK-2026-08-25-gui-web-parity §4)
 *
 * **GUI 는 웹 화면의 상위집합이어야 한다**(2026-08-25 사용자 결정). 웹 카드들이 보는 값은
 * Supabase 에 있는 것이고, 같은 화면을 GUI 에 두려면 같은 원천을 읽어야 한다 — 로컬 파일로
 * 대신하면 **의미가 다른 값**이 뜬다(로컬 `strategies.json` 은 "다음 기동부터 적용될 값",
 * Supabase 는 "지금 매매에 쓰이는 값"이다).
 *
 * ## 규약
 *
 * - **`@supabase/supabase-js` 를 넣지 않는다.** GUI 런타임 의존성은 0이고(STATUS 트리별 역할)
 *   필요한 건 GET 몇 개뿐이라 `fetch` 로 끝난다.
 * - **`engine/mirror/rest.mjs` 를 import 하지 않는다.** GUI main 은 CJS emit(`module: Node16`),
 *   engine 은 ESM 이라 dynamic import 가 필요한데 얻는 것이 이 파일 하나 분량이다.
 * - **main 프로세스 전용.** 서비스 롤 키는 여기를 벗어나지 않고, 렌더러에는 조회 **결과**만
 *   간다. 에러 메시지도 `scrubKey` 로 씻어 내보낸다 — PostgREST 는 실패 본문에 요청을 되비추는
 *   경우가 있다.
 * - **읽기 전용.** GET 만 한다. 쓰기는 데몬의 미러(`engine/mirror/`)가 소유한다 — 두 프로세스가
 *   같은 테이블에 쓰면 어느 쪽이 최신인지 알 수 없게 된다.
 *   예외 1개: `backtest_runs` 는 GUI 단독 소유 — 미러 쓰기 0(후보 DU · 작성자는 `backtestStore.ts` 하나라 원칙과 맞다).
 * - **던지지 않는다.** 표시용 화면이라 실패해도 GUI 본체(데몬 제어)는 살아 있어야 한다.
 *   `{ error }` 를 돌려주고 카드가 그 문구를 보인다 — **조용히 빈 화면이 되지 않는다.**
 */

import { readEnvText, valueOf } from './envFile'

const DEFAULT_TIMEOUT_MS = 10_000

export interface SupabaseReadResult<T> {
  rows: T[] | null
  /** 사람이 읽는 실패 사유. `rows` 가 null 일 때만 값이 있다. */
  error: string | null
}

export interface Config {
  url: string
  key: string
}

/** 로그·에러 메시지에 service_role 키가 새지 않게 한다(rest.mjs 와 같은 규약). */
export function scrubKey(text: string, key: string): string {
  if (!key || key.length < 8) return text
  return text.split(key).join('***')
}

/**
 * `.env` 에서 접속 정보를 읽는다. 데몬과 **같은 파일**이라 설정이 두 벌로 갈라지지 않는다.
 *
 * 미설정이면 null — 호출부가 "미설정" 을 화면에 쓴다. 빈 배열로 접으면 "데이터가 없다" 와
 * "읽을 수 없다" 가 화면에서 같아 보인다.
 */
export function readConfig(dataRoot: string): Config | null {
  const text = readEnvText(dataRoot)
  if (!text) return null
  const url = (valueOf(text, 'SUPABASE_URL') ?? '').trim().replace(/\/+$/, '')
  const key = (valueOf(text, 'SUPABASE_SERVICE_ROLE_KEY') ?? '').trim()
  if (!url || !key) return null
  return { url, key }
}

/**
 * PostgREST GET 한 번.
 *
 * @param query `?` 뒤에 올 쿼리스트링 (예: `select=*&order=trade_date.desc&limit=1`)
 */
export async function selectRows<T>(
  dataRoot: string,
  table: string,
  query: string,
): Promise<SupabaseReadResult<T>> {
  const cfg = readConfig(dataRoot)
  if (!cfg) {
    return {
      rows: null,
      error: 'Supabase 미설정 — .env 의 SUPABASE_URL·SUPABASE_SERVICE_ROLE_KEY 를 확인하세요.',
    }
  }

  let res: Response
  try {
    res = await fetch(`${cfg.url}/rest/v1/${table}?${query}`, {
      headers: {
        apikey: cfg.key,
        authorization: `Bearer ${cfg.key}`,
        accept: 'application/json',
      },
      // 응답하지 않는 서버가 IPC 를 영구 점유하면 카드가 "불러오는 중" 에서 멈춘다.
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
    })
  } catch (e) {
    const err = e as { name?: string; message?: string }
    const msg = err?.name === 'TimeoutError' ? `타임아웃 ${DEFAULT_TIMEOUT_MS}ms` : (err?.message ?? String(e))
    return { rows: null, error: scrubKey(msg, cfg.key) }
  }

  if (!res.ok) {
    const body = await res.text().catch(() => '')
    return { rows: null, error: scrubKey(`HTTP ${res.status} ${body.slice(0, 200)}`, cfg.key) }
  }

  try {
    const json = (await res.json()) as unknown
    // 배열이 아닌 200(프록시·잘못된 주소)을 "0행" 으로 접지 않는다 — 모드 전환 P6 이 원격 보유 0 으로 읽는다.
    return Array.isArray(json) ? { rows: json as T[], error: null } : { rows: null, error: '응답이 행 목록이 아닙니다.' }
  } catch (e) {
    return { rows: null, error: scrubKey((e as Error).message, cfg.key) }
  }
}
