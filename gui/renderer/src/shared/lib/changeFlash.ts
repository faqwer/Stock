/**
 * 변화 짚기(후보 AT-5 · U5 손절 근접 전이 · U3 체결 새 행) — **직전 스냅샷에 없던 키**를 돌려준다.
 * 두 트리(frontend/src/lib · gui/renderer/src/shared/lib)가 바이트 동일한 복제본이다(G-AT6 ⓐ).
 *
 * 면제(강조 0): ① 첫 스냅샷은 기준선이다 — 화면을 처음 열 때 · 탭을 오갈 때(컴포넌트가 다시 마운트돼 기준이 새로 잡힌다)
 * · 파티션 전환(호출부 key 재마운트) ② `null`(아직 모름·조회 실패)은 건너뛰고 기준·직전 결과를 유지한다 — 실패 뒤 복구가 "전부 새것" 이
 * 되거나 강조 클래스가 빠졌다 붙어 애니메이션이 다시 재생되지 않게.
 * 판정 시점은 **데이터 버전**(`version` — 폴링 결과 객체 참조)이 바뀔 때뿐이다. 다음 폴링이 같은 내용을 돌려주면 새 키가
 * 비워진다 — 강조·`신규` 칩은 **다음 갱신 1회분**만 산다. 폴링과 무관한 재렌더(시계 등)는 결과를 그대로 둔다.
 * ⚠️ 파티션(드라이런/실거래) 전환은 호출부가 컴포넌트 `key` 로 다시 마운트해 기준을 새로 잡는다(보유 목록 · 체결 표 모두).
 */
import { useRef } from 'react'

const EMPTY: ReadonlySet<string> = new Set()
const UNSEEN = Symbol('unseen')

/** 순수 판정(게이트가 값으로 잰다) — `prev` 가 null 이면 기준선이라 빈 집합. */
export function freshKeys(prev: ReadonlySet<string> | null, keys: readonly string[]): ReadonlySet<string> {
  if (prev == null) return EMPTY
  const out = new Set<string>()
  for (const k of keys) if (!prev.has(k)) out.add(k)
  return out
}

export function useFreshKeys(keys: readonly string[] | null, version: unknown): ReadonlySet<string> {
  const prev = useRef<ReadonlySet<string> | null>(null)
  const seen = useRef<unknown>(UNSEEN)
  const fresh = useRef<ReadonlySet<string>>(EMPTY)
  if (keys == null) return fresh.current
  // 렌더 중 ref 갱신 — 같은 버전이면 아무것도 하지 않으므로 StrictMode 이중 렌더에도 결과가 같다.
  if (version !== seen.current) {
    fresh.current = freshKeys(prev.current, keys)
    prev.current = new Set(keys)
    seen.current = version
  }
  return fresh.current
}
