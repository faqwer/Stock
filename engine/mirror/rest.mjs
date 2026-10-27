/**
 * Supabase PostgREST HTTP 계층 (docs/WORK-2026-08-10-supabase-mirror.md §1.1)
 *
 * `@supabase/supabase-js`를 쓰지 않는다. 필요한 것은 select·upsert·insert·delete·rpc
 * 다섯 가지 HTTP 요청뿐이고, 리포 루트에는 package.json이 없다(엔진은 의존성 0).
 * SDK를 넣으면 Electron 패키징에 node_modules 트리가 딸려 온다.
 *
 * **이 모듈의 함수는 실패하면 던진다.** 삼키는 책임은 호출부(index.mjs 드레인 루프)에 있다
 * — 여기서 조용히 성공을 반환하면 커서가 전진해 데이터가 영구히 유실된다.
 */

const DEFAULT_TIMEOUT_MS = 8000

/** `http://127.0.0.1:54321` 같은 로컬 인스턴스인가. 다른 어떤 호스트도 http를 못 쓴다. */
function isLoopbackHttp(url) {
  try {
    const u = new URL(url)
    return u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]', '::1'].includes(u.hostname)
  } catch {
    return false
  }
}

/**
 * `.env`에서 설정을 읽는다. **매번 다시 읽지 않는다** — 프로세스 수명 동안 고정이다.
 * 둘 중 하나라도 비면 미러 전체가 꺼진다(그게 기본 상태다).
 */
export function readConfig(env = process.env) {
  const url = (env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '')
  const key = (env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim()
  if (!url || !key) return null

  // http는 service_role 키를 평문으로 흘린다. 호스티드 Supabase는 항상 https다 — 오타를 막는다.
  // **루프백만 예외다**: Supabase CLI 로컬 인스턴스가 http://127.0.0.1:54321 로 뜨고,
  // 그 트래픽은 네트워크로 나가지 않으므로 키가 노출될 곳이 없다.
  if (!/^https:\/\//i.test(url) && !isLoopbackHttp(url)) {
    throw new Error(`SUPABASE_URL은 https여야 한다 (받은 값: ${url.slice(0, 40)})`)
  }
  const timeoutMs = Number(env.MIRROR_TIMEOUT_MS ?? DEFAULT_TIMEOUT_MS)
  return {
    url,
    key,
    timeoutMs: Number.isFinite(timeoutMs) && timeoutMs >= 1000 ? timeoutMs : DEFAULT_TIMEOUT_MS,
  }
}

/** 로그·에러 메시지에 service_role 키가 새지 않게 한다. */
export function scrubKey(text, key) {
  if (!key || key.length < 8 || typeof text !== 'string') return text
  return text.split(key).join('***')
}

function headers(cfg, extra) {
  return {
    apikey: cfg.key,
    authorization: `Bearer ${cfg.key}`,
    'content-type': 'application/json',
    ...extra,
  }
}

/**
 * 요청 1건. 실패는 던진다.
 *
 * `AbortSignal.timeout`이 핵심이다 — 응답하지 않는 서버가 드레인 루프를 영구 점유하면
 * 미러가 밀리는 데서 끝나지 않고, 이후 모든 push가 줄줄이 막힌다.
 */
async function request(cfg, path, { method = 'GET', body, prefer, accept, onDate } = {}) {
  const extra = {}
  if (prefer) extra.prefer = prefer
  if (accept) extra.accept = accept

  let res
  try {
    res = await fetch(`${cfg.url}${path}`, {
      method,
      headers: headers(cfg, extra),
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(cfg.timeoutMs),
    })
  } catch (e) {
    // TimeoutError/AbortError/네트워크 오류를 같은 모양으로 정규화한다.
    const msg = e?.name === 'TimeoutError' ? `타임아웃 ${cfg.timeoutMs}ms` : (e?.message ?? String(e))
    throw new MirrorError(`요청 실패 (${method} ${path}): ${scrubKey(msg, cfg.key)}`, { cause: e })
  }

  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new MirrorError(
      `HTTP ${res.status} (${method} ${path}): ${scrubKey(text.slice(0, 400), cfg.key)}`,
      { status: res.status, body: text },
    )
  }
  // 서버 시각(HTTP `Date`) 통지 (후보 AZ). 데몬 기동 기준 시각의 원천이다 — `requested_at` 이
  // DB now() 라 서버 시계끼리 비교해야 로컬 시계 차이에 무관하다. 성공 응답에서만 부른다.
  // ⛔ try 를 빼지 마라: 콜백의 어떤 예외도 요청 결과(반환·던짐)를 바꾸면 안 된다.
  if (typeof onDate === 'function') {
    try {
      const ms = Date.parse(res.headers.get('date') ?? '')
      if (Number.isFinite(ms)) onDate(ms)
    } catch {}
  }
  if (res.status === 204) return null
  const text = await res.text()
  return text ? JSON.parse(text) : null
}

export class MirrorError extends Error {
  constructor(message, { status = null, body = '', cause } = {}) {
    super(message, cause ? { cause } : undefined)
    this.name = 'MirrorError'
    this.status = status
    this.body = body
  }

  /**
   * "테이블·함수가 아직 없다" — 부트스트랩·마이그레이션 미적용 신호.
   * PostgREST는 미지의 relation에 404 + PGRST205(함수는 PGRST202)를 준다.
   */
  get isMissingSchema() {
    return this.status === 404 && /PGRST(205|202)|does not exist|Could not find/i.test(this.body)
  }

  /**
   * "컬럼이 아직 스키마 캐시에 없다" (후보 `CO` R1) — 400 + PGRST204. 새 컬럼 마이그레이션 직후
   * `notify pgrst` 가 비동기라 잠깐 이 응답이 난다. ⛔ `isTransient` 에 합치지 마라 — 컬럼이 진짜 없으면
   * 무한 재시도가 된다. 소비자는 상한 있는 재시도(`SCHEMA_CACHE_RETRY`)로만 쓴다.
   */
  get isColumnCacheMiss() {
    return this.status === 400 && /PGRST204/.test(this.body)
  }

  /**
   * 기다리면 나아질 수 있는 실패인가 (후보 `CB` R1 — 분류의 소유자는 이 getter 하나).
   * `status null` = 타임아웃·연결 실패(`request()` 가 그렇게 정규화한다). 4xx(408·429 제외)는
   * 인증·설정·스키마 문제라 재시도해도 같다.
   */
  get isTransient() {
    const s = this.status
    return s === null || s >= 500 || s === 408 || s === 429
  }
}

/** `GET /rest/v1/<table>?<query>` — `opts.onDate` 는 응답의 서버 시각(ms)을 받는다(후보 AZ). */
export function select(cfg, table, query = '', opts = {}) {
  return request(cfg, `/rest/v1/${table}${query ? `?${query}` : ''}`, { onDate: opts?.onDate })
}

/**
 * upsert. `onConflict`에 충돌 키(PK 컬럼들)를 준다.
 * `return=minimal`로 응답 본문을 받지 않는다 — 미러는 쓰기만 한다.
 */
export function upsert(cfg, table, rows, onConflict) {
  if (!rows?.length) return Promise.resolve(null)
  const q = onConflict ? `?on_conflict=${encodeURIComponent(onConflict)}` : ''
  return request(cfg, `/rest/v1/${table}${q}`, {
    method: 'POST',
    body: rows,
    prefer: 'resolution=merge-duplicates,return=minimal',
  })
}

/**
 * append 전용 insert. **중복은 조용히 버린다** — 재전송·재기동에도 이력이 불어나지 않게
 * 하는 멱등성 장치이며, UNIQUE(client_key)와 짝을 이룬다.
 *
 * ⛔ **`orders`·`fills` 는 `onConflict='client_key'` 를 반드시 넘긴다 (`CE`).** 생략하면 PostgREST 의
 *   충돌 대상은 PK(`id bigserial`)라 `client_key` 중복이 흡수되지 않고 409 로 **배치 전체**가 실패한다
 *   → 재전송 경로에서 `pushTrades` 가 영구히 던지고 같은 드레인의 로그·관심가도 멈춘다.
 *   `signals` 는 PK 가 자연키라 생략이 맞고, `daemon_logs` 는 UNIQUE 가 없다.
 */
export function insertIgnoreDuplicates(cfg, table, rows, onConflict) {
  if (!rows?.length) return Promise.resolve(null)
  const q = onConflict ? `?on_conflict=${encodeURIComponent(onConflict)}` : ''
  return request(cfg, `/rest/v1/${table}${q}`, {
    method: 'POST',
    body: rows,
    prefer: 'resolution=ignore-duplicates,return=minimal',
  })
}

/** `DELETE /rest/v1/<table>?<filter>`. **filter 없는 호출은 막는다**(전체 삭제 사고 방지). */
export function remove(cfg, table, filter) {
  if (!filter) throw new Error(`remove(${table}): 필터 없는 삭제는 허용하지 않는다`)
  return request(cfg, `/rest/v1/${table}?${filter}`, { method: 'DELETE', prefer: 'return=minimal' })
}

/** `POST /rest/v1/rpc/<fn>` */
export function rpc(cfg, fn, args) {
  return request(cfg, `/rest/v1/rpc/${fn}`, { method: 'POST', body: args })
}

/**
 * `PATCH /rest/v1/<table>?<filter>`. filter는 여러 조건을 `&`로 이은 PostgREST 쿼리(예:
 * `id=eq.123&claimed_at=is.null`)다. **filter 없는 호출은 막는다**(remove와 같은 이유 —
 * 전체 UPDATE 사고 방지).
 *
 * `prefer=return=representation`을 기본으로 준다 — 명령 큐의 claim UPDATE가
 * "필터 실패 시 0행 반환"을 원자성 판단에 쓴다. 응답 본문이 필요 없으면 호출부가 override.
 */
export function patch(cfg, table, filter, body, prefer = 'return=representation') {
  if (!filter) throw new Error(`patch(${table}): 필터 없는 UPDATE는 허용하지 않는다`)
  return request(cfg, `/rest/v1/${table}?${filter}`, { method: 'PATCH', body, prefer })
}
