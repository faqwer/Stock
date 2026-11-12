/**
 * 분석 작업 실행 중 플래그 (후보 DU R6-1 · 리뷰 권고 — `backtest.ts` ↔ `backtestCollect.ts` 순환 import 를 끊는 공용 자리).
 *
 * 쓰는 곳: `backtestCollect.ts`(장후 원천 수집기 → `collect`) · `backtest.ts`(탭의 KRX 에서 받기 → `backtestFetch`).
 * 읽는 곳: 서로(같은 raw/ 파일 · 같은 .tmp 이름 · KRX 한도 공유라 동시에 돌지 않는다).
 * ⛔ 이 파일은 아무것도 import 하지 않는다 — 순환을 끊는 것이 존재 이유다. ⛔ 매매 판정(자동 START·장후·장전)이 읽지 않는다(R6-2).
 */
export const analysisBusy = { collect: false, backtestFetch: false }
