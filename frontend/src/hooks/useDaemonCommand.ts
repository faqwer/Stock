import { useCallback, useEffect, useRef, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * 데몬 원격 STOP 명령 INSERT + 결과 폴링 훅 (단계 3 S3).
 *
 * **동작 요약:**
 * 1. `requestStop()` 호출 → `daemon_commands`에 STOP INSERT
 * 2. INSERT 성공 시 반환된 row.id를 기억하고 5초 폴링 시작
 * 3. `claimed_at != null` → `claimed`, `status === 'done'` → `done`
 * 4. 3분 초과 시 `timeout`
 *
 * **멱등성:** 같은 클릭 세션의 네트워크 재시도는 같은 idempotency_key를 재사용한다.
 * 새 시도는 `reset()` 후 새 UUID(§③-6).
 *
 * **시크릿 격리:** anon 세션만 쓴다. service_role 키는 웹에 절대 오지 않는다.
 */

export type CommandStage = 'idle' | 'requested' | 'claimed' | 'done' | 'timeout' | 'error'

export interface DaemonCommandState {
  stage: CommandStage
  errorMessage: string | null
  /** STOP 버튼 클릭 핸들러에서 호출한다. */
  requestStop: () => Promise<void>
  /** "다시 시도" 재사용 시 stage를 idle로 되돌린다. */
  reset: () => void
}

/** 결과 폴링 간격 (ms) */
const POLL_INTERVAL_MS = 5_000
/** 총 대기 제한 (ms) — 3분 */
const TIMEOUT_MS = 3 * 60 * 1_000

/** daemon_commands 행의 조회 결과 형태 */
interface CommandRow {
  claimed_at: string | null
  status: string
  done_at: string | null
  result: string | null
}

export function useDaemonCommand(client: SupabaseClient): DaemonCommandState {
  const [stage, setStage] = useState<CommandStage>('idle')
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  // 현재 클릭 세션의 idempotency_key — 같은 클릭의 네트워크 재시도에 재사용한다.
  const idempotencyKeyRef = useRef<string | null>(null)
  // INSERT로 얻은 row id — 폴링 SELECT에 쓴다.
  const rowIdRef = useRef<number | null>(null)
  // 폴링 interval id
  const intervalRef = useRef<ReturnType<typeof window.setInterval> | null>(null)
  // 타임아웃 timer id
  const timeoutRef = useRef<ReturnType<typeof window.setTimeout> | null>(null)
  // 언마운트 여부
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      stopPolling()
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  /** 폴링·타임아웃 정리 */
  function stopPolling() {
    if (intervalRef.current !== null) {
      window.clearInterval(intervalRef.current)
      intervalRef.current = null
    }
    if (timeoutRef.current !== null) {
      window.clearTimeout(timeoutRef.current)
      timeoutRef.current = null
    }
  }

  /** 5초 주기로 daemon_commands 행을 SELECT해 stage 전이를 감지한다. */
  function startPolling(id: number) {
    rowIdRef.current = id

    const poll = async () => {
      if (!mountedRef.current) return
      const { data, error } = await client
        .from('daemon_commands')
        .select('claimed_at, status, done_at, result')
        .eq('id', id)
        .maybeSingle<CommandRow>()

      if (!mountedRef.current) return
      if (error) {
        // 폴링 실패는 로그만 남기고 계속 시도한다(미러 정책 확장, §0 불변식 4).
        console.warn('[useDaemonCommand] 폴링 오류:', error.message)
        return
      }
      if (!data) return

      if (data.status === 'done') {
        stopPolling()
        setStage('done')
      } else if (data.claimed_at !== null) {
        setStage('claimed')
      }
    }

    void poll()
    intervalRef.current = window.setInterval(poll, POLL_INTERVAL_MS)

    // 3분 타임아웃
    timeoutRef.current = window.setTimeout(() => {
      if (!mountedRef.current) return
      stopPolling()
      setStage('timeout')
      setErrorMessage(
        '데몬이 응답하지 않습니다 (3분 초과). 데몬이 꺼져 있거나 폴러가 죽었을 수 있습니다.',
      )
    }, TIMEOUT_MS)
  }

  const requestStop = useCallback(async () => {
    // 같은 클릭 세션이면 기존 키 재사용, 새 시도(reset 후)면 새 UUID
    if (idempotencyKeyRef.current === null) {
      idempotencyKeyRef.current = crypto.randomUUID()
    }
    const idempotencyKey = idempotencyKeyRef.current

    const { data, error } = await client
      .from('daemon_commands')
      .insert({ command: 'STOP', idempotency_key: idempotencyKey, requested_from: 'web' })
      .select('id')
      .single()

    if (!mountedRef.current) return

    if (error) {
      let msg = error.message
      // 42P01: 테이블 없음 → v5 스키마 미적용
      if (error.code === '42P01' || error.message.includes('does not exist')) {
        msg = '데몬 스키마 v5가 아직 적용되지 않았습니다.'
      }
      setStage('error')
      setErrorMessage(msg)
      return
    }

    const rowId = (data as { id: number } | null)?.id ?? null
    if (rowId === null) {
      setStage('error')
      setErrorMessage('INSERT 응답에 id가 없습니다.')
      return
    }

    setStage('requested')
    startPolling(rowId)
  }, [client]) // eslint-disable-line react-hooks/exhaustive-deps

  const reset = useCallback(() => {
    stopPolling()
    idempotencyKeyRef.current = null
    rowIdRef.current = null
    setStage('idle')
    setErrorMessage(null)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  return { stage, errorMessage, requestStop, reset }
}
