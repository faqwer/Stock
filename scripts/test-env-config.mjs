/**
 * `.env` 편집 계층 테스트 (SystemDesign §7.1.1·§7.1.2·§7.1.3 — 단계 0.5).
 *
 * 대상은 `gui/main/envFile.ts`의 **컴파일 산출물**이다. TS라 소스를 직접 import할 수 없고,
 * `settings.ts`는 electron을 import해서 순수 node로 부를 수 없다 — 그래서 순수 계층만 본다.
 *
 * 실행:
 *   npm --prefix gui run build:main   # dist/는 커밋되지 않으므로 먼저 빌드한다
 *   node scripts/test-env-config.mjs
 *
 * **여기서 검증하는 것은 돈이 걸린 불변식이다:**
 *   - 부분 갱신이 주석·타 설정을 잃지 않는다(사용자의 `.env`를 망가뜨리지 않는다)
 *   - `TRADING_MODE`와 `KIS_BASE_URL`이 어긋난 상태를 잡아낸다 — 모의투자인 줄 알고 실전
 *     서버에 주문이 나가는 조합이 §7.1.3이 막으려는 사고다
 *   - 저장이 `live`를 자동으로 무장하지 않는다
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const modPath = resolve(repoRoot, 'gui', 'dist', 'main', 'envFile.js')

let e
try {
  e = await import(pathToFileURL(modPath).href)
} catch {
  console.error(
    `envFile 빌드 산출물이 없습니다: ${modPath}\n먼저 실행하세요: npm --prefix gui run build:main`,
  )
  process.exit(1)
}

let fail = 0
const ok = (cond, name, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : ` — ${extra}`}`)
  if (!cond) fail++
}
const tmpRoot = () => mkdtempSync(join(tmpdir(), 'env-config-test-'))

// ---------------------------------------------------------------------------
// 1. 부분 갱신 — 주석·타 설정 보존, 중복 제거, export 접두어 보존
// ---------------------------------------------------------------------------
const root = tmpRoot()
const envAt = (r) => join(r, '.env')
writeFileSync(
  envAt(root),
  [
    '# 주석 유지되어야 함',
    'KIS_APP_KEY=old-key-value',
    'export KIS_CANO=12345678',
    'KIS_APP_KEY=dup-second   # 중복 — 제거 대상',
    '',
    'TELEGRAM_CHAT_ID=987654321',
    '',
  ].join('\n'),
)
e.writeEnvKeys(root, { KIS_APP_KEY: 'new-key-1234', KIS_CANO: '87654321' })
const after = readFileSync(envAt(root), 'utf8')
ok(after.includes('# 주석 유지되어야 함'), '주석 보존')
ok(after.includes('KIS_APP_KEY=new-key-1234'), '값 교체')
ok(!after.includes('dup-second'), '중복 선언 제거')
ok(after.split('KIS_APP_KEY=').length === 2, '키가 정확히 1회', after)
ok(after.includes('export KIS_CANO=87654321'), 'export 접두어 보존')
ok(after.includes('TELEGRAM_CHAT_ID=987654321'), '타 설정 보존')

e.writeEnvKeys(root, { POLL_WATCH_SEC: '90', TELEGRAM_CHAT_ID: null })
const after2 = readFileSync(envAt(root), 'utf8')
ok(after2.includes('POLL_WATCH_SEC=90'), '신규 키 추가')
ok(!after2.includes('TELEGRAM_CHAT_ID'), 'null → 줄 삭제')
ok(!/\n\n+$/.test(after2), '파일 끝 빈 줄 누적 없음')

// 교체만 하는 저장을 반복해도 파일 끝 개행이 늘어나지 않아야 한다(join이 매번 하나를 더 붙인다).
const grow = tmpRoot()
e.writeEnvKeys(grow, { POLL_WATCH_SEC: '60' })
const len1 = readFileSync(envAt(grow), 'utf8').length
for (let i = 0; i < 5; i++) e.writeEnvKeys(grow, { POLL_WATCH_SEC: '60' })
ok(
  readFileSync(envAt(grow), 'utf8').length === len1,
  '반복 저장에도 파일 길이 불변 (끝 개행 단조 증가 없음)',
  `${len1} → ${readFileSync(envAt(grow), 'utf8').length}`,
)

// 표현할 수 없는 값은 파일에 손대기 전에 거부한다(부분 반영 금지).
const before = readFileSync(envAt(root), 'utf8')
let threw = false
try {
  e.writeEnvKeys(root, { KIS_CANO: '1234\n5678' })
} catch {
  threw = true
}
ok(threw, '줄바꿈 값 거부')
ok(readFileSync(envAt(root), 'utf8') === before, '거부 시 파일 무변경')

// ---------------------------------------------------------------------------
// 2. live 탐지 — fail-closed (§A-4 1층 방어)
// ---------------------------------------------------------------------------
const tricky = 'TRADING_MODE="live" # 실전\nKIS_BASE_URL=https://openapi.koreainvestment.com:9443\n'
ok(e.declaresLive(tricky) === true, '따옴표+줄끝주석 live 탐지')
ok(e.modeOf(tricky) === 'live', 'modeOf=live')
ok(e.declaresLive('TRADING_MODE=paper\nexport TRADING_MODE=live\n') === true, '중복 중 하나만 live여도 탐지')

const bomRoot = tmpRoot()
writeFileSync(envAt(bomRoot), '﻿TRADING_MODE=live\n', 'utf8')
ok(e.declaresLive(e.readEnvText(bomRoot)) === true, 'BOM이 붙은 첫 줄의 live 탐지')

// ---------------------------------------------------------------------------
// 3. 모드 ↔ 주소 정합 (§7.1.3) — 어긋나면 기동을 막는 근거
// ---------------------------------------------------------------------------
const paperOk = `TRADING_MODE=paper\nKIS_BASE_URL=${e.BASE_URL_BY_MODE.paper}\n`
ok(e.baseUrlMismatch(paperOk) === null, 'paper + 모의주소 = 정합')
ok(e.baseUrlMismatch(tricky) === null, 'live + 실전주소 = 정합')
ok(
  e.baseUrlMismatch(`TRADING_MODE=paper\nKIS_BASE_URL=${e.BASE_URL_BY_MODE.live}\n`) !== null,
  'paper인데 실전 주소 → 차단 (모의인 줄 알고 실주문 나가는 조합)',
)
ok(e.baseUrlMismatch('TRADING_MODE=paper\n') !== null, 'KIS_BASE_URL 없음 → 차단')
ok(
  e.baseUrlMismatch(`TRADING_MODE=paper\nKIS_BASE_URL=${e.BASE_URL_BY_MODE.paper}/\n`) === null,
  '끝 슬래시는 정합으로 본다 (engine/kis/auth.mjs와 같은 정규화)',
)
ok(
  e.baseUrlMismatch(
    `KIS_BASE_URL=${e.BASE_URL_BY_MODE.paper}\nKIS_BASE_URL=${e.BASE_URL_BY_MODE.live}\n`,
  ) !== null,
  '중복 선언 중 하나만 맞으면 정합이 아니다',
)

// ---------------------------------------------------------------------------
// 4. 필수 4종
// ---------------------------------------------------------------------------
ok(e.missingRequired('KIS_APP_KEY=abc\n').length === 3, '필수 3개 누락 보고')
ok(e.missingRequired('KIS_APP_KEY=\n').includes('KIS_APP_KEY'), '빈 값은 미설정으로 본다')
ok(e.missingRequired(`${paperOk}${['KIS_APP_KEY=a','KIS_APP_SECRET=b','KIS_CANO=1','KIS_ACNT_PRDT_CD=01'].join('\n')}\n`).length === 0, '4종 충족')

// ---------------------------------------------------------------------------
// 5. paper 정합 갱신분 — 신규 설치가 막다른 길이 되지 않아야 한다
// ---------------------------------------------------------------------------
const U = e.paperCoherenceUpdates
ok(U(null).TRADING_MODE === 'paper', '신규 .env → TRADING_MODE=paper 명시 (§7.1.2)')
ok(U(null).KIS_BASE_URL === e.BASE_URL_BY_MODE.paper, '신규 .env → 모의 주소 동봉')
ok(Object.keys(U('KIS_APP_KEY=abc\n')).length === 2, '모드·주소 없는 기존 파일도 채운다')
ok(Object.keys(U(paperOk)).length === 0, '이미 정합이면 건드리지 않는다')
ok(
  Object.keys(U(`TRADING_MODE=paper\nKIS_BASE_URL=${e.BASE_URL_BY_MODE.live}\n`)).length === 2,
  'paper + 실전주소 → 정리 대상',
)
ok(Object.keys(U(tricky)).length === 0, 'live 선언은 손대지 않는다 — 자동 무장 금지')
ok(
  Object.keys(U(`KIS_BASE_URL=${e.BASE_URL_BY_MODE.paper}\n`)).length === 2,
  'TRADING_MODE 누락은 주소가 맞아도 명시한다',
)

// ---------------------------------------------------------------------------
// 6. 온보딩 종단 시나리오 — 저장 직후 곧바로 기동 가능해야 한다
// ---------------------------------------------------------------------------
const onboard = tmpRoot()
e.writeEnvKeys(onboard, {
  KIS_APP_KEY: 'appkey-12345678',
  KIS_APP_SECRET: 'appsecret-12345678',
  KIS_CANO: '12345678',
  KIS_ACNT_PRDT_CD: '01',
  ...e.paperCoherenceUpdates(e.readEnvText(onboard)),
})
const fresh = e.readEnvText(onboard)
ok(e.missingRequired(fresh).length === 0, '온보딩 후 필수 충족')
ok(e.baseUrlMismatch(fresh) === null, '온보딩 후 모드/주소 정합 — 기동 차단 없음')
ok(e.modeOf(fresh) === 'paper', '온보딩 후 paper')

// ---------------------------------------------------------------------------
// 7. Supabase 키 역할 판별 (§11.1 · 단계 2)
//
// **anon 칸에 service_role 이 들어가면 저장이 거부돼야 한다** — 이 순수 판별기가
// settings.ts 의 validate 에서 재사용된다. 여기서 판별이 틀리면 브라우저
// localStorage 에 DB 전권 키가 박힐 수 있다.
// ---------------------------------------------------------------------------
const R = e.supabaseKeyRole

// 신형 접두어
ok(R('sb_secret_abcdef1234567890') === 'service_role', 'sb_secret_ 접두어 → service_role')
ok(R('sb_publishable_abcdef1234') === 'anon', 'sb_publishable_ 접두어 → anon')

// 구형 JWT — 서명은 검증하지 않는다(오설정 감지가 목적). base64url 로 payload 만 조립.
const jwt = (payload) => {
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
  return `${enc({ alg: 'HS256', typ: 'JWT' })}.${enc(payload)}.sig`
}
ok(R(jwt({ role: 'service_role' })) === 'service_role', 'JWT role=service_role')
ok(R(jwt({ role: 'anon' })) === 'anon', 'JWT role=anon')
ok(R(jwt({ role: 'authenticated' })) === null, 'JWT role=authenticated → null (판별 밖)')
ok(R(jwt({ iss: 'x' })) === null, 'role 없는 JWT → null')

// 형식 파괴
ok(R('not.a.jwt.at.all') === null, '.가 4개 이상이면 판별 실패')
ok(R('only-two.parts') === null, '.가 1개면 판별 실패')
ok(R('single') === null, '.가 없으면 판별 실패')
ok(R(`part1.${Buffer.from('not json').toString('base64url')}.sig`) === null, 'payload가 JSON이 아니면 판별 실패')

// **저장 거부**(validate)는 settings.ts 소관이라 electron 없이 부를 수 없다(파일 상단 주석).
// 그 아래의 경고 계층은 envFile 로 내려와 있어 여기서 직접 본다.

// ---------------------------------------------------------------------------
// 8. 경고 계층 — anon 칸은 fail-closed 여야 한다 (S1 리뷰 차단 3)
//
// validate 가 막는 것은 'service_role' 로 **확정된** 키뿐이다. 키 형식이 바뀌어 판별이
// null 로 떨어지면 미검출 service_role 키가 조용히 저장되고, QR 을 타고 휴대폰 브라우저의
// localStorage 로 나간다 — 회수 수단은 키 회전뿐이다. 경고가 없는 쪽이 대참사 방향이다.
// ---------------------------------------------------------------------------
const W = e.warningsFor

ok(W('SUPABASE_ANON_KEY', jwt({ role: 'anon' })).length === 0, 'anon 키는 조용히 통과')
ok(W('SUPABASE_ANON_KEY', 'sb_publishable_abcdef1234').length === 0, 'sb_publishable_ 도 통과')
ok(
  W('SUPABASE_ANON_KEY', jwt({ role: 'service_role' })).length > 0,
  '★ anon 칸의 service_role 키에 경고',
)
ok(
  W('SUPABASE_ANON_KEY', 'sb_secret_abcdef1234567890').length > 0,
  '★ anon 칸의 sb_secret_ 에 경고',
)
ok(
  W('SUPABASE_ANON_KEY', 'unrecognizable-key-format').length > 0,
  '★★ 판별 불가(null)도 경고 — fail-open 이면 미검출 service_role 키가 브라우저로 나간다',
)
ok(
  W('SUPABASE_ANON_KEY', jwt({ role: 'authenticated' })).length > 0,
  '★ anon 이 아닌 role 도 경고',
)

// 경고 문구가 키를 도로 뱉으면 로그·스크린샷으로 샌다.
const leakProbe = 'sb_secret_LEAKME0987654321'
ok(
  W('SUPABASE_ANON_KEY', leakProbe).every((m) => !m.includes(leakProbe)),
  '★★ 경고 문구에 키 값이 실리지 않는다',
)
ok(
  W('SUPABASE_SERVICE_ROLE_KEY', leakProbe).length === 0,
  'service_role 칸의 service_role 키는 경고 없음(정상 조합)',
)
ok(
  W('SUPABASE_SERVICE_ROLE_KEY', jwt({ role: 'anon' })).length > 0,
  '기존 경고 유지 — service_role 칸의 anon 키',
)
ok(
  W('SUPABASE_SERVICE_ROLE_KEY', 'unrecognizable').length > 0,
  '기존 경고 유지 — service_role 칸의 판별 불가 키',
)
ok(W('KIS_CANO', '1234567').length > 0 && W('KIS_CANO', '12345678').length === 0, '기존 경고 유지 — 계좌번호 자릿수')
ok(W('KIS_RATE_LIMIT_PER_SEC', '2').length > 0 && W('KIS_RATE_LIMIT_PER_SEC', '0.8').length === 0, '기존 경고 유지 — KIS 호출 한도')
ok(W('POLL_HOLDING_SEC', '90').length > 0 && W('POLL_HOLDING_SEC', '10').length === 0, '기존 경고 유지 — 보유 폴링 주기')
ok(W('KIS_ACNT_PRDT_CD', '1').length > 0 && W('KIS_ACNT_PRDT_CD', '01').length === 0, '기존 경고 유지 — 상품코드')

// ---------------------------------------------------------------------------
// 8. 모바일 QR payload (단계 2 S8 — §4.1)
// ---------------------------------------------------------------------------
// 대상은 `gui/main/qrOnboarding.ts`의 컴파일 산출물이다. electron을 import하지 않는 순수
// 모듈로 만든 이유가 이 테스트다 — QR은 anon 키를 화면 밖으로 내보내는 유일한 경로라
// 선행 조건·거부 규칙이 회귀 없이 유지돼야 한다.

const qrPath = resolve(repoRoot, 'gui', 'dist', 'main', 'qrOnboarding.js')
let q
try {
  q = await import(pathToFileURL(qrPath).href)
} catch {
  console.error(`qrOnboarding 빌드 산출물이 없습니다: ${qrPath}`)
  process.exit(1)
}

const ANON = jwt({ role: 'anon' })
const envWith = (over = {}) => {
  const base = {
    WEB_APP_URL: 'https://stock-example.vercel.app',
    SUPABASE_URL: 'https://abcdefgh.supabase.co',
    SUPABASE_ANON_KEY: ANON,
  }
  return Object.entries({ ...base, ...over })
    .filter(([, v]) => v !== null)
    .map(([k, v]) => `${k}=${v}`)
    .join('\n')
}

/**
 * ★ **웹의 디코더를 그대로 재현한다**(`frontend/src/lib/config.ts:decodeBase64Url`).
 * Node의 `Buffer.toString('base64url')`로 기대값을 만들면 구현과 같은 인코더라 키 이름·구분자만
 * 검증된다 — 브라우저의 `atob` 경로(패딩 보충)는 통과 여부를 알 수 없다. 왕복으로 고정한다.
 */
const webDecodeBase64Url = (v) => {
  const padded = v.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (v.length % 4)) % 4)
  return Buffer.from(padded, 'base64').toString('utf8')
}
const fragmentOf = (payload) => new URLSearchParams(payload.split('#')[1] ?? '')

const okCase = q.buildQrPayload(envWith())
ok(okCase.ok === true, '3건이 갖춰지면 payload 생성')

const frag = fragmentOf(okCase.payload)
ok(
  okCase.payload.startsWith('https://stock-example.vercel.app/#') &&
    frag.get('url') !== null &&
    frag.get('anon') !== null,
  '★ payload 형식이 웹의 fragment 파서와 일치 (#url=…&anon=…)',
  okCase.payload,
)
ok(
  webDecodeBase64Url(frag.get('url')) === 'https://abcdefgh.supabase.co' &&
    webDecodeBase64Url(frag.get('anon')) === ANON,
  '★★ 웹의 base64url 디코더로 원래 값이 그대로 복원된다 (왕복)',
)
ok(okCase.redirectUrl === 'https://stock-example.vercel.app/', '★ Redirect URL은 끝 슬래시 포함')

// 끝 슬래시가 있든 없든 같은 결과여야 한다 — Supabase의 매칭은 glob이라 여기서 갈리면
// 사용자가 등록한 값과 매직링크가 돌아오는 주소가 어긋난다.
ok(
  q.buildQrPayload(envWith({ WEB_APP_URL: 'https://stock-example.vercel.app/' })).payload === okCase.payload,
  '입력 URL의 끝 슬래시가 정규화된다',
)

for (const key of ['SUPABASE_URL', 'SUPABASE_ANON_KEY']) {
  const r = q.buildQrPayload(envWith({ [key]: null }))
  ok(r.ok === false && r.missing.includes(key), `${key}가 없으면 발급 거부 + 누락 항목 보고`)
}

// ★ WEB_APP_URL만 기본값이 있다(2026-08-13 사용자 결정 — 전원이 같은 배포를 쓴다).
//   비어 있다고 QR을 막으면 모두가 같은 값을 손으로 입력하게 되고, 오타의 증상은
//   "매직링크가 실패한다"로만 나타나 원인을 찾기 어렵다.
const dflt = q.buildQrPayload(envWith({ WEB_APP_URL: null }))
ok(dflt.ok === true, 'WEB_APP_URL이 없어도 기본 배포 주소로 발급된다')
ok(
  dflt.payload.startsWith(`${q.DEFAULT_WEB_APP_URL}/#`) &&
    dflt.redirectUrl === `${q.DEFAULT_WEB_APP_URL}/`,
  '기본값이 payload와 Redirect URL 양쪽에 같게 반영된다',
  dflt.redirectUrl,
)
ok(
  /^https:\/\//.test(q.DEFAULT_WEB_APP_URL) && !q.DEFAULT_WEB_APP_URL.endsWith('/'),
  '기본 주소 자체가 https이고 끝 슬래시가 없다(정규화 전제)',
)
ok(
  q.buildQrPayload(envWith()).payload !== dflt.payload,
  '.env의 WEB_APP_URL이 기본값을 이긴다',
)

// ★★ anon 칸의 service_role 키. 저장 시점(settings.ts)에도 막지만, 손으로 편집한 .env가
//    남아 있을 수 있다. QR로 나간 뒤에는 키 회전 말고 되돌릴 방법이 없다.
const svc = q.buildQrPayload(envWith({ SUPABASE_ANON_KEY: jwt({ role: 'service_role' }) }))
ok(svc.ok === false, '★★ anon 칸에 service_role 키가 있으면 QR을 만들지 않는다')
ok(
  svc.ok === false && !svc.reason.includes('eyJ'),
  '★★ 거부 사유에 키 값이 실리지 않는다',
)
ok(
  q.buildQrPayload(envWith({ SUPABASE_ANON_KEY: 'sb_secret_ABCDEFGH12345678' })).ok === false,
  '★★ 새 형식(sb_secret_) service_role 키도 거부',
)

ok(
  q.buildQrPayload(envWith({ WEB_APP_URL: 'http://stock-example.vercel.app' })).ok === false,
  'http 웹 앱 주소는 거부 (anon 키가 평문으로 흐른다)',
)

// ★ 주소에 쿼리·fragment가 붙어 있으면 payload가 `…/?a=1/#url=…`처럼 되고, 웹의
//   URLSearchParams가 첫 키를 엉뚱하게 읽어 QR이 조용히 죽는다("스캔해도 아무 일이 없다").
ok(
  q.buildQrPayload(envWith({ WEB_APP_URL: 'https://x.vercel.app/?a=1' })).ok === false,
  '쿼리(?)가 있는 주소는 거부',
)

// `#`는 여기까지 오지 않는다 — `.env` 파서가 그 뒤를 주석으로 잘라낸다. **잘린 결과가
// 정상 주소라는 것**이 실제 불변식이므로 그쪽을 고정한다(GUI 입력 경로는 settings.ts의
// validate가 따로 막지만, electron을 import해 여기서는 부를 수 없다).
ok(
  e.valueOf('WEB_APP_URL=https://x.vercel.app/#foo', 'WEB_APP_URL') === 'https://x.vercel.app/',
  '.env의 # 뒤는 주석으로 잘린다 — fragment가 payload에 섞이지 않는다',
)
ok(
  q.buildQrPayload('WEB_APP_URL=https://x.vercel.app/#foo\n' + envWith({ WEB_APP_URL: null })).ok === true,
  '주석이 잘린 뒤의 주소로는 정상 발급된다',
)

ok(q.buildQrPayload(null).ok === false, '.env가 없어도 예외 없이 거부로 답한다')

// ★★ 이 모듈이 순수 함수로 존재하는 이유. service_role 키가 `.env`에 있어도 payload에 닿지
//    않아야 한다 — 지금은 "그 키를 읽지조차 않는" 구현이지만, 미래의 편집이 이 성질을 깨도
//    회귀로 잡히지 않으면 브라우저에 DB 전권이 실린다.
const svcKey = jwt({ role: 'service_role' })
const withSvc = q.buildQrPayload(envWith({ SUPABASE_SERVICE_ROLE_KEY: svcKey }))
ok(
  withSvc.ok === true && withSvc.payload === okCase.payload && !withSvc.payload.includes(svcKey),
  '★★ .env의 service_role 키는 payload에 실리지 않는다',
)

// ---------------------------------------------------------------------------
// 후보 DL — 인증키 만료일 (G-DL1 · G-DL2 · G-DL4) — 표시·알림 전용
// ---------------------------------------------------------------------------
console.log('\n후보 DL — 인증키 만료일 판독·경계·저장 정리')

// G-DL1 — 엄격 형식 + 실재 날짜. 손상은 고치지 않고 INVALID 로 드러낸다(A3).
ok(e.parseExpiry('2027-11-02') === '2027-11-02', 'G-DL1 정상 날짜는 그대로')
ok(e.parseExpiry('') === null && e.parseExpiry(null) === null && e.parseExpiry(undefined) === null, 'G-DL1 빈 값·부재 → null(경고 없음)')
for (const bad of ['2027-02-30', '2027/11/02', ' 2027-11-02', '20271102', '2027-13-01', '2027-11-02 ', '2027-1-2']) {
  ok(e.parseExpiry(bad) === 'INVALID', `G-DL1 ${JSON.stringify(bad)} → INVALID`, String(e.parseExpiry(bad)))
}
ok(e.parseExpiry('2028-02-29') === '2028-02-29', 'G-DL1 윤일은 실재 날짜')

// G-DL2 — 문턱 경계(오늘 2026-11-03 기준 · 달력일 · 월 경계 포함).
const today = '2026-11-03'
const plus = (n) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
for (const [n, level] of [[31, 'none'], [30, 'soon'], [8, 'soon'], [7, 'urgent'], [1, 'urgent'], [0, 'expired'], [-5, 'expired']]) {
  const s = e.expiryStatus(plus(n), today)
  ok(s.level === level && s.daysLeft === n, `G-DL2 D${n >= 0 ? '-' : '+'}${Math.abs(n)} → ${level}`, JSON.stringify(s))
}
ok(e.expiryStatus('INVALID', today).level === 'invalid', 'G-DL2 INVALID → invalid')
ok(e.expiryStatus(null, today).level === 'none', 'G-DL2 null → none')
ok(e.EXPIRY_SOON_DAYS === 30 && e.EXPIRY_URGENT_DAYS === 7, 'G-DL2 문턱 상수 30·7(Q4)')

// G-DL4 — Q3: 키를 바꾼 저장에서 만료일을 같이 안 적으면 비운다 · 키 불변이면 그대로 · 형식 오류 거부.
const dlEnv = 'KIS_APP_KEY=OLDKEY_12345678\nKIS_APP_KEY_EXPIRES=2027-01-01\nKRX_API_KEY_EXPIRES=2027-11-02\n'
ok(
  JSON.stringify(e.expiryClearUpdates(dlEnv, { KIS_APP_KEY: 'NEWKEY_12345678' })) === JSON.stringify({ KIS_APP_KEY_EXPIRES: null }),
  'G-DL4 키 변경 + 만료일 미입력 → 그 만료일 비움(다른 키 만료일 무접촉)',
  JSON.stringify(e.expiryClearUpdates(dlEnv, { KIS_APP_KEY: 'NEWKEY_12345678' })),
)
ok(
  Object.keys(e.expiryClearUpdates(dlEnv, { KIS_APP_KEY: 'NEWKEY_12345678', KIS_APP_KEY_EXPIRES: '2027-12-31' })).length === 0,
  'G-DL4 키 변경 + 새 만료일 → 정리 0(그 값이 저장된다)',
)
ok(Object.keys(e.expiryClearUpdates(dlEnv, { KIS_APP_KEY: 'OLDKEY_12345678' })).length === 0, 'G-DL4 같은 키 재입력 → 만료일 불변')
ok(Object.keys(e.expiryClearUpdates(dlEnv, { KIS_CANO: '12345678' })).length === 0, 'G-DL4 키 무관 저장 → 만료일 불변')
ok(
  JSON.stringify(e.expiryClearUpdates(`${dlEnv}KRX_API_KEY=KRXKEY_12345678\n`, { KRX_API_KEY: null })) === JSON.stringify({ KRX_API_KEY_EXPIRES: null }),
  'G-DL4 키 삭제 → 그 만료일도 비움',
)
ok(Object.keys(e.expiryClearUpdates(dlEnv, { KRX_API_KEY: null })).length === 0, 'G-DL4 없는 키 삭제 → 바뀜 아님(만료일 불변)')
ok(Object.keys(e.expiryClearUpdates('KIS_APP_KEY=OLDKEY_12345678\n', { KIS_APP_KEY: 'NEWKEY_12345678' })).length === 0, 'G-DL4 만료일이 원래 없으면 정리 0')
ok(e.expiryReason('KIS 앱키', '2027-02-30') !== null && e.expiryReason('KIS 앱키', '2027-11-02') === null, 'G-DL4 형식 오류 → 저장 거부 사유 · 정상 → 통과')
ok(!String(e.expiryReason('KIS 앱키', 'SECRET_LIKE_VALUE')).includes('SECRET_LIKE_VALUE'), 'G-DL4 거부 사유에 값 0')
{
  // 실파일 왕복 — settings.saveEnv 와 같은 순서(정리분을 같은 쓰기에 얹는다)로 쓴 결과를 잰다.
  const root = tmpRoot()
  writeFileSync(join(root, '.env'), dlEnv)
  const before = e.readEnvText(root)
  const clean = { KIS_APP_KEY: 'NEWKEY_12345678' }
  e.writeEnvKeys(root, { ...clean, ...e.expiryClearUpdates(before, clean) })
  const after = e.readEnvText(root)
  ok(
    e.valueOf(after, 'KIS_APP_KEY_EXPIRES') === null && e.valueOf(after, 'KRX_API_KEY_EXPIRES') === '2027-11-02' && e.valueOf(after, 'KIS_APP_KEY') === 'NEWKEY_12345678',
    'G-DL4 저장 결과 — 바꾼 키의 만료일만 빈 값',
    after,
  )
}
{
  // 배선 — settings.ts 가 같은 쓰기에 정리분을 얹고 만료일 필드 검증기가 expiryReason 이다.
  const st = readFileSync(resolve(repoRoot, 'gui', 'main', 'settings.ts'), 'utf8')
  const save = st.slice(st.indexOf('function saveEnv('), st.indexOf('\n}\n', st.indexOf('function saveEnv(')))
  ok(save.length > 200 && /expiryClearUpdates\(before, clean\)/.test(save), 'G-DL4 saveEnv 가 expiryClearUpdates 를 부른다')
  ok(/writeEnvKeys\(roots\.data, \{\s*\.\.\.clean,\s*\.\.\.Object\.fromEntries\(expiryCleared/.test(save), 'G-DL4 정리분이 같은 writeEnvKeys 에 얹힌다')
  ok(/f\.expiresKey,\s*\{ secret: false, validate: \(v\) => expiryReason\(f\.label, v\) \}/.test(st), 'G-DL4 만료일 필드 = 비시크릿 + expiryReason 검증')
  ok(/KRX_API_KEY: \{ secret: true,/.test(st) && /DART_API_KEY: \{ secret: true,/.test(st), 'G-DL4(Q2) KRX·DART 키 칸 = 시크릿')
}

// ---------------------------------------------------------------------------
// G-LV2 — 모드 원천 1곳(L0 스펙 C3): strictModeOf · childTradingEnv 격자 · modeProblemOf
//   paper 쌍은 옛 GUI 리터럴(TRADING_MODE 'paper' + 모의 주소)과 **같은 값**이어야 한다(paper 출력 불변 · G5).
// ---------------------------------------------------------------------------
{
  const PAPER = 'https://openapivts.koreainvestment.com:29443' // 옛 spawn env 리터럴 그대로
  const LIVE = 'https://openapi.koreainvestment.com:9443'
  const NO_SHELL = {}
  const cte = (text, shell = NO_SHELL) => {
    const r = tmpRoot()
    if (text !== null) writeFileSync(envAt(r), text)
    return e.childTradingEnv(r, shell)
  }
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
  const okPair = (mode, url) => ({ ok: true, mode, env: { TRADING_MODE: mode, KIS_BASE_URL: url } })
  ok(same(e.strictModeOf('KIS_APP_KEY=x\n'), { ok: true, mode: 'paper' }), 'G-LV2 선언 부재 → paper')
  ok(same(e.strictModeOf('TRADING_MODE= Live \n'), { ok: true, mode: 'live' }), 'G-LV2 소문자·trim')
  for (const [t, why] of [
    ['TRADING_MODE=lvie\n', '오타'],
    ['TRADING_MODE=\n', '빈 값'],
    ['TRADING_MODE=paper\nTRADING_MODE=live\n', 'paper/live 혼재'],
  ]) ok(same(e.strictModeOf(t), { ok: false, reason: '거래 모드 판독 불가' }), `G-LV2 strictModeOf ${why} → 판독 불가`)
  ok(same(cte(`KIS_BASE_URL=${PAPER}\n`), okPair('paper', PAPER)), 'G-LV2 부재 → paper 쌍(현행 리터럴 값)')
  ok(same(cte(`TRADING_MODE=paper\nKIS_BASE_URL=${PAPER}\n`), okPair('paper', PAPER)), 'G-LV2 paper → 모의 쌍(현행 리터럴 값)')
  ok(same(cte(`TRADING_MODE=live\nKIS_BASE_URL=${LIVE}\n`), okPair('live', LIVE)), 'G-LV2 live+실전 주소 → live 쌍')
  ok(cte(`TRADING_MODE=live\nKIS_BASE_URL=${PAPER}\n`).reason === '모드·주소 불일치', 'G-LV2 live+모의 주소 거부')
  ok(cte(`TRADING_MODE=paper\nKIS_BASE_URL=${LIVE}\n`).reason === '모드·주소 불일치', 'G-LV2 paper+실전 주소 거부')
  ok(cte('TRADING_MODE=paper\n').reason === '모드·주소 불일치', 'G-LV2 주소 부재 거부')
  ok(cte(`TRADING_MODE=paper\nTRADING_MODE=live\nKIS_BASE_URL=${LIVE}\n`).reason === '거래 모드 판독 불가', 'G-LV2 혼재 거부')
  ok(cte(`TRADING_MODE=lvie\nKIS_BASE_URL=${LIVE}\n`).reason === '거래 모드 판독 불가', 'G-LV2 lvie 거부')
  ok(cte(null).reason === '.env 없음', 'G-LV2 .env 부재 거부')
  {
    const r = tmpRoot()
    mkdirSync(envAt(r))
    ok(e.childTradingEnv(r, NO_SHELL).reason === '.env 판독 실패', 'G-LV2 .env 판독 실패 거부(디렉터리)')
  }
  const pEnv = `TRADING_MODE=paper\nKIS_BASE_URL=${PAPER}\nKIS_APP_KEY=SECRETVALUE_1234567\n`
  const s1 = cte(pEnv, { TRADING_MODE: 'live' })
  ok(s1.reason === '셸 환경변수 모드 충돌', 'G-LV2 셸 TRADING_MODE=live + .env paper 거부')
  ok(cte(pEnv, { KIS_BASE_URL: LIVE }).reason === '셸 환경변수 모드 충돌', 'G-LV2 셸 KIS_BASE_URL 실전 + .env paper 거부')
  ok(same(cte(pEnv, { TRADING_MODE: 'paper', KIS_BASE_URL: `${PAPER}/` }), okPair('paper', PAPER)), 'G-LV2 셸 값이 .env 와 같으면 통과')
  ok(same(cte(pEnv, { TRADING_MODE: '  ', KIS_BASE_URL: '' }), okPair('paper', PAPER)), 'G-LV2 셸 빈 값 = 미설정')
  ok(!JSON.stringify(s1).includes('SECRETVALUE'), 'G-LV2 실패 사유·상세에 시크릿 값 0')
  // 계좌 축 — 셸 KIS_CANO·KIS_APP_KEY 가 .env 와 다르거나 .env 에 없으면 거부(같은 사유) · 같으면 통과 · 값 0
  const aEnv = `${pEnv}KIS_CANO=50001234\n`
  const s2 = cte(aEnv, { KIS_CANO: '77779999' })
  ok(s2.reason === '셸 환경변수 모드 충돌' && s2.detail.includes('KIS_CANO'), 'G-LV2 셸 KIS_CANO 다름 → 거부')
  ok(!JSON.stringify(s2).includes('77779999') && !JSON.stringify(s2).includes('50001234'), 'G-LV2 계좌 충돌 결과 문자열에 값 0')
  ok(same(cte(aEnv, { KIS_CANO: '50001234', KIS_APP_KEY: 'SECRETVALUE_1234567' }), okPair('paper', PAPER)), 'G-LV2 셸 KIS_CANO·KIS_APP_KEY 가 .env 와 같으면 통과')
  ok(cte(pEnv, { KIS_CANO: '77779999' }).reason === '셸 환경변수 모드 충돌', 'G-LV2 셸에만 KIS_CANO(.env 부재) → 거부')
  const s3 = cte(aEnv, { KIS_APP_SECRET: 'SHELLSECRET_999' })
  ok(s3.reason === '셸 환경변수 모드 충돌' && !JSON.stringify(s3).includes('SHELLSECRET'), 'G-LV2 셸 KIS_APP_SECRET 다름 → 거부 · 값 0')
  // modeProblemOf — 모드 판독 축만(판독 불가·셸 충돌) · 주소 불일치는 baseUrlMismatch 칸이 소유
  const mp = (text, shell = NO_SHELL) => {
    const r = tmpRoot()
    writeFileSync(envAt(r), text)
    return e.modeProblemOf(r, shell)
  }
  ok(mp(`TRADING_MODE=lvie\nKIS_BASE_URL=${PAPER}\n`) === '거래 모드 판독 불가', 'G-LV2 modeProblem — 판독 불가')
  ok(mp(pEnv, { TRADING_MODE: 'live' }) === '셸 환경변수 모드 충돌', 'G-LV2 modeProblem — 셸 충돌')
  ok(mp(pEnv, { KIS_CANO: '77779999' }) === '셸 환경변수 모드 충돌', 'G-LV2 modeProblem — 셸 계좌 충돌도 같은 판정')
  ok(mp(`TRADING_MODE=live\nKIS_BASE_URL=${LIVE}\n`) === null && mp(`TRADING_MODE=paper\nKIS_BASE_URL=${LIVE}\n`) === null, 'G-LV2 modeProblem — 정상·주소 불일치는 null')
  ok(same(e.paperModeUpdates(), { TRADING_MODE: 'paper', KIS_BASE_URL: PAPER }), 'G-LV2 되돌리기 갱신분 = 모의 쌍')
  // 배선 — settings env 상태가 modeProblemOf 1곳에서 온다 · setMode 의 live 거부(L0 C4-7)는 후보 GO-2 가 뒤집었다(2026-12-22 사용자 판정)
  //   — 다른 모드 요청은 전환(runModeSwitch · 전제 P1~P7 · G-GO7~9 가 잰다)으로 간다. 옛 거부 문구가 남으면 안 된다.
  const st = readFileSync(resolve(repoRoot, 'gui', 'main', 'settings.ts'), 'utf8')
  ok(/modeProblem: text === null \? null : modeProblemOf\(roots\.data\)/.test(st), 'G-LV2 settings env 상태 modeProblem = modeProblemOf')
  ok(/if \(strict\.ok && strict\.mode !== mode\) \{\s*const r = await runModeSwitch\(roots, mode\)/.test(st) && !/실전 전환은 \.env 를 직접 편집합니다/.test(st), 'G-LV2(GO-2) setMode 다른 모드 = 전환 경로 · 옛 live 거부 문구 0')
}

console.log(fail === 0 ? '\n전부 통과' : `\n${fail}건 실패`)
process.exit(fail === 0 ? 0 : 1)
