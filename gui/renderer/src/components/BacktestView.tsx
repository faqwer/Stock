import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import type {
  BtBusy, BtCell, BtCoverage, BtDetailResult, BtEstimate, BtListResult, BtMapping, BtMemory, BtOptions, BtStatus, BtStoreResult,
} from '../types/backtest'
import css from './BacktestView.module.css'
import { dropTarget, moveKey } from './backtestOrder'
import { mddSpanLabel, monthGrid } from './backtestMetrics'

/**
 * 백테스트 탭 (후보 DU-3 · GUI 전용 · 읽기·분석 — 주문 경로 0).
 * IPC(`window.backtest`)만 쓴다 — Supabase·fs 직접 0. 문구는 main 이 준 `message`·`detail` 을 그대로 쓴다.
 * 데이터가 없으면 0 이 아니라 "데이터 없음"(미조회와 0 은 다르다). 날짜는 ISO.
 */

const CELLS: { cell: BtCell; label: string }[] = [
  { cell: 'uptrend_strategy_keys', label: '상승장' },
  { cell: 'sideways_strategy_keys', label: '횡보장' },
  { cell: 'correction_strategy_keys', label: '조정장' },
  { cell: 'downtrend_strategy_keys', label: '하락장' },
]
const NO_DATA = '데이터 없음'

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const asNum = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const gbOf = (mb: number) => `${(mb / 1024).toFixed(1)}GB`
const group = (n: number) => Math.round(n).toLocaleString('ko-KR')

function pct(v: unknown, signed = true): string {
  const n = asNum(v)
  if (n === null) return NO_DATA
  const p = n * 100
  return `${signed && p > 0 ? '+' : ''}${p.toFixed(1)}%`
}
const plain = (v: unknown, d = 2): string => {
  const n = asNum(v)
  return n === null ? NO_DATA : Number.isInteger(n) ? group(n) : n.toFixed(d)
}
const tone = (v: unknown): string => {
  const n = asNum(v)
  return n === null || n === 0 ? '' : n > 0 ? css.up : css.down // 한국 관례: 상승·이익 빨강 / 하락·손실 파랑
}
/** 후보 EJ — 임의 금액(원) 표기: 1억 이상은 억(소수 4자리까지 · 1.5억 · 100억) · 그 아래는 만(2,500만). 목록·상세·확인줄 공통. */
const equityLabel = (n: number): string => {
  const f = (v: number) => v.toLocaleString('ko-KR', { maximumFractionDigits: 4 })
  return n >= 100_000_000 ? `${f(n / 100_000_000)}억` : `${f(n / 10_000)}만`
}
/** 정수 입력 판독 — 숫자만(부호·소수·공백 섞임 = null). ⛔ clamp·반올림 금지(잠그고 문구만). */
const intOf = (t: string): number | null => (/^\d+$/.test(t.trim()) ? Number(t.trim()) : null)
/** 후보 EF 후속 — 결과의 규칙 표기(사용자 판정 2026-11-17 · 무엇이 다른지가 이름에 보이게). ⛔ "운영·현행·새" 같은 상대 이름 금지(운영이 바뀌면
 *  저장된 결과의 이름이 거짓이 된다) · ⛔ 후보 ID 금지(사용자가 모른다). null = 하락장엔 재조정 미룸 · 'v2' = 매월 재조정(국면 무관) · 그 밖 = 명령줄 실험. */
const rulesLabel = (coreMode: string | null): string => (coreMode === null ? '하락장엔 재조정 미룸' : coreMode === 'v2' ? '매월 재조정(국면 무관)' : `실험 ${coreMode}`)
/** 후보 EK-2 — 월간 보유 방식 표기. null = 바구니만 · 코드 = 바구니 + ETF(코드). 빈 문자열 = 선택 버튼 이름(코드 없이). */
const coreHoldLabel = (code: string | null): string => (code === null ? '월간 보유 바구니' : code === '' ? '바구니 + ETF' : `월간 보유 바구니 + ETF ${code}`)
const kst = (iso: string): string => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? NO_DATA : d.toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' }).slice(0, 16)
}
const elapsed = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(s / 60)}분 ${String(s % 60).padStart(2, '0')}초`
}
const yearsBetween = (a: string, b: string): number => (Date.parse(b) - Date.parse(a)) / (365.25 * 86_400_000)

function Cell({ v, fmt = pct, colored = true }: { v: unknown; fmt?: (v: unknown) => string; colored?: boolean }) {
  const s = fmt(v)
  return <span className={s === NO_DATA ? css.muted : colored ? tone(v) : undefined}>{s}</span>
}

/** 칸마다 순서 있는 다중 선택 — 선택된 순서가 번호로 보인다(색만으로 구분하지 않는다). */
function CellPicker({ label, cands, value, onChange, disabled }: {
  label: string
  cands: BtOptions['candidates'][BtCell]
  value: string[]
  onChange: (v: string[]) => void
  disabled: boolean
}) {
  // 표시·조작만 바뀐다 — 값은 그대로 순서 있는 키 배열(value · run 에 그대로 간다)
  const [drag, setDrag] = useState<number | null>(null) // 끄는 중인 선택 순위(0부터)
  const [over, setOver] = useState<number | null>(null) // 놓일 자리(행 사이 0..value.length)
  const hintId = useId()
  const list = cands ?? []
  const candOf = (k: string) => list.find((c) => c.key === k)
  const rest = list.filter((c) => !value.includes(c.key))
  const toggle = (k: string) => onChange(value.includes(k) ? value.filter((x) => x !== k) : [...value, k])
  const nameOf = (k: string) => {
    const c = candOf(k)
    return `${c?.displayName ?? k}${c?.opsInactive ? ' (운영에서 꺼짐)' : ''}`
  }
  const endDrag = () => { setDrag(null); setOver(null) }
  const drop = () => {
    if (drag !== null && over !== null) {
      const to = dropTarget(drag, over)
      if (to !== drag) onChange(moveKey(value, drag, to))
    }
    endDrag()
  }
  const onKey = (i: number, e: React.KeyboardEvent) => {
    const to = e.key === 'ArrowUp' ? i - 1 : e.key === 'ArrowDown' ? i + 1 : null
    if (to === null || to < 0 || to >= value.length) return
    e.preventDefault()
    onChange(moveKey(value, i, to)) // 키가 같은 요소라 포커스가 따라간다
  }
  return (
    <fieldset className={css.picker} disabled={disabled}>
      <legend className={css.pickerLabel}>{label}</legend>
      {list.length === 0 && <p className={css.note}>고를 수 있는 전략이 없다.</p>}
      <div className={css.rankList} data-no-drag-scroll="">
        {value.map((k, i) => (
          <div key={k}
            className={`${css.rankRow} ${over === i && drag !== null ? css.dropBefore : ''} ${over === value.length && i === value.length - 1 && drag !== null ? css.dropAfter : ''}`}
            onDragOver={(e) => {
              if (drag === null) return
              e.preventDefault()
              const r = e.currentTarget.getBoundingClientRect()
              setOver(e.clientY < r.top + r.height / 2 ? i : i + 1)
            }}
            onDrop={(e) => { e.preventDefault(); drop() }}>
            <span className={css.rank}>{i + 1}</span>
            <button type="button" className={`${css.box} ${css.boxOn} ${drag === i ? css.dragging : ''}`} aria-pressed={true}
              aria-describedby={hintId} title={`${nameOf(k)} — 클릭 = 해제 · 끌기·↑↓ = 순위 변경`}
              draggable={!disabled}
              onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', k); setDrag(i) }}
              onDragEnd={endDrag}
              onKeyDown={(e) => onKey(i, e)}
              onClick={() => toggle(k)}>
              {nameOf(k)}
            </button>
          </div>
        ))}
        {rest.map((c) => (
          <div key={c.key} className={css.rankRow}>
            <span className={`${css.rank} ${css.rankOff}`}>-</span>
            <button type="button" className={css.box} aria-pressed={false} title={`${nameOf(c.key)} — 클릭 = 맨 끝 순위로 선택`} onClick={() => toggle(c.key)}>
              {nameOf(c.key)}
            </button>
          </div>
        ))}
      </div>
      {value.length > 1 && <p id={hintId} className={css.note}>순위 변경: 박스를 끌어 놓거나, 박스에 포커스를 두고 ↑·↓ 키.</p>}
      {value.length === 0 && <p className={css.note}>빈 칸 — 이 국면은 신규 진입 0 으로 돈다.</p>}
    </fieldset>
  )
}

function storeText(s: BtStoreResult | null | undefined): string {
  if (!s) return NO_DATA
  if (s.status === 'SENT') return 'Supabase 연결됨 — 결과를 읽고 쓴다'
  const head = s.status === 'NOT_CONFIGURED' ? 'Supabase 미설정' : s.status === 'NO_TABLE' ? '스키마 미적용' : '전송·판독 실패'
  return `${head} → 로컬만${s.detail ? ` — ${s.detail}` : ''}`
}

function fetchPlain(done: { ok: number; failed: number; calls: number; stopped: string | null; remaining: number } | null | undefined, name: string): string | null {
  if (!done) return null
  const stop = done.stopped === 'daily-cap' ? ' · 하루 상한에서 멈춤' : done.stopped === 'max' ? ' · 1클릭 상한에서 멈춤' : done.stopped === 'max-calls' ? ' · 실행 호출 상한에서 멈춤'
    : done.stopped === 'rejected' ? ' · KRX 가 키를 거부했거나 한도 초과 — 즉시 멈춤(키·서비스 이용 신청 확인)' : done.stopped === 'consecutive-fail' ? ' · 연속 실패로 멈춤' : ''
  return `${name}: 성공 ${group(done.ok)} · 실패 ${group(done.failed)} · 호출 ${group(done.calls)}건${stop}${done.remaining > 0 ? ` · 남은 ${group(done.remaining)}건` : ''}`
}

/** 안내·오류가 뜨는 구역 — 원인 가까이에 보인다(원천 = 폴더·KRX 받기 · 실행 = 백테스트 · 결과 = 미전송 보내기). */
/**
 * FT-E — 운영 매핑의 하락장 칸에서 이 탭 후보에 없는 키(러너가 흐름을 못 만드는 전략 = main `BACKTEST_UNSUPPORTED_KEYS` · 투매일 반등)를
 * 초기값에서 뺀다. 그대로 실으면 운영 [EI, 투매] 가 `validateRunInput` 의 EI 단독 규칙에 걸려 실행이 통째로 거부된다.
 * 뺀 키는 패치 비교(main `patchFor` — 원본 운영 매핑과 대조)에서 "다름" 으로 잡혀 러너에 하락장 칸이 명시 전달된다.
 */
function seedMapping(o: BtOptions): BtMapping | null {
  if (!o.opsMapping) return null
  const ok = new Set((o.candidates?.downtrend_strategy_keys ?? []).map((c) => c.key))
  return { ...o.opsMapping, downtrend_strategy_keys: o.opsMapping.downtrend_strategy_keys.filter((k) => ok.has(k)) }
}

/** 러너가 EI 를 돌리는 가상 키 → 운영 키(표시 전용 · main `eiRunOf` 와 같은 대응) */
const EI_VKEY = 'virtual-swing-pb-b1c'
const EI_KEY_UI = 'downtrend-second-pullback'

type MsgWhere = 'source' | 'run' | 'list'
type Msg = { tone: 'info' | 'warn' | 'bad'; text: string; tail?: string[]; where: MsgWhere }

function MsgBox({ msg, where }: { msg: Msg | null; where: MsgWhere }) {
  if (!msg || msg.where !== where) return null
  return (
    <div className={msg.tone === 'bad' ? css.bad : msg.tone === 'warn' ? css.warn : css.info} role="status">
      {msg.text}
      {msg.tail && msg.tail.length > 0 && <pre className={css.tail}>{msg.tail.join('\n')}</pre>}
    </div>
  )
}

/** 구역 머리 — 사용 흐름 번호(①~④)를 글자로 보인다. */
function CardHead({ step, title, note, children }: { step?: string; title: string; note?: string; children?: React.ReactNode }) {
  return (
    <div className={css.cardHead}>
      {step && <span className={css.step} aria-hidden="true">{step}</span>}
      <h3 className={css.cardTitle}>{title}</h3>
      {note && <span className={css.cardNote}>{note}</span>}
      {children && <span className={css.cardActions}>{children}</span>}
    </div>
  )
}

/** preload 가 옛 빌드라 `window.backtest` 가 없으면 크래시 대신 안내 1줄(렌더러 ErrorBoundary 0 — 탭 하나가 START 화면을 죽이지 않게). */
export default function BacktestView() {
  if (!(window as { backtest?: unknown }).backtest) return <section className={css.panel}><p className={css.bad}>백테스트 기능을 찾지 못했다(preload 미노출) — GUI 를 다시 빌드·재시작한다(npm --prefix gui run build:main).</p></section>
  return <BacktestPanel />
}

function BacktestPanel() {
  const api = window.backtest
  const [opts, setOpts] = useState<BtOptions | null>(null)
  const [optsErr, setOptsErr] = useState<string | null>(null)
  const [status, setStatus] = useState<BtStatus | null>(null)
  const [mapping, setMapping] = useState<BtMapping | null>(null)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  /** 후보 EJ — 시작 자금 입력(만원 · 문자열 그대로 · 판독은 intOf). */
  const [equityText, setEquityText] = useState('1000')
  const [cov, setCov] = useState<{ coverage: BtCoverage; estimate: BtEstimate } | null>(null)
  const [covErr, setCovErr] = useState<string | null>(null)
  const [list, setList] = useState<BtListResult | null>(null)
  const [listErr, setListErr] = useState<string | null>(null)
  const [confirm, setConfirm] = useState(false)
  const [lowMem, setLowMem] = useState<{ message: string; memory: BtMemory | null } | null>(null)
  const [pending, setPending] = useState<'run' | 'fetch' | null>(null)
  const [msg, setMsg] = useState<Msg | null>(null)
  const [selected, setSelected] = useState<{ runId: string; source: 'remote' | 'local' } | null>(null)
  const [query, setQuery] = useState('')
  const [thisPcOnly, setThisPcOnly] = useState(false)
  const [detail, setDetail] = useState<BtDetailResult | null>(null)
  const [sending, setSending] = useState(false)
  /** §12 — 원천 폴더를 바꾸면 올려 커버리지를 다시 읽는다. */
  const [dirTick, setDirTick] = useState(0)
  const alive = useRef(true)
  const detailId = useId()
  useEffect(() => () => { alive.current = false }, [])

  const busy: BtBusy | null = status?.busy ?? opts?.busy ?? null
  const working = pending !== null || busy !== null

  // 옵션 1회 — 운영 매핑이 초기값(기본값 = 현재 운영 매핑)
  useEffect(() => {
    api.options().then((o) => {
      if (!alive.current) return
      setOpts(o)
      setFrom(o.defaults?.from ?? '')
      if (typeof o.defaults?.equity === 'number') setEquityText(String(o.defaults.equity / 10_000))
      const seed = seedMapping(o)
      if (seed) setMapping(seed)
    }).catch((e: unknown) => alive.current && setOptsErr(String((e as Error)?.message ?? e)))
  }, [api])

  // 진행 폴링 — 1초(run·fillSource 는 끝날 때까지 돌아오지 않는다)
  useEffect(() => {
    const t = setInterval(() => { api.status().then((s) => alive.current && setStatus(s)).catch(() => undefined) }, 1000)
    return () => clearInterval(t)
  }, [api])

  const refreshList = useCallback(() => {
    api.list().then((l) => { if (alive.current) { setList(l); setListErr(null) } })
      .catch((e: unknown) => alive.current && setListErr(String((e as Error)?.message ?? e)))
  }, [api])
  useEffect(refreshList, [refreshList])

  // 원천 범위 — 기간 끝이 비면 원천 끝(raw 와 raw-ext 중 이른 쪽)을 기본으로 한다
  useEffect(() => {
    if (!from) return
    let off = false
    api.coverage(from, to || from).then((r) => {
      if (off || !alive.current) return
      if (!r.ok) { setCov(null); setCovErr(r.message); return }
      setCovErr(null)
      if (!to) {
        const ends = [r.coverage.sourceRange.raw[1], r.coverage.sourceRange.rawExt[1]].filter((x): x is string => !!x).sort()
        if (ends[0]) { setTo(ends[0]); return }
      }
      setCov({ coverage: r.coverage, estimate: r.estimate })
    }).catch((e: unknown) => !off && setCovErr(String((e as Error)?.message ?? e)))
    return () => { off = true }
  }, [api, from, to, pending, dirTick])

  // 상세 — 행 선택 시
  useEffect(() => {
    if (!selected) { setDetail(null); return }
    let off = false
    setDetail(null)
    api.detail(selected.runId, selected.source).then((d) => !off && setDetail(d)).catch((e: unknown) => !off && setDetail({ ok: false, code: 'ERROR', message: String((e as Error)?.message ?? e) }))
    return () => { off = true }
  }, [api, selected])

  // 받기 대상(주식 + ETF) · 실행 가능 판정은 주식 결측(stockMissing)만 — ETF 는 주식 백테스트가 읽지 않는다(EK-1)
  const stockMissing = cov ? cov.coverage.raw.count + cov.coverage.ext.count : null
  const missingTotal = cov ? (stockMissing as number) + cov.coverage.etf.count : null
  const rangeOk = !!from && !!to && from <= to
  const noOps = !!opts && opts.opsMapping === null
  // 후보 EJ — 시작 자금(만원) · 범위 밖·소수·빈칸 = 잠금 + 문구(main validateRunInput 이 최종 검증)
  const em = opts?.equityMan ?? null
  const equityMan = intOf(equityText)
  const equityOk = em !== null && equityMan !== null && equityMan >= em.min && equityMan <= em.max
  const equityErr = !opts || equityOk ? null : em === null ? '시작 자금 범위를 main 에서 받지 못했다 — 앱을 다시 연다.' : `시작 자금은 ${em.min.toLocaleString('ko-KR')}~${em.max.toLocaleString('ko-KR')}만원 정수로 넣는다(지금 ${equityText.trim() || '빈칸'}).`
  const canRun = !!opts && !!mapping && !noOps && rangeOk && !working && equityOk
  const longRange = rangeOk && yearsBetween(from, to) > 5

  const run = async (force = false) => {
    if (!mapping || !canRun) return
    setPending('run'); setMsg(null); setLowMem(null)
    try {
      const r = await api.run({ mapping, from, to, equity: (equityMan as number) * 10_000, ...(force ? { force: true } : {}) })
      if (!r.ok && r.code === 'LOW_MEMORY') {
        // 차단이 아니라 확인 — 수치를 보이고 사용자가 고른다(§11 M-3)
        setLowMem({ message: r.message, memory: r.memory ?? null })
      } else if (!r.ok) {
        const hint = r.code === 'BT_MISSING' ? ' (① 원천 구역의 [KRX 에서 받기] 로 채운 뒤 다시 실행)' : ''
        setMsg({ tone: r.code === 'CANCELLED' ? 'info' : 'bad', text: `${r.message}${hint}`, tail: r.tail, where: 'run' })
      } else {
        const sent = r.store.status === 'SENT'
        setMsg({ tone: sent ? 'info' : 'warn', text: sent ? `실행 완료 — 결과를 Supabase 에 저장했다.` : `실행 완료 — 로컬에 저장했다. ${storeText(r.store)}`, where: 'run' })
        setSelected({ runId: r.runId, source: sent ? 'remote' : 'local' })
      }
    } catch (e) {
      setMsg({ tone: 'bad', text: String((e as Error)?.message ?? e), where: 'run' })
    } finally {
      if (alive.current) { setPending(null); refreshList() }
    }
  }

  const doFetch = async () => {
    setConfirm(false); setPending('fetch'); setMsg(null)
    try {
      const r = await api.fillSource(from, to)
      const parts = [fetchPlain(r.raw, 'raw'), fetchPlain(r.ext, 'raw-ext'), fetchPlain(r.etf, 'raw-etf')].filter(Boolean).join(' / ')
      setMsg(r.ok ? { tone: 'info', text: `KRX 에서 받기 끝 — ${parts || '받은 파일 없음'}`, where: 'source' } : { tone: r.code === 'CANCELLED' ? 'info' : 'bad', text: `${r.message}${parts ? ` (${parts})` : ''}`, tail: r.tail, where: 'source' })
    } catch (e) {
      setMsg({ tone: 'bad', text: String((e as Error)?.message ?? e), where: 'source' })
    } finally {
      if (alive.current) setPending(null)
    }
  }

  const sendPending = async () => {
    setSending(true)
    try {
      const r = await api.sendPending()
      setMsg(r.stoppedAt
        ? { tone: 'warn', text: `미전송 ${r.total}건 중 ${r.sent}건 보냄 — ${storeText(r.stoppedAt)}`, where: 'list' }
        : { tone: 'info', text: `미전송 ${r.sent}건을 보냈다.`, where: 'list' })
    } catch (e) {
      setMsg({ tone: 'bad', text: String((e as Error)?.message ?? e), where: 'list' })
    } finally {
      if (alive.current) { setSending(false); refreshList() }
    }
  }

  const nameOf = useMemo(() => {
    const m = new Map<string, string>()
    if (opts) for (const { cell } of CELLS) for (const c of opts.candidates?.[cell] ?? []) m.set(c.key, c.displayName)
    // 결과 행 매핑에는 EI 가 러너 가상 키(virtual-swing-pb-b1c)로 남는다 — 사람이 읽는 이름으로 바꿔 보인다(값은 그대로)
    return (k: string) => m.get(k) ?? (k === EI_VKEY ? `${m.get(EI_KEY_UI) ?? EI_KEY_UI}(일봉 근사)` : k)
  }, [opts])

  // 안내 문구는 main 이 싣는다(사본 0) — 코드만 오고 문구가 없으면 코드를 그대로 보인다(빈 화면 0)
  const notice = status ? (status.daemonNoticeText ?? status.daemonNotice) : (opts?.daemonNoticeText ?? opts?.daemonNotice ?? null)
  const items = list?.items ?? []
  // 누적 결과 거르기(표시만 · 2026-12-14) — 검색어는 실행 시각·기간·자금·전략 조합·입력 해시에 대고 · PC 거름은 이 PC 만
  const comboOf = (r: (typeof items)[number]['row']) => CELLS.map(({ cell, label }) => `${label[0]}:${(r.mapping?.[cell] ?? []).map(nameOf).join('+') || '없음'}`).join(' · ')
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return items.filter((it) => {
      if (thisPcOnly && !it.thisPc) return false
      if (!q) return true
      const r = it.row
      return [kst(r.created_at), `${r.period_from} ~ ${r.period_to}`, equityLabel(r.start_equity), comboOf(r), it.inputHash].join(' ').toLowerCase().includes(q)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, query, thisPcOnly, nameOf])
  const selItem = selected ? items.find((it) => it.runId === selected.runId) ?? null : null
  const ledger = status?.ledger ?? cov?.estimate.ledger ?? null
  // 옛 빌드 main 이면 memory 가 없다 — 부재면 "데이터 없음"(크래시 0)
  const memory: BtMemory | null = status?.memory ?? opts?.memory ?? null
  // §12 — 원천 폴더 출처·KRX 몫(옛 빌드 main·preload 면 없다 — 부재 = 표시 생략 · 크래시 0)
  const sourceDir = status?.sourceDir ?? opts?.sourceDir ?? null
  const budget = status?.budget ?? cov?.estimate.budget ?? null
  // 장부 손상(몫 미지) — main 이 받기를 거부한다 · 화면도 버튼을 잠그고 main 문구를 보인다(옛 main = 필드 없음 = 손상 아님)
  const ledgerBad = budget?.ledgerOk === false
  const collectLast = status?.collectLast ?? opts?.collectLast ?? null
  const canPickDir = typeof api.pickSourceDir === 'function' && typeof api.resetSourceDir === 'function'
  const changeDir = async (mode: 'pick' | 'reset') => {
    if (!canPickDir || working) return
    try {
      const r = mode === 'pick' ? await api.pickSourceDir() : await api.resetSourceDir()
      if (!alive.current) return
      if (r.ok) { setMsg(null); setCov(null); setDirTick((n) => n + 1) }
      else if (r.code !== 'CANCELLED') setMsg({ tone: 'bad', text: r.message, where: 'source' })
    } catch (e: unknown) {
      if (alive.current) setMsg({ tone: 'bad', text: `원천 폴더 변경 실패 — ${String((e as Error)?.message ?? e)}`, where: 'source' })
    }
  }

  // 누적 결과 행 = 상세 열기·닫기(같은 행을 다시 누르면 닫는다) · 행 안의 버튼·링크 클릭은 행으로 번지지 않는다
  const toggleRow = (runId: string, source: 'remote' | 'local') => {
    const closing = selected?.runId === runId
    setSelected(closing ? null : { runId, source })
    if (!closing) requestAnimationFrame(() => document.getElementById(detailId)?.scrollIntoView({ block: 'nearest' }))
  }
  // 목록 상자 안에서 그 행을 보이게(상자 밖 페이지는 움직이지 않게 nearest)
  const locateRow = (runId: string) => document.querySelector<HTMLElement>(`[data-run="${CSS.escape(runId)}"]`)?.scrollIntoView({ block: 'nearest' })
  // ↑·↓ — 거른 목록에서 이웃 행을 연다(상세가 바로 바뀐다 · 비교용)
  const stepRow = (runId: string, d: -1 | 1) => {
    const i = shown.findIndex((x) => x.runId === runId)
    const nx = i < 0 ? undefined : shown[i + d]
    if (!nx) return
    setSelected({ runId: nx.runId, source: nx.source })
    requestAnimationFrame(() => {
      locateRow(nx.runId)
      document.querySelector<HTMLElement>(`[data-run="${CSS.escape(nx.runId)}"]`)?.focus({ preventScroll: true })
    })
  }
  const fromInner = (e: React.SyntheticEvent) => (e.target as HTMLElement).closest('button, a, input, select, textarea') !== null

  return (
    <section className={css.panel}>
      <header className={css.head}>
        <h2 className={css.title}>백테스트</h2>
        <p className={css.lead}>국면별 전략 조합을 임시로 골라 과거 원천으로 두 번(보수·낙관) 돌려 본다. 운영 설정은 바뀌지 않고 주문도 나가지 않는다.</p>
      </header>

      {/* 한계·면책 — 접지 않는다(R7-5) · 넓은 창에서는 2단으로 접혀 덜 차지한다 */}
      <div className={css.limits} role="note">
        <strong>읽는 법과 한계</strong>
        <ul className={css.limitList}>
          <li>보수 = 같은 봉에서 손절을 먼저 보고 장중 저가를 동시에 가정 · 낙관 = 종가 판정. 실제 결과는 대개 두 값 사이다. 두 값의 폭이 곧 불확실성이다.</li>
          <li>재현하지 못하는 것: 공시 배제 · 재무 D · 종목 상태 · 슬리피지 · 현금배당 · KOSPI100 캐시 풀 · 분봉이 없는 구간의 장중 순서.</li>
          <li>업종은 현재 마스터를 과거에 적용한다(L1 은 낙관 쪽으로 기울 수 있다).</li>
          <li>분석 도구이며 투자 자문이 아니다. 과거 재현은 미래 성과를 보장하지 않는다. 모의투자 성과는 실거래를 보장하지 않는다.</li>
        </ul>
      </div>

      {optsErr && <p className={css.bad}>옵션을 읽지 못했다 — {optsErr}</p>}
      {!opts && !optsErr && <p className={css.note}>불러오는 중…</p>}
      {noOps && <p className={css.bad}>운영 설정을 읽지 못해 실행할 수 없다(국면 매핑 판독 실패) — 전략 관리 탭을 확인한다.</p>}

      <div className={css.layout}>
        {/* ① 원천 — 폴더·범위·빠진 날·저장소·메모리·KRX 몫 + 받기 */}
        <div className={`${css.card} ${css.side}`}>
          <CardHead step="1" title="원천 상태" note="실행 전에 빠진 날이 없는지 본다" />
          <dl className={css.kv}>
            <dt>원천 폴더</dt>
            <dd>
              <span className={css.mono}>{cov?.coverage.dir ?? sourceDir?.dir ?? NO_DATA}</span>
              {sourceDir && <span className={sourceDir.missing ? css.warnText : css.note}> ({sourceDir.text})</span>}
              {canPickDir && (
                <span className={css.btnRow}>
                  <button type="button" className={css.small} disabled={working} onClick={() => void changeDir('pick')}>폴더 변경</button>
                  <button type="button" className={css.small} disabled={working || sourceDir?.origin !== 'picked'} onClick={() => void changeDir('reset')}>기본값으로</button>
                </span>
              )}
              {opts?.sourceNotice && <span className={`${css.note} ${css.block}`}>{opts.sourceNotice}</span>}
            </dd>
            <dt>원천 범위</dt>
            <dd>{cov ? <span className={css.monoList}><span>raw {cov.coverage.sourceRange.raw[0] ?? NO_DATA} ~ {cov.coverage.sourceRange.raw[1] ?? NO_DATA}</span><span>raw-ext {cov.coverage.sourceRange.rawExt[0] ?? NO_DATA} ~ {cov.coverage.sourceRange.rawExt[1] ?? NO_DATA}</span></span> : (covErr ?? NO_DATA)}</dd>
            <dt>빠진 날</dt>
            <dd>{cov ? (stockMissing === 0 ? `없음 (${cov.coverage.range[0]} ~ ${cov.coverage.checkedTo} 확인)` : <span className={css.warnText}>raw {cov.coverage.raw.count}일{cov.coverage.raw.first ? ` (${cov.coverage.raw.first} ~ ${cov.coverage.raw.last})` : ''} · raw-ext {cov.coverage.ext.count}일{cov.coverage.ext.first ? ` (${cov.coverage.ext.first} ~ ${cov.coverage.ext.last})` : ''} — 이 상태로는 실행할 수 없다</span>) : NO_DATA}</dd>
            <dt>ETF 빠진 날</dt>
            <dd>{cov ? (cov.coverage.etf.count === 0 ? '없음' : <span className={css.warnText}>raw-etf {cov.coverage.etf.count}일{cov.coverage.etf.first ? ` (${cov.coverage.etf.first} ~ ${cov.coverage.etf.last})` : ''} — [KRX 에서 받기] 가 함께 받는다(백테스트 실행과 무관)</span>) : NO_DATA}</dd>
            <dt>결과 저장소</dt>
            <dd>{list ? storeText(list.remote) : (listErr ?? NO_DATA)}</dd>
            <dt>메모리</dt>
            <dd>{memory?.text ?? NO_DATA}</dd>
            {(budget || ledger) && <><dt>KRX 호출</dt><dd className={ledgerBad ? css.warnText : undefined}>{ledger && !ledgerBad ? `오늘(${ledger.date}) ` : ''}{budget?.text ?? (ledger ? `KRX 호출 장부 ${group(ledger.calls)}건` : NO_DATA)}</dd></>}
            <dt>장후 수집</dt>
            <dd className={collectLast && !collectLast.ok ? css.warnText : undefined}>{collectLast?.text ?? NO_DATA}</dd>
          </dl>

          <div className={css.btnRow}>
            <button type="button" className={missingTotal ? css.attn : ''} disabled={working || !cov || missingTotal === 0 || !opts?.krxKeySet || ledgerBad} onClick={() => setConfirm(true)}>KRX 에서 받기</button>
            {ledgerBad && <span className={css.warnText}>호출 장부를 읽지 못해 오늘은 받지 않는다(위 KRX 호출 줄).</span>}
            {cov && missingTotal === 0 && <span className={css.note}>빠진 날이 없어 받을 것이 없다.</span>}
          </div>
          {opts && !opts.krxKeySet && <p className={css.note}>KRX 인증키가 없어 받을 수 없다 — 설정 탭에서 넣는다.</p>}

          {confirm && cov && (
            <div className={css.confirm} role="alertdialog" aria-label="원천 받기 확인">
              <strong>원천 받기 — 시작 전 확인</strong>
              <ul>
                <li>누락: raw {cov.estimate.rawDays}일 · raw-ext {cov.estimate.extDays}일 · raw-etf {cov.estimate.etfDays}일 (선택한 기간과 선행 구간 안의 빠진 날만)</li>
                <li>예상 KRX 호출: {group(cov.estimate.calls)}건 (재시도가 겹치면 최악 {group(cov.estimate.callsWorst)}건)</li>
                <li>{cov.estimate.budget?.text ?? '오늘 KRX 몫을 확인하지 못했다 — 받는 도중 한도에서 멈춘다'}</li>
                <li>이번 클릭 {group(cov.estimate.thisClick)}건{cov.estimate.remainingAfter > 0 ? ` · 남은 ${group(cov.estimate.remainingAfter)}건은 다음 클릭(또는 내일)` : ''}</li>
                <li>중간에 [중단] 할 수 있다 — 받은 파일은 남고, 같은 버튼으로 이어 받는다.</li>
              </ul>
              <div className={css.btnRow}>
                <button type="button" className={css.primary} onClick={doFetch}>받기 시작</button>
                <button type="button" onClick={() => setConfirm(false)}>닫기</button>
              </div>
            </div>
          )}
          {busy?.kind === 'fetch' && (
            <div className={css.progress} role="status" aria-live="polite">
              <strong>원천 받는 중</strong> · 경과 {elapsed(busy.elapsedMs)}
              <div className={css.mono}>{busy.lastLine ?? '출력 대기 중…'}</div>
              <div className={css.btnRow}><button type="button" className={css.small} onClick={() => { void api.cancel() }}>중단</button></div>
            </div>
          )}
          <MsgBox msg={msg} where="source" />
        </div>

        <div className={css.main}>
          {/* ② 입력 — 국면 4칸 · 기간 · 자금 */}
          <div className={css.card}>
            <CardHead step="2" title="입력" note="기본값 = 현재 운영 매핑 · 여기서 고른 값은 이 탭의 실행에만 쓰인다" />
            {opts?.opsMapping && mapping && (
              <div className={css.btnRow}>
                <button type="button" className={css.small} disabled={working} onClick={() => setMapping(seedMapping(opts))}>운영 매핑으로 되돌리기</button>
              </div>
            )}
            {opts?.opsMapping && seedMapping(opts)!.downtrend_strategy_keys.length < opts.opsMapping.downtrend_strategy_keys.length && (
              <p className={css.fieldNote}>운영 하락장 칸의 하락장 투매일 반등은 이 탭의 백테스트가 아직 돌리지 못해 빼고 시작합니다(검증 수치는 FT-3 기록).</p>
            )}
            {mapping && opts ? (
              <div className={css.pickers}>
                {CELLS.map(({ cell, label }) => (
                  <CellPicker key={cell} label={label} cands={opts.candidates?.[cell] ?? []} value={mapping[cell] ?? []} disabled={working}
                    onChange={(v) => setMapping({ ...mapping, [cell]: v })} />
                ))}
              </div>
            ) : opts && <p className={css.note}>{NO_DATA}</p>}
            <div className={css.fields}>
              <label className={css.field}>시작일
                <input type="date" value={from} disabled={working} onChange={(e) => { setFrom(e.target.value); setTo('') }} />
              </label>
              <label className={css.field}>종료일
                <input type="date" value={to} disabled={working} onChange={(e) => setTo(e.target.value)} />
              </label>
              <label className={css.field}>시작 자금(만원)
                <input type="text" inputMode="numeric" className={css.numInput} value={equityText} disabled={working} aria-invalid={!equityOk} onChange={(e) => setEquityText(e.target.value)} />
              </label>
              <p className={`${css.note} ${css.fieldNote}`}>시작 자금은 모의 계산용 가정값이다(실제 계좌와 무관){equityOk ? ` — ${equityLabel((equityMan as number) * 10_000)}원` : ''}.</p>
              {equityErr && <p className={`${css.warnText} ${css.fieldNote}`}>{equityErr}</p>}
              <p className={`${css.note} ${css.fieldNote}`}>월간 보유는 삭제됐다(EU) — 백테스트는 단기 매매 몫 100% 로 돈다.</p>
            </div>
            {!rangeOk && from && to && <p className={css.warnText}>시작일이 종료일보다 늦다.</p>}
            {longRange && <p className={css.warnText}>5년을 넘는 기간이다 — 실행은 되지만 오래 걸리고 메모리를 많이 쓴다.</p>}
          </div>

          {/* ③ 실행 — 주 행동 · 진행 · 확인 · 결과 안내 */}
          <div className={`${css.card} ${css.runCard}`}>
            <CardHead step="3" title="실행" />
            {notice && <p className={css.info}>{notice}</p>}
            <div className={css.runBar}>
              <button type="button" className={`${css.primary} ${css.runBtn}`} disabled={!canRun} onClick={() => void run()}>{pending === 'run' ? '실행 중…' : '실행'}</button>
              <button type="button" disabled={!busy && !pending} onClick={() => { void api.cancel() }}>중단</button>
              <span className={css.runSummary}>
                <span className={css.mono}>{from || NO_DATA} ~ {to || NO_DATA}</span> · 시작 자금 {equityOk ? `${equityLabel((equityMan as number) * 10_000)}원` : NO_DATA} · 단기 매매 100% · 보수·낙관 2회
              </span>
            </div>
            {busy && <p className={css.note}>{working && pending === null ? '다른 작업이 실행 중이다 — ' : ''}끝나거나 중단한 뒤 다시 누른다.</p>}

            {lowMem && (
              <div className={css.confirm} role="alertdialog" aria-label="메모리 여유 부족 확인">
                <strong>메모리 여유 부족 — 그래도 실행?</strong>
                <ul>
                  {lowMem.memory && <li>여유 {gbOf(lowMem.memory.freeMB)} / 필요 약 {gbOf(lowMem.memory.needMB)} · 이번 실행 상한 {gbOf(lowMem.memory.limitMB)}</li>}
                  <li>{lowMem.message}</li>
                </ul>
                <div className={css.btnRow}>
                  <button type="button" className={css.primary} disabled={working} onClick={() => void run(true)}>그래도 실행</button>
                  <button type="button" onClick={() => setLowMem(null)}>닫기</button>
                </div>
              </div>
            )}

            {busy?.kind === 'run' && (
              <div className={css.progress} role="status" aria-live="polite">
                <strong>백테스트 실행 중</strong> · 경과 {elapsed(busy.elapsedMs)}
                <div className={css.mono}>{busy.lastLine ?? '출력 대기 중…'}</div>
                {memory && <div className={css.note}>지금 여유 {gbOf(memory.freeMB)} · 실행 상한 {gbOf(memory.limitMB)}</div>}
              </div>
            )}
            <MsgBox msg={msg} where="run" />
          </div>
        </div>
      </div>

      {/* ④ 누적 결과 — 행 전체가 상세 열기 */}
      <div className={css.card}>
        <CardHead step="4" title="누적 결과" note="줄을 누르면 목록 바로 아래에 상세가 열린다 · ↑↓ 로 이웃 실행">
          {list && list.pendingCount > 0 && (
            <button type="button" className={css.small} disabled={sending} onClick={sendPending}>{sending ? '보내는 중…' : `미전송 ${list.pendingCount}건 보내기`}</button>
          )}
          <button type="button" className={css.small} onClick={refreshList}>새로고침</button>
        </CardHead>
        <MsgBox msg={msg} where="list" />
        {listErr && <p className={css.bad}>목록을 읽지 못했다 — {listErr}</p>}
        {list && list.remote.status !== 'SENT' && <p className={css.warn}>원격 목록을 쓰지 못해 이 PC 의 로컬 결과만 보인다 — {storeText(list.remote)}</p>}
        {list && list.unreadable.length > 0 && <p className={css.warn}>판독 불가 파일 {list.unreadable.length}건: {list.unreadable.join(', ')}</p>}
        {!list && !listErr && <p className={css.note}>불러오는 중…</p>}
        {list && items.length === 0 && <p className={css.note}>아직 실행 결과가 없다 — 위에서 실행하면 여기에 쌓인다.</p>}
        {items.length > 0 && (
          <div className={css.filterBar}>
            <input type="search" className={css.filterInput} placeholder="검색 — 기간·자금·전략·시각·입력" aria-label="누적 결과 검색" value={query} onChange={(e) => setQuery(e.target.value)} />
            <label className={css.filterCheck}><input type="checkbox" checked={thisPcOnly} onChange={(e) => setThisPcOnly(e.target.checked)} /> 이 PC 만</label>
            <span className={css.muted}>{shown.length === items.length ? `${items.length}건` : `${items.length}건 중 ${shown.length}건`}</span>
            {selected && !shown.some((x) => x.runId === selected.runId) && <span className={css.warnText}>열린 상세는 거른 목록 밖이다</span>}
          </div>
        )}
        {items.length > 0 && shown.length === 0 && <p className={css.note}>조건에 맞는 실행이 없다.</p>}
        {shown.length > 0 && (
          <div className={`${css.tableWrap} ${css.resultsWrap}`}>
            <table className={`${css.table} ${css.results}`}>
              <thead>
                <tr>
                  <th aria-label="상세"></th><th>실행(KST)</th><th>PC</th><th>기간</th><th>자금</th><th>전략 조합</th>
                  <th className={css.num}>보수 총</th><th className={css.num}>보수 MDD</th><th className={css.num}>낙관 총</th><th className={css.num}>낙관 MDD</th><th className={css.num}>노출(보수)</th><th className={css.num}>거래(보수)</th><th className={css.num}>트립일</th><th>상태</th><th>입력</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((it) => {
                  const r = it.row
                  const on = selected?.runId === it.runId
                  return (
                    <tr key={it.runId} data-run={it.runId} className={`${css.rowLink} ${on ? css.rowOn : ''}`} tabIndex={0}
                      aria-selected={on} aria-expanded={on} aria-controls={on ? detailId : undefined}
                      aria-label={`${kst(r.created_at)} 실행 — ${on ? '상세 닫기' : '상세 열기'}`}
                      onClick={(e) => { if (!fromInner(e)) toggleRow(it.runId, it.source) }}
                      onKeyDown={(e) => {
                        if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); toggleRow(it.runId, it.source) }
                        if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && e.target === e.currentTarget) { e.preventDefault(); stepRow(it.runId, e.key === 'ArrowDown' ? 1 : -1) }
                      }}>
                      <td className={css.chev} aria-hidden="true">{on ? '▾' : '▸'}</td>
                      <td className={css.mono}>{kst(r.created_at)}</td>
                      <td>{it.thisPc ? '이 PC' : r.host_id ? `다른 PC ${r.host_id.slice(0, 8)}` : '다른 PC'}</td>
                      <td className={css.mono}>{r.period_from} ~ {r.period_to}</td>
                      <td>{equityLabel(r.start_equity)}</td>
                      <td className={css.comboCell}>
                        <span className={css.combo}>{comboOf(r)}</span>
                        <span className={`${css.tag} ${r.virtual ? css.tagWarn : ''}`}>{r.virtual ? '가상' : '운영과 같음'}</span>
                        <span className={css.tag}>{rulesLabel(it.coreMode)}</span>
                        {typeof it.corePct === 'number' && <span className={css.tag}>월간 보유 {it.corePct}%</span>}
                      </td>
                      <td className={css.num}><Cell v={r.cons_total} /></td>
                      <td className={css.num}><Cell v={r.cons_mdd} /></td>
                      <td className={css.num}><Cell v={r.opt_total} /></td>
                      <td className={css.num}><Cell v={r.opt_mdd} /></td>
                      <td className={css.num}><Cell v={r.cons_exposure} fmt={(v) => pct(v, false)} colored={false} /></td>
                      <td className={css.num}><Cell v={r.cons_trades} fmt={plain} colored={false} /></td>
                      <td className={css.num}><Cell v={r.trip_days} fmt={plain} colored={false} /></td>
                      <td>
                        {it.pending === true && <span className={`${css.tag} ${css.tagWarn}`}>미전송</span>}
                        {it.pending === null && <span className={css.tag}>전송 상태 모름</span>}
                        {r.drift_warning && <span className={`${css.tag} ${css.tagWarn}`}>drift 경고</span>}
                      </td>
                      <td className={css.mono} title="같은 설정·기간·자금·코드면 같은 값">{it.inputHash}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className={css.note}>수치는 보수/낙관 두 값이 항상 함께 나온다 — 한쪽만 읽지 않는다. 같은 입력 열이 같은 실행끼리는 결과가 같아야 한다.</p>
      </div>

      {selected && (
        <Detail id={detailId} sel={selected} detail={detail} nameOf={nameOf}
          caption={selItem ? `${kst(selItem.row.created_at)} · ${selItem.row.period_from} ~ ${selItem.row.period_to} · ${equityLabel(selItem.row.start_equity)} · ${comboOf(selItem.row)}` : null}
          onLocate={() => { setQuery(''); setThisPcOnly(false); requestAnimationFrame(() => locateRow(selected.runId)) }}
          onClose={() => setSelected(null)} />
      )}
    </section>
  )
}

// ---------------------------------------------------------------------------
// 상세 — 보수·낙관 나란히 (표만 · 차트 없음)
// ---------------------------------------------------------------------------
type Fmt = (v: unknown) => string
interface DRow { label: string; cons: unknown; opt: unknown; fmt?: Fmt; colored?: boolean }

function CompareTable({ title, rows }: { title: string; rows: DRow[] }) {
  if (rows.length === 0) return null
  return (
    <div className={css.detailBlock}>
      <h4 className={css.detailTitle}>{title}</h4>
      <div className={css.tableWrap}>
        <table className={`${css.table} ${css.compare}`}>
          <thead><tr><th>항목</th><th className={css.num}>보수</th><th className={css.num}>낙관</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label}>
                <td>{r.label}</td>
                <td className={css.num}><Cell v={r.cons} fmt={r.fmt ?? pct} colored={r.colored ?? true} /></td>
                <td className={css.num}><Cell v={r.opt} fmt={r.fmt ?? pct} colored={r.colored ?? true} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/** 두 객체의 키 합집합 → 행. `pick` 이 칸의 값을 꺼낸다. */
function unionRows(a: unknown, b: unknown, pick: (v: unknown) => unknown, fmt: Fmt, label: (k: string) => string = (k) => k, colored = true): DRow[] {
  const ka = isObj(a) ? Object.keys(a) : []
  const kb = isObj(b) ? Object.keys(b) : []
  return [...new Set([...ka, ...kb])].sort().map((k) => ({
    label: label(k),
    cons: isObj(a) ? pick(a[k]) : null,
    opt: isObj(b) ? pick(b[k]) : null,
    fmt,
    colored,
  }))
}

const statStr: Fmt = (v) => {
  if (!isObj(v)) return NO_DATA
  const n = asNum(v.n)
  if (n === null) return NO_DATA
  const win = asNum(v.win)
  const mean = asNum(v.mean)
  return `${group(n)}건${win !== null ? ` · 승률 ${(win * 100).toFixed(0)}%` : ''}${mean !== null ? ` · 평균 ${pct(mean)}` : ''}`
}

const strOr: Fmt = (v) => (typeof v === 'string' ? v : NO_DATA)
const daysOf: Fmt = (v) => (asNum(v) === null ? NO_DATA : `${group(asNum(v)!)}거래일`)
const ratio: Fmt = (v) => (asNum(v) === null ? NO_DATA : asNum(v)!.toFixed(2))
const MONTHS = ['1월', '2월', '3월', '4월', '5월', '6월', '7월', '8월', '9월', '10월', '11월', '12월']

/** 후보 EV — 월별 수익 히트맵(행 = 연도 · 열 = 1~12월 + 연간). 보수 기본 + 토글(Q2). 칸 색 = 기존 수익 색(tone). */
function MonthHeatmap({ c, o }: { c: unknown; o: unknown }) {
  const [run, setRun] = useState<'보수' | '낙관'>('보수')
  const rows = monthGrid(run === '보수' ? c : o)
  return (
    <div className={`${css.detailBlock} ${css.wide} ${css.heat}`}>
      <div className={css.heatHead}>
        <h4 className={css.detailTitle}>월별 수익률</h4>
        <div className={css.seg} role="group" aria-label="월별 수익률 실행 선택">
          {(['보수', '낙관'] as const).map((k) => (
            <button key={k} type="button" className={run === k ? css.segOn : undefined} aria-pressed={run === k} onClick={() => setRun(k)}>{k}</button>
          ))}
        </div>
      </div>
      {rows.length === 0 ? (
        <p className={css.note}>{NO_DATA} — 이 실행({run})의 월별 데이터가 없다(이 기능 이전에 저장된 실행이면 새로 돌리면 보인다).</p>
      ) : (
        <div className={css.tableWrap}>
          <table className={`${css.table} ${css.heatTable}`}>
            <thead><tr><th>연도</th>{MONTHS.map((m) => <th key={m} className={css.num}>{m}</th>)}<th className={css.num}>연간</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.year}>
                  <td className={css.mono}>{r.year}</td>
                  {r.months.map((v, i) => <td key={i} className={css.num}><Cell v={v} /></td>)}
                  <td className={css.num}><strong><Cell v={r.annual} /></strong></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function Detail({ id, sel, detail, nameOf, caption, onLocate, onClose }: { id: string; sel: { runId: string; source: string }; detail: BtDetailResult | null; nameOf: (k: string) => string; caption: string | null; onLocate: () => void; onClose: () => void }) {
  const head = (
    <>
      <CardHead title="실행 상세" note={`${sel.runId} · ${sel.source === 'remote' ? 'Supabase' : '로컬 파일'}`}>
        <button type="button" className={css.small} onClick={onLocate}>목록에서 위치</button>
        <button type="button" className={css.small} onClick={onClose} aria-label="상세 닫기">닫기</button>
      </CardHead>
      {caption && <p className={css.detailCaption}>{caption}</p>}
    </>
  )
  const wrap = (body: React.ReactNode) => <div id={id} className={css.card}>{head}{body}</div>
  if (!detail) return wrap(<p className={css.note}>불러오는 중…</p>)
  if (!detail.ok) return wrap(<p className={css.bad}>상세를 읽지 못했다 — {detail.message}</p>)
  const s = isObj(detail.summary) ? detail.summary : null
  const runs = s && isObj(s.runs) ? s.runs : null
  const c = runs && isObj(runs['보수']) ? runs['보수'] : null
  const o = runs && isObj(runs['낙관']) ? runs['낙관'] : null
  if (!s || (!c && !o)) return wrap(<p className={css.warn}>요약 형식을 읽을 수 없다 — {NO_DATA}</p>)
  const g = (r: Record<string, unknown> | null, ...path: string[]): unknown => path.reduce<unknown>((x, k) => (isObj(x) ? x[k] : null), r)
  const expo = (r: Record<string, unknown> | null, k: string): unknown => (r && isObj(r.exposure) ? r.exposure[k] : k === 'all' ? r?.exposure : null)
  const pctNoSign: Fmt = (v) => pct(v, false)

  const summary: DRow[] = [
    { label: '총 수익률', cons: g(c, 'total'), opt: g(o, 'total') },
    { label: '연환산', cons: g(c, 'cagr'), opt: g(o, 'cagr') },
    { label: 'MDD', cons: g(c, 'mdd'), opt: g(o, 'mdd') },
    // 후보 EV — 옛 결과에는 risk 가 없다: g() 가 null → 행은 남고 '데이터 없음'(Q3 · 숨기지 않는다)
    { label: 'MDD 기간', cons: mddSpanLabel(g(c, 'risk')), opt: mddSpanLabel(g(o, 'risk')), fmt: strOr, colored: false },
    { label: '최장 수면(고점 아래)', cons: g(c, 'risk', 'longestUnderwaterDays'), opt: g(o, 'risk', 'longestUnderwaterDays'), fmt: daysOf, colored: false },
    { label: '연 변동성', cons: g(c, 'risk', 'vol'), opt: g(o, 'risk', 'vol'), fmt: pctNoSign, colored: false },
    { label: '샤프(무위험 0)', cons: g(c, 'risk', 'sharpe'), opt: g(o, 'risk', 'sharpe'), fmt: ratio },
    { label: '소르티노', cons: g(c, 'risk', 'sortino'), opt: g(o, 'risk', 'sortino'), fmt: ratio },
    { label: '노출(전체)', cons: expo(c, 'all'), opt: expo(o, 'all'), fmt: pctNoSign, colored: false },
    { label: '노출(월간 보유)', cons: expo(c, 'core'), opt: expo(o, 'core'), fmt: pctNoSign, colored: false },
    { label: '노출(주도주 L1)', cons: expo(c, 'l1'), opt: expo(o, 'l1'), fmt: pctNoSign, colored: false },
    { label: '노출(단기 매매)', cons: expo(c, 'short'), opt: expo(o, 'short'), fmt: pctNoSign, colored: false },
    { label: '벤치 KOSPI', cons: g(c, 'bench', 'KOSPI'), opt: g(o, 'bench', 'KOSPI') },
    { label: '벤치 KOSDAQ', cons: g(c, 'bench', 'KOSDAQ'), opt: g(o, 'bench', 'KOSDAQ') },
    { label: '거래', cons: g(c, 'trades'), opt: g(o, 'trades'), fmt: statStr, colored: false },
    { label: '거래일 수', cons: g(c, 'days'), opt: g(o, 'days'), fmt: plain, colored: false },
  ].filter((r) => r.cons !== undefined || r.opt !== undefined) as DRow[]

  const bucketLabel = (k: string) => (k === 'core' ? '월간 보유' : k === 'l1' ? '주도주 L1' : k === 'short' ? '단기 매매' : k)
  const bucketRows: DRow[] = [
    ...unionRows(g(c, 'byBucket'), g(o, 'byBucket'), (v) => (isObj(v) ? v.contributionPct : null), (v) => (asNum(v) === null ? NO_DATA : `기여 ${plain(v, 2)}%p`), (k) => `${bucketLabel(k)} 기여`),
    ...unionRows(g(c, 'byBucket'), g(o, 'byBucket'), (v) => (isObj(v) ? v.trades : null), statStr, (k) => `${bucketLabel(k)} 거래`, false),
  ]
  const yearRows = unionRows(g(c, 'byYear'), g(o, 'byYear'), (v) => v, pct)
  const regimeRows = unionRows(g(c, 'byRegime'), g(o, 'byRegime'), (v) => (isObj(v) ? `${plain(v.days, 0)}일 · ${pct(v.pnlPct)}` : null), (v) => (typeof v === 'string' ? v : NO_DATA), (k) => k, false)
  const stratRows = unionRows(g(c, 'byStrategy'), g(o, 'byStrategy'), (v) => v, statStr, nameOf, false)
  const exitRows = unionRows(g(c, 'byExit'), g(o, 'byExit'), (v) => v, (v) => (asNum(v) === null ? NO_DATA : `${group(asNum(v)!)}건`), (k) => k, false)
  const kv = (name: string, key: string): DRow[] => unionRows(g(c, key), g(o, key), (v) => v, (v) => plain(v, 2), (k) => `${name} · ${k}`, false)
  // 후보 EK-2 — 코어 내역(요약 experiment.coreEtfStats · 바구니 실행이면 행 없음)
  const ex = isObj(s.experiment) ? s.experiment : null
  const etfCode0 = ex && typeof ex.coreEtf === 'string' ? ex.coreEtf : null
  const ces = ex && isObj(ex.coreEtfStats) ? ex.coreEtfStats : null
  const ce = (k: string, r: string): unknown => (ces && isObj(ces[r]) ? ces[r][k] : null)
  const int0: Fmt = (v) => plain(v, 0)
  const won: Fmt = (v) => (asNum(v) === null ? NO_DATA : `${group(Math.round(asNum(v)!))}원`)
  const etfRows: DRow[] = etfCode0 === null ? [] : [
    { label: '노출(바구니)', cons: ce('basketExposure', '보수'), opt: ce('basketExposure', '낙관'), fmt: pctNoSign, colored: false },
    { label: '노출(ETF)', cons: ce('etfExposure', '보수'), opt: ce('etfExposure', '낙관'), fmt: pctNoSign, colored: false },
    { label: 'ETF 수량(마지막 재조정)', cons: ce('qtyLast', '보수'), opt: ce('qtyLast', '낙관'), fmt: int0, colored: false },
    { label: 'ETF 수량(최대)', cons: ce('qtyMax', '보수'), opt: ce('qtyMax', '낙관'), fmt: int0, colored: false },
    { label: '내림 잔여(재조정 평균)', cons: ce('residualAvgKRW', '보수'), opt: ce('residualAvgKRW', '낙관'), fmt: won, colored: false },
    { label: '잔여 미사용(재조정 평균)', cons: ce('unusedAvgKRW', '보수'), opt: ce('unusedAvgKRW', '낙관'), fmt: won, colored: false },
    { label: 'ETF 시세 없는 재조정', cons: ce('missingDays', '보수'), opt: ce('missingDays', '낙관'), fmt: int0, colored: false },
    { label: 'ETF 현금 부족 건너뜀', cons: ce('cashSkipped', '보수'), opt: ce('cashSkipped', '낙관'), fmt: int0, colored: false },
  ]
  const extra = [...kv('일일 손실', 'dailyLoss').filter((r) => r.label.endsWith('tripDays')), ...kv('DE', 'de'), ...kv('월간 재조정', 'core'), ...kv('L1', 'l1'), ...kv('현금 부족 건너뜀', 'skippedCash')]
  const trips = (r: Record<string, unknown> | null) => (r && isObj(r.dailyLoss) && Array.isArray(r.dailyLoss.trips) ? (r.dailyLoss.trips as unknown[]).filter(isObj) : [])
  const st = isObj(s.settings) ? s.settings : null
  const values = st && isObj(st.values) ? st.values : null
  const rt = isObj(s.runtime) ? s.runtime : null

  return wrap(
    <>
      <p className={css.note}>기간 {Array.isArray(s.period) ? `${String(s.period[0])} ~ ${String(s.period[1])}` : NO_DATA} · 시작 자금 {asNum(s.startEquity) !== null ? `${equityLabel(s.startEquity as number)}원(모의 가정)` : NO_DATA} · 설정 {st && st.virtual === true ? '가상(탭에서 고른 조합)' : '운영과 같음'} · 월간 보유 비중 {values && asNum(values.core_pct) !== null ? `${values.core_pct as number}%` : NO_DATA} · 규칙 {rulesLabel(isObj(s.experiment) && typeof s.experiment.coreMode === 'string' ? s.experiment.coreMode : null)}{isObj(s.experiment) && s.experiment.virtualSwing === 'pb-b1c' ? ' · 하락장 신고가 뒤 재눌림 포함(일봉 근사)' : ''}{isObj(s.experiment) && s.experiment.virtualPanic === true ? ' · 하락장 투매일 반등 포함(일봉 근사)' : ''} · {coreHoldLabel(etfCode0)}{s.driftWarning === true ? ' · drift 경고' : ''}</p>
      {/* 실행 메모리 실측 — 요약의 runtime(러너가 끝에 1회 기록 · 옛 요약에는 없다). 필요 추정치를 맞추는 근거라 숨기지 않는다. */}
      <p className={css.note}>메모리 — 최대 사용 {rt && asNum(rt.peakRssMB) !== null ? gbOf(rt.peakRssMB as number) : NO_DATA} · 실행 상한 {rt && asNum(rt.limitMB) !== null ? gbOf(rt.limitMB as number) : NO_DATA} · 실행기 {rt && rt.runner === 'node' ? '일반 Node' : rt && rt.runner === 'electron' ? '내장 Node' : NO_DATA}</p>
      <div className={css.detailGrid}>
        <CompareTable title="요약" rows={summary} />
        <CompareTable title="몫별" rows={bucketRows} />
        <CompareTable title="연도별 수익률" rows={yearRows} />
        <MonthHeatmap c={g(c, 'byMonth')} o={g(o, 'byMonth')} />
        <CompareTable title="국면별 (일수 · 수익률)" rows={regimeRows} />
        <CompareTable title="전략별 거래" rows={stratRows} />
        <CompareTable title="청산 사유" rows={exitRows} />
        <CompareTable title="일일 손실 한도 · DE · 월간 재조정 · L1" rows={extra} />
        {etfRows.length > 0 && <CompareTable title={`월간 보유 내역 (바구니 + ETF ${etfCode0})`} rows={etfRows} />}
        {(trips(c).length > 0 || trips(o).length > 0) && (
          <div className={`${css.detailBlock} ${css.wide}`}>
            <h4 className={css.detailTitle}>일일 손실 한도 트립</h4>
            <div className={css.pair}>
              {([['보수', c], ['낙관', o]] as const).map(([name, r]) => (
                <div key={name} className={css.tableWrap}>
                  <table className={css.table}>
                    <caption className={css.caption}>{name} — {trips(r).length}건</caption>
                    <thead><tr><th>일자</th><th>단계</th><th className={css.num}>지표</th><th className={css.num}>한도</th></tr></thead>
                    <tbody>
                      {trips(r).map((t, i) => (
                        <tr key={i}><td className={css.mono}>{typeof t.day === 'string' ? t.day : NO_DATA}</td><td>{typeof t.stage === 'string' ? t.stage : NO_DATA}</td><td className={css.num}><Cell v={t.metric} fmt={(v) => plain(v, 2)} colored={false} /></td><td className={css.num}><Cell v={t.limit} fmt={(v) => plain(v, 2)} colored={false} /></td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
      {values && Object.keys(values).length > 0 && (
        <details className={css.detailBlock}>
          <summary className={css.detailTitle}>실행에 쓴 설정 값</summary>
          <dl className={css.kv}>
            {Object.entries(values).map(([k, v]) => (<Fragment key={k}><dt>{k}</dt><dd className={css.mono}>{typeof v === 'object' ? JSON.stringify(v) : String(v)}</dd></Fragment>))}
          </dl>
        </details>
      )}
    </>,
  )
}
