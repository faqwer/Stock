#!/usr/bin/env node
/**
 * 월간 보유(코어) 스냅샷 미소비 진단 — 읽기 전용 · KIS·네트워크 호출 0 · 파일 쓰기 0.
 *
 * "팩터 스냅샷이 아직 미소비인데 재시도 창을 넘겼다" 배너가 떴을 때, 그 달 1~N번째 거래일의
 * 계획·초안에 코어 후보가 왜 안 실렸는지(또는 실렸는데 거부됐는지)를 한 화면에 모은다.
 *
 * 사용: STOCK_ROOT=<GUI 데이터 루트> node scripts/analysis/core-consume-diag.mjs [YYYY-MM]
 *   (Windows PowerShell: $env:STOCK_ROOT='D:\...'; node scripts/analysis/core-consume-diag.mjs)
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { DATA_ROOT } from '../../engine/paths.mjs'
import { kstParts, isTradingDay } from '../../engine/calendar.mjs'

const month = process.argv[2] ?? kstParts(new Date()).isoDate.slice(0, 7)
const stateDir = join(DATA_ROOT, 'state')
const snapPath = join(DATA_ROOT, 'cache', 'factors', 'latest.json')

const read = (p) => {
  try {
    return JSON.parse(readFileSync(p, 'utf8'))
  } catch (e) {
    return { __err: e.code ?? e.name }
  }
}
const mtime = (p) => {
  try {
    return statSync(p).mtime.toISOString()
  } catch {
    return '-'
  }
}

console.log(`데이터 루트: ${DATA_ROOT}`)
console.log(`대상 달: ${month}\n`)

console.log('① 팩터 스냅샷 (cache/factors/latest.json)')
const snap = read(snapPath)
if (snap.__err) console.log(`   판독 실패: ${snap.__err}`)
else
  console.log(
    `   monthKey=${snap.monthKey} · consumedOnDate=${snap.consumedOnDate ?? 'null'} · forcedRebalance=${snap.forcedRebalance === true} · ` +
      `factorSetVersion=${snap.coreScoring?.factorSetVersion ?? '?'} · 종목 ${snap.scored?.length ?? 0} · 수정시각 ${mtime(snapPath)}`,
  )

console.log('\n② 그 달 거래일별 계획·초안')
const files = existsSync(stateDir) ? readdirSync(stateDir) : []
const [y, m] = month.split('-').map(Number)
let ordinal = 0
for (let d = 1; d <= 31; d++) {
  const date = new Date(Date.UTC(y, m - 1, d, 3)) // KST 정오
  if (date.getUTCMonth() !== m - 1) break
  if (!isTradingDay(date)) continue
  ordinal++
  const iso = `${month}-${String(d).padStart(2, '0')}`
  if (iso > kstParts(new Date()).isoDate) break
  const out = [`   [${ordinal}] ${iso}`]
  for (const kind of ['plan', 'plan-draft']) {
    const name = `${kind}-${iso}.json`
    if (!files.includes(name)) {
      out.push(`      ${kind}: 없음`)
      continue
    }
    const p = read(join(stateDir, name))
    if (p.__err) {
      out.push(`      ${kind}: 판독 실패 ${p.__err}`)
      continue
    }
    const cands = Array.isArray(p.candidates) ? p.candidates : []
    const core = cands.filter((c) => c.capitalBucket === 'core')
    out.push(
      `      ${kind}: 국면 ${p.regime ?? '?'} · 후보 ${cands.length}(코어 ${core.length}) · coreScoring ${p.coreScoring ? '있음' : '없음'} · ` +
        `생성 ${p.generatedAt ?? '?'} · 수정 ${mtime(join(stateDir, name))}`,
    )
    if (p.buildNote) out.push(`         buildNote: ${p.buildNote}`)
    for (const w of Array.isArray(p.warnings) ? p.warnings : []) {
      const code = w?.code ?? ''
      if (/CORE|CASH|BUDGET|SLOT|REGIME|STRATEG/i.test(code) || w?.severity === 'block')
        out.push(`         ⚠ ${code} [${w?.severity ?? '-'}] ${String(w?.message ?? '').slice(0, 220)}`)
    }
  }
  console.log(out.join('\n'))
}

console.log('\n③ 그 달 premarket 단계 기록 파일')
for (const f of files.filter((f) => f.includes(month) && /premarket|stage/.test(f)).sort()) console.log(`   ${f} (${mtime(join(stateDir, f))})`)
console.log('\n※ 진단용 · 투자 자문 아님')
