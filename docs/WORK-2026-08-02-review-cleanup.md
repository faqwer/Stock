# A · 리뷰 잔여 WARN·NIT 소회수

**상태:** 진행 · **작성:** 2026-08-02 · **크기:** XS(~20분) · **담당:** trading-engineer

`c77fead`(eodExit) + 카톡 unpricedSell 리뷰에서 커밋은 통과했지만 남은 지적을 정리한다. 로직 변경 없음.

---

## 배경

- `c77fead` 커밋에서 `pricingUnknown` 판별을 daemon 쪽으로 이동하고 templates는 순수 프리젠테이션이 됐음.
- 리뷰에서 세 항목이 WARN/NIT로 남음. 오래 두면 다음 리뷰에서 재지적됨.

---

## 작업 항목

### 1. `engine/daemon.mjs` 폴백 판별식 코멘트

위치: `maybeHoldingPass` 내부 eodExit 분기, `pricingUnknown` 계산줄(현재 line 339 근처).

현재:
```js
const pricingUnknown = q0?.price == null && p.lastPrice == null
```

`priceIsSane`가 0/음수/과잉값을 별경로에서 걸러내지만, 여기 판별식만 보면 "0이면 `false`가 되지 않나?"란 의문이 든다. 한 줄 코멘트로 이유를 남긴다:

```js
// 0/음수 값은 priceIsSane 경로에서 별도로 걸러진다. 여기서는 순수 null 판별만 본다.
const pricingUnknown = q0?.price == null && p.lastPrice == null
```

### 2. `engine/notify/templates.mjs` 지역변수 이름 통일

`sellMessage` 내부의 `priceUnknown`(line 101) → `pricingUnknown`으로 이름 통일. 외부 계약(파라미터·daemon 전달값·docstring)이 `pricingUnknown`인데 함수 내부만 `priceUnknown`으로 다르다.

주변 라인의 `priceUnknown ?` 참조(line 107)도 함께 갱신.

### 3. `engine/daemon.mjs` 축약(선택)

현재:
```js
pricingUnknown: ctx.pricingUnknown === true,
```

`ctx.pricingUnknown`은 항상 boolean 아니면 undefined이므로 `?? false`로 축약할 수 있다:
```js
pricingUnknown: ctx.pricingUnknown ?? false,
```

동작상 동일. 취향 문제라 엔지니어가 판단.

---

## 검증

- `node --check engine/daemon.mjs` / `node --check engine/notify/templates.mjs`
- `node --env-file=.env engine/daemon.mjs --dry-run --once` 정상 기동(현재 KST가 CLOSED면 tick 즉시 반환도 정상).
- 기존 `scripts/test-eodexit-settle.mjs` 회귀 없음.

---

## 리뷰

트리비얼 3건이므로 code-reviewer 생략 가능. 다만 templates.mjs는 매도 알림 문구에 직접 노출되는 코드라, 엔지니어가 diff를 커밋 전에 한 번 눈으로 확인한다.

---

## 완료 정의

- [x] daemon.mjs 코멘트 추가
- [x] templates.mjs 변수명 통일
- [x] daemon.mjs 축약(엔지니어 판단)
- [x] `--dry-run --once` 기동 확인
- [x] `test-eodexit-settle.mjs` 통과
- [ ] 커밋(사용자 요청 시)

---

## 진행 로그

| 일시 | 이벤트 | 비고 |
|------|--------|------|
| 2026-08-02 | 스펙 확정 | backlog 후보 A 착수 |
| 2026-08-02 | 구현 완료 | `engine/daemon.mjs`(코멘트 1줄 + `?? false` 축약), `engine/notify/templates.mjs`(`priceUnknown`→`pricingUnknown` 지역변수 개명 2곳). `node --check` 양쪽 OK, `--dry-run --once` 정상 기동, `test-eodexit-settle.mjs` 11/11 통과. #3 축약 적용: `ctx.pricingUnknown`은 daemon 내부에서만 세팅되며 boolean\|undefined로만 흐르므로 `=== true`와 `?? false` 동작 동일 · 노이즈 감소가 소폭 이득이라 채택. |
