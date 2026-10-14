import { useCallback, useEffect, useRef, useState } from 'react'

import type { IpcError } from './useDaemon'

/**
 * 장전 브리핑 훅 — `gui/main/premarket.ts`(세션 4)의 렌더러 쪽 호출부.
 *
 * 이 훅과 `DaemonControl`의 버튼은 **수동 경로**다. 자동 트리거 2슬롯은 **2026-09-22 에
 * 켜졌다**(`T6` · `premarket.ts`의 `AUTO_TRIGGER_ENABLED = true`) — 버튼은 그것과 같은
 * `runPremarket` 을 부르는 복구·수동 입구로 남는다. ⛔ 시각 리터럴을 여기 적지 마라
 * (원천은 `STAGE_TIMES` 하나다 · `G-AG19 ⓓ` 가 렌더러 전역을 잰다).
 *
 * **버튼은 계획 생성까지만 한다.** 데몬 기동은 별도 버튼이고, 그 경계가 인간 관문이다.
 *
 * 폴링 주기는 데몬(5초)보다 길게 잡는다 — 계획 파일 존재 여부는 초 단위로 바뀌는 값이 아니다.
 * 파이프라인이 도는 동안에는 KIS 초당 1건 제한 탓에 수 분이 걸리므로 실행 중에도 이 주기로 충분하다.
 */

export type PremarketResult = 'done' | 'failed' | 'busy' | 'blocked'

export interface PremarketResponse {
  ok: boolean
  result: PremarketResult
  at?: string
  /** 실패 시 어느 단계에서 멈췄는지(스크립트가 알려준 **단계명 문자열**). */
  stage?: string
  /**
   * 스테이지 번호(1·2 · 전체 실행이면 마지막으로 진입한 스테이지).
   * ⚠️ **`stage`(단계명 문자열)와 다른 축이다** — 숫자로 덮으면 화면에서 단계명이 사라진다.
   * 구 main 은 이 필드를 주지 않는다 → **부재 = 미지**(어느 단계의 결과인지 추측하지 않는다).
   */
  stageNo?: number
  regime?: string
  candidateCount?: number
  /** 게이트에 걸려 빠진 종목 수. 후보 0건이 정상인지 아닌지를 화면에서 가르는 근거다. */
  skippedCount?: number
  totalBudgetKRW?: number
  exitCode?: number | null
  stderrTail?: string[]
  reason?: string
  /**
   * 차단 게이트의 **기계 판독용** 코드(T3b). `reason`(사람이 읽는 안내)과 다른 축이다 —
   * ⛔ 이 코드로 사유 문구를 렌더러가 다시 짓지 마라(문구의 소유자는 main 하나다).
   */
  gateCode?: GateCode
}

/**
 * 장중 편성 게이트 판정 결과(후보 AH). **권위는 `gui/main/premarket.ts`
 * `evaluatePremarketGate` 하나다** — 렌더러는 `allowed`만 보고 활성/비활성을 정하고,
 * `reason`은 그대로 화면에 옮긴다(사유 문구를 렌더러가 다시 짓지 않는다).
 */
export type GateCode =
  | 'BUSY'
  | 'TODAY_PLAN'
  | 'UNKNOWN_POSITIONS'
  | 'DEADLINE'

export interface GateVerdict {
  allowed: boolean
  code: GateCode | null
  reason: string | null
}

export interface PremarketStatus {
  running: boolean
  /**
   * 지금 도는 단계(실행 중이 아니면 `null`) — **판정은 main 이 소유한다**(후보 BF).
   * 구 main 은 주지 않는다 → optional · 1·2 외의 값은 부재로 읽는다.
   */
  runningStage?: 1 | 2 | null
  lastRunAt: string | null
  lastResult: PremarketResponse | null
  /**
   * `lastResult` 가 오늘(KST) 실행의 결과인가 — **판정은 main 이 소유한다.**
   * 선택 필드다(구 main + 신 렌더러 조합에서 `undefined`). 부재면 **오늘 것으로 취급하지
   * 않는다** — 날짜를 모르는 결과를 오늘로 그리는 것이 이 필드가 막는 결함이다.
   */
  lastRunToday?: boolean
  todayPlanExists: boolean
  /**
   * 거래일인데 **2단계 슬롯 시각이 지나도록** 오늘 계획이 없다(사후 경고).
   */
  staleToday: boolean
  /**
   * 1단계 상태. `doneAt` 은 `premarket-stage1-<오늘>.json` 의 기록 시각(없으면 **`null` = 미지**),
   * `stale` 은 *"거래일 · 1단계 슬롯 경과 · 산출물 없음"* 이다(판정은 전부 main 소유).
   *
   * 구 main 은 이 객체를 주지 않는다 → **optional 이다.** 읽을 때 `?.` 없이 파고들면
   * 렌더 크래시이고, 이 패널의 크래시는 **START 경로 상실**이다.
   */
  stage1?: { doneAt: string | null; stale: boolean }
  /**
   * 스테이지별 자동 트리거 시각(main 의 `STAGE_TIMES` 그 자체 · 인덱스+1 = 스테이지 번호).
   * 화면 문구의 시각은 **전부 여기서 온다** — ⛔ 렌더러에 시각 리터럴을 만들지 마라.
   * 구 main 대비 optional 이고, 배열이 아닐 수 있다고 보고 읽는다(부재 = 그 문구를 아예 안 띄운다).
   */
  stageTimes?: readonly string[]
  /**
   * 실행 가부 판정. **권위는 main이다.** 여기만 optional 인 이유는 **부재가 곧 의미를 갖기
   * 때문**이다 — *"판정 불가 → 버튼 비활성"*(`pmGate?.allowed !== true`). 나머지 필드는
   * 필수로 둔다: `gate` 는 왔는데 `positionCount` 만 없는 조합에서 `?? 0` 폴백이 C-2 경고를
   * **조용히 꺼 버린다**.
   */
  gate?: GateVerdict
  /** 두 파티션(real+dryrun) 합계. 확인 대화 C-2의 "보유 N종목" 원천. */
  positionCount: number
  /** 오늘자 국면. 오늘자가 아니거나 못 읽으면 `null`(미지). */
  todayRegime: string | null
  /** 확인 대화 C-2의 술어. **시각·달력 판정은 main 소유다** — 화면은 문구만 합성한다. */
  watchGapRisk: boolean
  /**
   * 오늘 계획의 차단 경고(Y-7). 없음 `[]` · 읽기 실패 `null`(미지). 판정은 main 소유.
   * 구 main 은 주지 않는다 → 부재(`undefined`)는 표시 없음으로 읽는다.
   */
  todayPlanBlocks?: Array<{ code: string; message: string }> | null
}

const POLL_MS = 15000

function isIpcError(res: unknown): res is IpcError {
  return typeof res === 'object' && res !== null && 'error' in res
}

export interface UsePremarket {
  status: PremarketStatus | null
  busy: boolean
  actionError: string | null
  run: () => Promise<void>
}

export function usePremarket(): UsePremarket {
  const [status, setStatus] = useState<PremarketStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const busyRef = useRef(false)

  const refresh = useCallback(async () => {
    try {
      const res = await window.premarket.status()
      if (isIpcError(res)) {
        setActionError(`장전 브리핑 상태 조회 실패: ${res.error}`)
        return
      }
      setStatus(res)
    } catch (e) {
      setActionError(`장전 브리핑 상태 조회 실패: ${e instanceof Error ? e.message : String(e)}`)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    const tick = async () => {
      // 실행 중에는 건너뛰지 않는다 — running 표시를 갱신해야 한다. busy는 클릭 왕복 중일 때만이다.
      if (cancelled) return
      await refresh()
    }
    void tick()
    const id = window.setInterval(tick, POLL_MS)
    return () => {
      cancelled = true
      window.clearInterval(id)
    }
  }, [refresh])

  const run = useCallback(async () => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setActionError(null)
    try {
      const res = await window.premarket.run()
      if (isIpcError(res)) {
        setActionError(res.error)
      } else if (!res.ok) {
        // busy·blocked는 main이 lastResult에 남기지 않는다 — 여기서만 보여줄 수 있다.
        // ⛔ blocked 폴백 문구를 만들지 마라 — **사유의 소유자는 main 하나다**(게이트 6코드).
        //    main 은 blocked 에 `reason` 을 항상 싣는다(`allowed:false` ⇒ `reason` 비어 있지 않음).
        setActionError(
          res.reason ??
            (res.result === 'busy'
              ? '이미 실행 중입니다.'
              : '장전 브리핑이 실패했습니다. 아래 실패 원인을 확인하세요.'),
        )
      }
    } catch (e) {
      setActionError(e instanceof Error ? e.message : String(e))
    } finally {
      busyRef.current = false
      setBusy(false)
      await refresh()
    }
  }, [refresh])

  return { status, busy, actionError, run }
}
