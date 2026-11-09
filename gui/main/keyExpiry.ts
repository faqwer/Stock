/**
 * 인증키 만료 임박·만료 경고 (후보 `DL` · 스펙 `docs/WORK-2026-11-03-dl-key-expiry-warning.md` §4 B4·C).
 *
 * **표시·알림 전용이다.** 만료 임박·만료는 START·장전 1·2단계·데몬 어떤 게이트도 막지 않는다
 * (`AJ`·`AK` 승계 — 알림 설정 하나가 그날 손절 감시를 0 으로 만드는 것이 더 나쁘다).
 * ⛔ 이 모듈의 결과를 기동·브리핑 판정에 넣지 마라(G-DL5).
 *
 * - 판독 IPC `key-expiry:read`(인자 0 · 읽기 전용) — 렌더러는 날짜 계산 0(오늘 날짜도 여기서 KST 로 준다 · B4).
 * - 텔레그램: GUI 기동 직후 1회 + 이후 1시간마다 평가 · 발송은 문턱당 1회(자체 타이머 · ⛔ `premarket.ts` 에 타이머를 더하지 마라 — `G-AH7`).
 *   키별로 **아직 보내지 않은 가장 높은 문턱**(D30 → D7 → D1 → D0) 1건만 보낸다 — 밀린 문턱을 몰아 보내지 않는다(Q5).
 * - ⛔ 키 값·키 일부·요청 URL 을 문구·로그에 싣지 마라 — 이름과 날짜뿐(B2 · §5-2).
 * - 외부 호출 +0(날짜 비교뿐 · 발송은 기존 `sendAutoStartNotification` 경로 재사용 — 토큰 갱신 경로 신설 금지 `AK`).
 */
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

import { ipcMain } from 'electron'

import type { Roots } from './config'
import { sendAutoStartNotification } from './daemonControl'
import {
  expiryStatus,
  isSet,
  KEY_EXPIRY_FIELDS,
  parseExpiry,
  readEnvText,
  valueOf,
  type ExpiryLevel,
  type KeyExpiryField,
} from './envFile'
import { kstDate } from './logSink'

/**
 * 재평가 주기 — **1시간**. C1 의 "하루 1회" 는 **발송** 횟수다(같은 날 같은 문턱은 래치가 막는다).
 * 24시간 주기는 기동 시각에 묶여 밀리거나 절전으로 멈추면 달력일 하나를 통째로 건너뛰고, 그날이 D0 이면
 * C5(만료 뒤 0건) 때문에 "만료됨" 알림이 영영 안 나간다. 날짜 비교뿐이라 외부 호출 +0.
 */
export const KEY_EXPIRY_CHECK_MS = 60 * 60_000

/** 래치 파일 리터럴의 유일한 소유자(C2). */
export function keyExpiryLatchPath(dataRoot: string): string {
  return resolve(dataRoot, 'state', 'key-expiry-alerts.json')
}

// ---------------------------------------------------------------------------
// 판독 (B4)
// ---------------------------------------------------------------------------

export interface KeyExpiryItem {
  key: KeyExpiryField['key']
  label: string
  expiry: string | null
  /** `missing` = 키 자체가 비었다(후보 DO · `warnIfMissing` 키만 · 텔레그램 0). */
  level: Exclude<ExpiryLevel, 'none'> | 'missing'
  daysLeft: number | null
  /** 배너 1줄(B1). 키 값 0. */
  message: string
}

export interface KeyExpiryState {
  /** KST 오늘(main 이 준다 — 렌더러 날짜 계산 0). */
  today: string
  /** `.env` 판독 실패 — 배너는 아무것도 띄우지 않는다(설정 화면이 이미 그 사유를 보여 준다). */
  readError: boolean
  /** `none` 은 빠진다 · 가장 심한 것부터(B1·B3). */
  items: KeyExpiryItem[]
}

const SEVERITY: Record<KeyExpiryItem['level'], number> = { expired: 0, missing: 1, invalid: 2, urgent: 3, soon: 4 }

/** B1 문구. 키 값·URL 0 — 이름과 날짜뿐(B2). */
export function expiryMessage(
  f: KeyExpiryField,
  level: Exclude<KeyExpiryItem['level'], 'missing'>,
  daysLeft: number | null,
  expiry: string | null,
): string {
  if (level === 'invalid') return `${f.label} 만료일 형식 오류 — 설정에서 YYYY-MM-DD 로 다시 적으세요`
  const renew = `${f.site}에서 갱신한 뒤 설정에서 새 만료일을 적으세요`
  if (level === 'expired') return `${f.label} 만료됨(${expiry}) — ${f.impact}. ${renew}`
  // KIS 는 대가가 가장 크다 — 만료 전 문구에도 멈추는 것을 함께 적는다(B1).
  const kis = f.key === 'KIS_APP_KEY' ? ` · 만료되면 ${f.impact}` : ''
  return `${f.label} 만료 ${daysLeft}일 전(${expiry}) — ${renew}${kis}`
}

/** 후보 DO 문구 — 키 값 0(이름뿐). */
export function missingMessage(f: KeyExpiryField): string {
  return `${f.label} 없음 — ${f.impact}. 설정에서 ${f.label}를 적으세요`
}

/** `.env` 원문(없으면 null)에서 상태를 만든다 — 순수 함수. */
export function keyExpiryStateFrom(text: string | null, todayIso: string): KeyExpiryState {
  const items: KeyExpiryItem[] = []
  for (const f of KEY_EXPIRY_FIELDS) {
    // 후보 DO — 키 자체가 없으면 그 키는 `missing` 1건뿐(없는 키의 만료일은 무의미 · 규칙 4).
    //   ⛔ 여기서 키 값을 읽지 마라 — `isSet` 은 불리언만 준다(G-DO1 ⓖ · G-DL5).
    if (f.warnIfMissing && (text === null || !isSet(text, f.key))) {
      items.push({ key: f.key, label: f.label, expiry: null, level: 'missing', daysLeft: null, message: missingMessage(f) })
      continue
    }
    const expiry = parseExpiry(text === null ? null : valueOf(text, f.expiresKey))
    const { level, daysLeft } = expiryStatus(expiry, todayIso)
    if (level === 'none') continue
    const shown = expiry === 'INVALID' ? null : expiry
    items.push({ key: f.key, label: f.label, expiry: shown, level, daysLeft, message: expiryMessage(f, level, daysLeft, shown) })
  }
  items.sort((a, b) => SEVERITY[a.level] - SEVERITY[b.level])
  return { today: todayIso, readError: false, items }
}

export function readKeyExpiry(roots: Roots, todayIso: string = kstDate()): KeyExpiryState {
  try {
    return keyExpiryStateFrom(readEnvText(roots.data), todayIso)
  } catch {
    return { today: todayIso, readError: true, items: [] }
  }
}

// ---------------------------------------------------------------------------
// 텔레그램 래치 (C1~C5)
// ---------------------------------------------------------------------------

export type ExpiryThreshold = 'D30' | 'D7' | 'D1' | 'D0'
const RANK: Record<ExpiryThreshold, number> = { D30: 1, D7: 2, D1: 3, D0: 4 }

/**
 * 오늘 넘어 있는 가장 높은 문턱. 만료 **뒤** 날(`daysLeft < 0`)·문턱 밖·미지는 null(C5 — 발송 0).
 * D0 은 만료일 **당일**뿐이다.
 */
export function thresholdFor(daysLeft: number | null): ExpiryThreshold | null {
  if (daysLeft === null || daysLeft < 0) return null
  if (daysLeft === 0) return 'D0'
  if (daysLeft === 1) return 'D1'
  if (daysLeft <= 7) return 'D7'
  if (daysLeft <= 30) return 'D30'
  return null
}

type Latch = Record<string, { expiry: string; sent: ExpiryThreshold }>

function isThreshold(v: unknown): v is ExpiryThreshold {
  return typeof v === 'string' && Object.hasOwn(RANK, v)
}

/** 판독 실패·손상은 빈 래치(= 다시 보낼 수 있음) — 조용한 누락보다 1건 중복이 낫다(C3 · `Y-5`). */
function readLatch(dataRoot: string): Latch {
  try {
    const j = JSON.parse(readFileSync(keyExpiryLatchPath(dataRoot), 'utf8')) as unknown
    if (!j || typeof j !== 'object' || Array.isArray(j)) return {}
    const out: Latch = {}
    for (const [k, v] of Object.entries(j as Record<string, unknown>)) {
      const r = v as { expiry?: unknown; sent?: unknown } | null
      if (r && typeof r.expiry === 'string' && isThreshold(r.sent)) out[k] = { expiry: r.expiry, sent: r.sent }
    }
    return out
  } catch {
    return {}
  }
}

/** 원자적 쓰기(tmp → rename). 실패는 던진다 — 호출부가 삼키고 발송은 그대로 한다(C3). */
function writeLatch(dataRoot: string, latch: Latch): void {
  const path = keyExpiryLatchPath(dataRoot)
  const tmp = `${path}.tmp`
  mkdirSync(dirname(path), { recursive: true })
  try {
    writeFileSync(tmp, `${JSON.stringify(latch, null, 2)}\n`, 'utf8')
    renameSync(tmp, path)
  } catch (e) {
    try {
      unlinkSync(tmp)
    } catch {
      /* 이미 없으면 그만 */
    }
    throw e
  }
}

/**
 * 같은 프로세스 안 중복을 막는 메모리 래치(C3) — 파일 쓰기가 실패해도 하루 1회 타이머가 같은 문턱을
 * 다시 보내지 않는다. 키 = `<dataRoot>\0<키>`.
 */
const memoryLatch = new Map<string, { expiry: string; sent: ExpiryThreshold }>()

/** 테스트 전용 — 프로덕션에서 부르지 마라(같은 프로세스 중복 방지가 깨진다). */
export function _resetKeyExpiryMemoryForTest(): void {
  memoryLatch.clear()
}

/** 래치 기준 이미 보낸 문턱 순위. 만료일이 바뀌었으면 무효(0 — 새 만료일로 다시 센다 · C2). */
function sentRank(r: { expiry: string; sent: ExpiryThreshold } | undefined, expiry: string): number {
  return r && r.expiry === expiry ? RANK[r.sent] : 0
}

/**
 * 한 회차 평가 + 발송. 보낸 본문 목록을 돌려준다(테스트·로그용).
 *
 * @param send 발송 함수 — 프로덕션은 `sendAutoStartNotification`(미설정·실패를 스스로 삼킨다).
 */
export async function evaluateKeyExpiryAlerts(
  roots: Roots,
  todayIso: string,
  send: (message: string) => Promise<void>,
): Promise<string[]> {
  const state = readKeyExpiry(roots, todayIso)
  if (state.readError) return []
  const latch = readLatch(roots.data)
  const due: { f: KeyExpiryField; item: KeyExpiryItem; th: ExpiryThreshold; expiry: string }[] = []
  for (const item of state.items) {
    // invalid·missing·만료 뒤는 여기서 빠진다(C5 · DO 규칙 5 — 키 없음은 장후 편성 실패 알림이 이미 있다).
    if (item.expiry === null || item.level === 'missing') continue
    const th = thresholdFor(item.daysLeft)
    if (th === null) continue
    const mem = memoryLatch.get(`${roots.data}\0${item.key}`)
    const done = Math.max(sentRank(latch[item.key], item.expiry), sentRank(mem, item.expiry))
    if (RANK[th] <= done) continue
    const f = KEY_EXPIRY_FIELDS.find((x) => x.key === item.key)
    if (f) due.push({ f, item, th, expiry: item.expiry })
  }
  if (due.length === 0) return []

  // 래치를 **먼저** 기록한다(메모리 → 파일). 파일 쓰기 실패해도 발송은 한다(C3).
  for (const d of due) {
    const rec = { expiry: d.expiry, sent: d.th }
    memoryLatch.set(`${roots.data}\0${d.f.key}`, rec)
    latch[d.f.key] = rec
  }
  try {
    writeLatch(roots.data, latch)
  } catch (e) {
    console.error('[gui] 인증키 만료 알림 래치 기록 실패(발송은 계속):', e instanceof Error ? e.message : e)
  }

  const sent: string[] = []
  for (const d of due) {
    // 첫 줄 = 등급 + 무엇(30자 이하 · `BK`) · 둘째 줄 = B1 문구.
    const grade = d.item.level === 'soon' ? '⚠️' : '🚨'
    const head = d.item.level === 'expired' ? `${grade} ${d.f.label} 만료됨` : `${grade} ${d.f.label} 만료 ${d.item.daysLeft}일 전`
    const body = `${head}\n${d.item.message}`
    sent.push(body)
    await send(body)
  }
  return sent
}

// ---------------------------------------------------------------------------
// 등록
// ---------------------------------------------------------------------------

/**
 * 지금 한 회차 평가한다(기동 직후 · 1시간 주기 · **설정 저장 직후**). 실패는 삼킨다 — 표시 전용이다.
 * 저장 직후 부르는 이유: 사용자는 만료일을 적은 그 자리에서 알림을 기대한다 — 주기만 있으면 최대 1시간 침묵이다
 * (2026-11-03 실물 확인에서 "텔레그램이 안 왔다" 로 드러났다). 중복은 래치가 막는다.
 */
export function checkKeyExpiryNow(roots: Roots): void {
  void evaluateKeyExpiryAlerts(roots, kstDate(), (m) => sendAutoStartNotification(roots, m)).catch((e) =>
    console.error('[gui] 인증키 만료 알림 평가 실패(표시 전용 · 매매 무관):', e instanceof Error ? e.message : e),
  )
}

export function registerKeyExpiry(roots: Roots): void {
  ipcMain.handle('key-expiry:read', (): KeyExpiryState => readKeyExpiry(roots))
  checkKeyExpiryNow(roots)
  setInterval(() => checkKeyExpiryNow(roots), KEY_EXPIRY_CHECK_MS).unref()
}
