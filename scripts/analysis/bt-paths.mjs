/**
 * 백테스트 원천·산출물 폴더 한 곳 (DN 계획 §13 보관 규칙 · 2026-11-04)
 *
 * 우선순위:
 *   1. 환경변수 `BACKTEST_DATA_DIR` — 절대경로 · 존재해야 한다(아니면 던진다 · 조용히 다른 곳에 쓰지 않는다)
 *   2. 리포 루트 `backtest-data/` 가 있으면 그것 — mini_pc 의 정본 보관처(`.gitignore` 의 `/backtest-data/`)
 *   3. 그 밖 `cache/l-backtest/` — 클라우드 세션 등 기존 위치(1~6회차·DN-1 이 쓰던 곳)
 * 하위: `raw/`(종목 일봉 4서비스) · `raw-ext/`(시가총액·등락률 추가 · `--ext`) · `raw-etf/`(ETF 일별 · `--etf` · EK-1 — ⛔ 주식 유니버스 판독 금지) · `minute/`(KIS 1분봉) · 산출 JSON 은 폴더 바로 아래.
 * ⛔ 이 폴더를 커밋·공유하지 마라(KRX 약관 §11②). 면책: 분석 도구이며 투자 자문이 아니다.
 */

import { existsSync, statSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'

import { REPO_ROOT, cachePath } from '../../engine/paths.mjs'

function resolveBtDir() {
  const env = (process.env.BACKTEST_DATA_DIR ?? '').trim()
  if (env) {
    if (!isAbsolute(env)) throw new Error(`BACKTEST_DATA_DIR 는 절대경로여야 한다 (받은 값: ${env})`)
    if (!existsSync(env) || !statSync(env).isDirectory()) throw new Error(`BACKTEST_DATA_DIR 폴더가 없다: ${env}`)
    return { dir: env, source: 'env BACKTEST_DATA_DIR' }
  }
  const repo = join(REPO_ROOT, 'backtest-data')
  if (existsSync(repo) && statSync(repo).isDirectory()) return { dir: repo, source: '리포 backtest-data/' }
  return { dir: cachePath('l-backtest'), source: 'cache/l-backtest/(기본)' }
}

const r = resolveBtDir()
export const BT_DIR = r.dir
export const BT_RAW = join(BT_DIR, 'raw')
export const BT_EXT = join(BT_DIR, 'raw-ext')
export const BT_ETF = join(BT_DIR, 'raw-etf') // EK-1 — 주식 `raw/` 와 폴더를 나눠 주식 판독(풀·코어·L1·EI)이 ETF 행을 못 읽게 한다
export const BT_MINUTE = join(BT_DIR, 'minute') // KIS 과거 1분봉(minute-fetch.mjs · 종목/날짜.json)
process.stderr.write(`[backtest-data] ${BT_DIR} (${r.source})\n`)
