#!/usr/bin/env node
/**
 * 업종 분류 실측 — KIS 공개 마스터 파일 4종의 업종·테마 칸 판독
 * (2026-10-30 사용자 요청 · 섹터 탭(히트맵) 착수 전 분류 원천 확정)
 *
 *     node scripts/analysis/sector-master-probe.mjs            # 다운로드 4건(KIS API 아님 · 앱키 불요)
 *     node scripts/analysis/sector-master-probe.mjs --offline  # 다운로드 0건 · 마지막 받은 zip 재판독
 *
 * 묻는 것:
 *  ① 종목 마스터의 지수업종 대·중·소분류 중 **어느 칸이 KIS 업종 지수 코드(0005~0030 · DG 실측)**와 같은 체계인가
 *  ② `idxcode.mst` 가 KOSDAQ 업종 목록을 주는가(업종별 시세 API 는 못 줬다 — 백로그 DG)
 *  ③ 테마 파일의 규모(테마 수 · 종목당 테마 수)
 *
 * ── 이 파일의 계약 (sector-flow-probe.mjs 와 같다) ─────────────────────────
 *  1. **매매 경로가 아니다.** engine/·build-plan·daemon 어디서도 import 되지 않는다.
 *  2. **`test-gate` 에 등록하지 않는다.**
 *  3. **`state/` 를 건드리지 않는다.** 산출물은 `cache/sector-master/` 뿐이다.
 *     ⛔ `cache/master/`(core-monthly 소유)에 쓰지 않는다.
 *  4. **KIS API 를 부르지 않는다** — 별 도메인 공개 다운로드라 limiter·데몬과 무관하다.
 *  5. 유지보수 의무 없음.
 * ──────────────────────────────────────────────────────────────────────────
 *
 * 오프셋 원천: KIS 공식 `stocks_info/kis_kospi_code_mst.py`(part2 228 · 줄바꿈 포함 → 실데이터 227 ·
 * `core-monthly.mjs::parseMasterFile` 실측) · `kis_kosdaq_code_mst.py`(222 → 221 로 **추정** — 확인 대상).
 * part2 앞 칸 폭 [그룹 2 · 규모 1 · 대 4 · 중 4 · 소 4]. ⛔ 관측 전에는 이 판정을 코드에 쓰지 마라.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { httpTimeoutMs, timeoutMessage } from '../../engine/httpTimeout.mjs'
import { cachePath } from '../../engine/paths.mjs'
import { unzipFirstEntry } from '../core-monthly.mjs'

const BASE = 'https://new.real.download.dws.co.kr/common/master'
const FILES = ['kospi_code', 'kosdaq_code', 'idxcode', 'theme_code']
const OUT_DIR = cachePath('sector-master')
const TIMEOUT_MS = httpTimeoutMs('MASTER_DOWNLOAD_TIMEOUT_MS', 30_000)
const SAMPLES = ['005930', '000660', '005380', '051910', '035420', '105560', '035720', '247540', '196170', '086520']

async function download(name) {
  const res = await fetch(`${BASE}/${name}.mst.zip`, { signal: AbortSignal.timeout(TIMEOUT_MS) }).catch((e) => {
    throw new Error(`${name} 다운로드 실패: ${timeoutMessage(e, TIMEOUT_MS)}`)
  })
  if (!res.ok) throw new Error(`${name} 다운로드 실패 (HTTP ${res.status})`)
  const buf = Buffer.from(await res.arrayBuffer())
  writeFileSync(join(OUT_DIR, `${name}.mst.zip`), buf)
  return buf
}

const lines = (zip) => new TextDecoder('euc-kr').decode(unzipFirstEntry(zip)).split(/\r?\n/).filter((l) => l.trim())

/** 종목 마스터 → 행. tail = part2 길이(줄바꿈 제외). */
function parseStocks(rows, tail) {
  return rows
    .filter((l) => l.length > tail)
    .map((row) => {
      const p1 = row.slice(0, row.length - tail)
      const p2 = row.slice(-tail)
      return {
        ticker: p1.slice(0, 9).trim(),
        name: p1.slice(21).trim(),
        group: p2.slice(0, 2),
        big: p2.slice(3, 7),
        mid: p2.slice(7, 11),
        small: p2.slice(11, 15),
        k200Sector: tail === 227 ? p2[18] : null,
        k100: tail === 227 ? p2[19] === 'Y' : null,
      }
    })
}

function tally(stocks, key, names) {
  const m = new Map()
  for (const s of stocks) m.set(s[key], (m.get(s[key]) ?? 0) + 1)
  return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([c, n]) => `${c}${names.get(c) ? ':' + names.get(c) : ''}(${n})`)
}

/**
 * 섹터 히트맵 스펙(`DH`) §3 R0-1·R0-2·R0-4.
 *
 * part2 오프셋은 KIS 공식 `kis_kospi_code_mst.py` field_specs 누적합(합계 227 = 줄바꿈 제외 part2 길이와
 * 일치 · 2026-10-30 계산): 기준가 [41,50) · 상장주수 [113,128) · 시가총액 [212,221).
 * ⛔ 단위(상장주수 천주 여부 · 시가총액 억원 여부)는 **여기 출력으로만** 판정한다 — 추정 금지.
 */
function r0(rows, names) {
  const k100 = rows
    .filter((l) => l.length > 227)
    .map((row) => {
      const p1 = row.slice(0, row.length - 227)
      const p2 = row.slice(-227)
      return {
        ticker: p1.slice(0, 9).trim(),
        name: p1.slice(21).trim(),
        big: p2.slice(3, 7),
        mid: p2.slice(7, 11),
        k200: p2[18],
        k100: p2[19] === 'Y',
        base: Number(p2.slice(41, 50)),
        shares: Number(p2.slice(113, 128)),
        cap: Number(p2.slice(212, 221)),
      }
    })
    .filter((s) => s.k100)

  console.log('\n🧾 R0-1 KOSPI200 섹터 코드별 KOSPI100 종목 (이름표 승인용)')
  for (const code of ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'A', 'B']) {
    const xs = k100.filter((s) => s.k200 === code)
    if (xs.length) console.log(`   [${code}] ${xs.length}종: ${xs.map((s) => s.name).join(' · ')}`)
  }
  const odd = k100.filter((s) => !/^[0-9AB]$/.test(s.k200))
  if (odd.length) console.log(`   ⚠️ 예상 밖 코드: ${odd.map((s) => `${s.name}=${JSON.stringify(s.k200)}`).join(' · ')}`)

  console.log('\n📐 R0-2 상장주수 × 기준가 대 시가총액 칸 (비 = 상장주수×기준가×k ÷ (시가총액×1e8))')
  console.log(`   샘플 원문: ${k100.slice(0, 3).map((s) => `${s.name} 기준가=${s.base} 상장주수=${s.shares} 시가총액=${s.cap}`).join(' | ')}`)
  for (const k of [1, 1000]) {
    const ratios = k100.filter((s) => s.base > 0 && s.shares > 0 && s.cap > 0).map((s) => (s.shares * s.base * k) / (s.cap * 1e8))
    const sorted = [...ratios].sort((a, b) => a - b)
    const med = sorted[Math.floor(sorted.length / 2)]
    const within = ratios.filter((r) => Math.abs(r - 1) <= 0.03).length
    console.log(`   k=${k}: 유효 ${ratios.length}/${k100.length} · 중앙값 ${med?.toFixed(4)} · ±3% 이내 ${within}종 → ${med >= 0.98 && med <= 1.02 && within >= 95 ? '✅ 통과' : '❌'}`)
  }

  const six = k100.filter((s) => /^\d{6}$/.test(s.ticker))
  const sector = (s) => (/^\d{4}$/.test(s.mid) && s.mid !== '0000' ? s.mid : /^\d{4}$/.test(s.big) && s.big !== '0000' ? s.big : null)
  const buckets = new Map()
  for (const s of k100) buckets.set(sector(s), (buckets.get(sector(s)) ?? 0) + 1)
  console.log(`\n📏 R0-4 KOSPI100 ${k100.length}종 · 6자리 티커 ${six.length} · 중분류 0000 ${k100.filter((s) => s.mid === '0000').length} · 분류 후 업종 ${[...buckets.keys()].filter(Boolean).length}개 · 미분류 ${buckets.get(null) ?? 0}`)
  console.log(`   ${[...buckets.entries()].sort((a, b) => b[1] - a[1]).map(([c, n]) => `${c ?? '미분류'}:${names.get(c) ?? '?'}(${n})`).join(' ')}`)
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true })
  const offline = process.argv.includes('--offline')
  const zips = {}
  for (const f of FILES) zips[f] = offline ? readFileSync(join(OUT_DIR, `${f}.mst.zip`)) : await download(f)

  // ── idxcode: 형식부터 원문으로 본다(공식 파서의 [1:5]·[3:43] 은 서로 겹쳐 신뢰하지 않는다)
  const idx = lines(zips.idxcode)
  console.log(`\n📒 idxcode.mst: ${idx.length}줄 · 원문 앞 5줄 ${JSON.stringify(idx.slice(0, 5))}`)
  const names = new Map()
  for (const l of idx) names.set(l.slice(1, 5), l.slice(5).trim())
  const kq = [...names.entries()].filter(([c]) => /^1\d{3}$/.test(c))
  console.log(`   KOSDAQ 후보(1xxx) ${kq.length}종: ${kq.map(([c, n]) => `${c}:${n}`).join(' · ')}`)

  for (const [label, file, tail] of [['KOSPI', 'kospi_code', 227], ['KOSDAQ', 'kosdaq_code', 221]]) {
    const raw = lines(zips[file])
    const all = parseStocks(raw, tail)
    const st = all.filter((s) => s.group === 'ST')
    console.log(`\n🏢 ${label}: ${raw.length}줄 · 파싱 ${all.length} · 그룹 분포 ${tally(all, 'group', new Map()).slice(0, 8).join(' ')} · 주식(ST) ${st.length}`)
    console.log(`   대분류 ${tally(st, 'big', names).join(' ')}`)
    console.log(`   중분류 ${tally(st, 'mid', names).join(' ')}`)
    console.log(`   소분류 ${tally(st, 'small', names).join(' ')}`)
    if (tail === 227) {
      const k100 = st.filter((s) => s.k100)
      console.log(`   KOSPI100 ${k100.length}종 · 중분류 미상(0000·공백) ${k100.filter((s) => !/^\d{4}$/.test(s.mid) || s.mid === '0000').length}종`)
    }
    for (const s of all.filter((x) => SAMPLES.includes(x.ticker))) {
      console.log(`   · ${s.ticker} ${s.name} — 대 ${s.big}:${names.get(s.big) ?? '?'} · 중 ${s.mid}:${names.get(s.mid) ?? '?'} · 소 ${s.small}:${names.get(s.small) ?? '?'}${s.k200Sector != null ? ` · K200섹터 ${s.k200Sector}` : ''}`)
    }
  }

  r0(lines(zips.kospi_code), names)

  // ── 테마: 구조 [코드 3 · 이름 40 · 종목 6 · filler 3] — 이름이 한글이라 끝에서 자른다
  const th = lines(zips.theme_code)
  const rows = th.map((l) => ({ code: l.slice(0, 3), name: l.slice(3, -9).trim(), ticker: l.slice(-9, -3) }))
  const themes = new Map(rows.map((r) => [r.code, r.name]))
  const perTicker = new Map()
  for (const r of rows) perTicker.set(r.ticker, (perTicker.get(r.ticker) ?? 0) + 1)
  console.log(`\n🏷 theme_code.mst: ${th.length}줄 · 원문 앞 3줄 ${JSON.stringify(th.slice(0, 3))}`)
  console.log(`   테마 ${themes.size}종 · 종목 ${perTicker.size}개 · 종목당 테마 최대 ${Math.max(...perTicker.values())}`)
  console.log(`   005930 의 테마: ${rows.filter((r) => r.ticker === '005930').map((r) => r.name).join(' · ') || '(없음)'}`)
  console.log(`\n  산출물: ${OUT_DIR} (zip 4개)\n`)
}

await main()
