# 스펙: 후보 DO — `KRX_API_KEY` 가 비면 GUI 고정 헤더 배너 (표시 전용 · 크기 XS~S)

> **상태:** 📝 2026-11-09 작성 · 사용자 착수 지시("1번 진행해줘") · ✅ 구현·리뷰(차단 0)·커밋 2026-11-09 · ✅ 실물 확인 §4 2026-11-09(사용자 — 키 지움 → 🚨 배너 · 텔레그램 0 → 다시 적음 → 소멸) · ✅ **종결 · 아카이브**
> 리뷰 권고(비차단): 같은 키가 `abc` 다음 빈 값으로 다시 선언되면 `valueOf` 는 `abc` 로 읽어 배너가 안 뜬다 — `missingRequired` 와 공유하는 기존 규칙 · 손편집에서만 생긴다 · 그대로 둔다.
> **근거:** [DN-3 스펙](../WORK-2026-11-05-dn3-index-core-spec.md) 인계 "남은 작은 일" — DN-3 이후 `KRX_API_KEY` 는 **매매 입력 키**다(미설정 = 그 달 월간 보유 편성 실패 · `DK` 섹터 지도도 멈춤). 실패는 장후 텔레그램 1건으로만 드러나 **편성일 당일**에야 안다. 만료 배너(`DL`)는 만료일만 보므로 "아예 없음" 은 침묵한다.
> 면책: 자동매매(모의) 시스템의 설계 스펙이며 투자 자문이 아니다.

## 1. 규칙

1. **판정:** GUI main 이 데이터 루트 `.env` 에서 `KRX_API_KEY` 의 유효값이 없으면(미선언·빈 값 · `.env` 파일 없음 포함) 상태 `missing` 항목 1건. 판정 원천 = `envFile.ts::isSet`(**불리언만 반환** — 키 값이 호출부로 나오지 않는다).
2. **대상 키 = `KRX_API_KEY` 1개** — `KEY_EXPIRY_FIELDS` 의 `warnIfMissing: true` 로 표시한다. KIS 는 넣지 않는다(필수 4종 `REQUIRED_KEYS` — START 사전검사·설정 화면이 이미 막고 알린다). DART 는 넣지 않는다(키가 죽거나 없으면 2단계 `📑` 줄이 이미 알린다 · `K`).
3. **자리:** `DL` 배너(`KeyExpiryBanner` · `TabShell` 고정 헤더) 그대로 — 새 컴포넌트·IPC 0. 등급 🚨(danger) · 정렬은 `expired` 다음. 문구(키 값 0): `KRX 인증키 없음 — 월간 보유 편성·섹터 지도가 멈춥니다. 설정에서 KRX 인증키를 적으세요`.
4. **키가 없으면 그 키의 만료 항목은 내지 않는다**(없는 키의 만료일은 무의미 — `missing` 1건만).
5. **텔레그램 0건** — 장후 `core-monthly` 실패 알림이 이미 있다(이중 알림 금지). `evaluateKeyExpiryAlerts` 는 `missing` 을 보내지 않는다.
6. **표시 전용** — START·장전·데몬·스크립트 어떤 게이트도 이 판정을 읽지 않는다. ⛔ `KRX_API_KEY` 를 `REQUIRED_KEYS`·기동 게이트로 승격하지 마라(CLAUDE.md `DN` 조항).
7. 닫기 없음(`DL` B3 승계) — 키를 적으면 다음 판독(설정 저장 직후 또는 10분 주기)에 사라진다.

**판정(기획):** `core_pct = 0`(월간 보유를 끈 사용자)에게도 띄운다 — 섹터 지도(`DK`)가 같은 키를 쓴다. 계속 거슬리면 사용자 판정으로 조건을 더한다.

## 2. 고칠 곳

- `gui/main/envFile.ts` — `isSet(text, key): boolean` · `KEY_EXPIRY_FIELDS` 에 `warnIfMissing`.
- `gui/main/keyExpiry.ts` — `keyExpiryStateFrom` 에 `missing` 분기(규칙 1·4) · 정렬 · 문구 · `KeyExpiryItem.level` 에 `'missing'`.
- `gui/renderer/src/types/daemon.d.ts` — `level` 유니언에 `'missing'`(배너는 `soon` 외 전부 danger 라 변경 0).
- 게이트 `G-DO1`(test-gate · DL 블록 옆).

## 3. 게이트 `G-DO1`

ⓐ `.env` 에 KRX 키 없음·빈 값·파일 없음 → `missing` 1건 · 문구에 `없음` · 키 값 0 ⓑ KRX 키 있음 → `missing` 0 ⓒ KRX 키 없음 + `KRX_API_KEY_EXPIRES` 있음 → KRX 항목은 `missing` 1건뿐 ⓓ KIS 키 없음 → KIS `missing` 0(대상 아님) ⓔ 정렬: expired → missing → 나머지 ⓕ `evaluateKeyExpiryAlerts` 발송 0 ⓖ 소스: `keyExpiry.ts` 가 `f.key` 를 `isSet` 으로만 읽는다(`valueOf(…f.key…)` 0) · `isSet` 반환이 불리언 · 기존 `G-DL5` 격리 유지. 역주입: `missing` 분기 제거 → ⓐ 빨강.

## 4. 실물 확인

GUI 설정에서 KRX 인증키를 지우고 저장 → 고정 헤더에 🚨 배너 1줄(어느 탭에서도) · 텔레그램 0건 → 다시 적고 저장 → 배너 소멸. ⚠️ 키 값을 메모해 두고 지운다(되돌리지 않으면 그 달 편성 실패). 확인되면 아카이브.
