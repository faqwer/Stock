import { useSyncExternalStore } from 'react'

/**
 * GUI 설정 탭의 `배경 효과` 켜기/끄기(2026-10-28 사용자 판정 — 웹은 항상 켜짐이라 이 파일이 없다).
 * 이 PC 의 화면 편의 설정이다 — .env·데몬과 무관하고 매매에 닿지 않는다. 기본은 켜짐.
 * 상태는 모듈 하나가 소유한다 — 설정 탭 버튼과 App 의 `<Ambient />` 마운트가 props 사슬 없이 같은 값을 본다.
 */
const KEY = 'investment-report:ambient'

function read(): boolean {
  try {
    return localStorage.getItem(KEY) !== 'off'
  } catch {
    return true
  }
}

let value = read()
const subs = new Set<() => void>()

export function setAmbient(on: boolean): void {
  value = on
  try {
    localStorage.setItem(KEY, on ? 'on' : 'off')
  } catch {
    // 저장이 막혀도 이번 실행은 바뀐 값으로 돈다.
  }
  for (const f of subs) f()
}

function subscribe(f: () => void): () => void {
  subs.add(f)
  return () => subs.delete(f)
}

export function useAmbientPref(): [boolean, (on: boolean) => void] {
  return [useSyncExternalStore(subscribe, () => value), setAmbient]
}
