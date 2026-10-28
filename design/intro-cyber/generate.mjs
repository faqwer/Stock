// 인트로 SVG + 동작 표 생성기 — 키프레임 데이터 1벌에서 SVG(@keyframes)와 표를 함께 만든다
import { writeFileSync } from 'node:fs'
const OUT = process.argv[2]
const T = 2000
const EASE = {
  out: 'cubic-bezier(0.16, 1, 0.3, 1)',
  inout: 'cubic-bezier(0.65, 0, 0.35, 1)',
  in: 'cubic-bezier(0.7, 0, 0.84, 0)',
  lin: 'cubic-bezier(0, 0, 1, 1)',
  back: 'cubic-bezier(0.34, 1.56, 0.64, 1)',
}
const r2 = (v) => Math.round(v * 100) / 100
// 결정론 난수(재생성해도 같은 그림)
let seed = 7
const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646

const groups = [] // {id, pivot:[x,y], kf:[{t,x,y,sx,sy,r,o,e}], desc}
const K = (t, o = {}) => ({ t, x: 0, y: 0, sx: 1, sy: 1, r: 0, o: 1, e: 'lin', ...o })
const add = (id, pivot, kf, desc) => groups.push({ id, pivot, kf, desc })

// ── 장면 ──
add('intro', [0, 0], [K(0), K(1850, { e: 'out' }), K(2000, { o: 0 })], '전체 · 끝 150ms 페이드아웃 = 앱 0.15s 페이드인(앱에서는 오버레이 .root 가 맡는다)')
add('hud', [0, 0], [K(0, { o: 0, sx: 0.85, sy: 0.85, r: -40, e: 'out' }), K(600, { o: 1, r: -10, e: 'lin' }), K(2000, { o: 1, r: 20 })], '바깥 HUD 링 · 등속 회전')
add('globe', [0, 0], [K(0, { o: 0, sx: 0.4, sy: 0.4, r: -30, e: 'out' }), K(700, { o: 1, e: 'lin' }), K(2000)], '홀로그램 지구본 몸체(외곽·위선)')
// 경선: scaleX = |cos(위상)| 를 200ms 간격으로 샘플링(경로 변형 없이 회전 착시)
const MER = [12, 57, 102, 147]
MER.forEach((ph, i) => {
  const kf = []
  for (let t = 0; t <= 2000; t += 200) {
    const deg = ph + (t / 2000) * 80
    kf.push(K(t, { sx: r2(Math.max(0.02, Math.abs(Math.cos((deg * Math.PI) / 180)))), o: 1 }))
  }
  add(`mer-${i + 1}`, [0, 0], kf, `경선 ${i + 1} · 위상 ${ph}° → ${ph + 80}° · 가로 크기만 변해 자전처럼 보임 · #globe 안쪽 자식(등장 변환을 물려받음)`)
})
add('orbit', [0, 0], [K(0, { o: 0, sx: 0.2, sy: 0.2, r: -20 }), K(250, { o: 0, sx: 0.2, sy: 0.2, r: -20, e: 'out' }), K(900, { o: 1, r: -20, e: 'lin' }), K(2000, { o: 1, r: -14 })], '궤도 링(기울기 -20°) · 펼쳐진 뒤 미세 회전')

// 차트 라인 꼭짓점
const P = [[-125, 55], [-88, 30], [-55, 44], [-18, 4], [18, 20], [54, -24], [88, -8], [126, -62]]
const segT0 = 700, segStep = 75, segDur = 150
for (let i = 0; i < P.length - 1; i++) {
  const t0 = segT0 + i * segStep
  add(`seg-${i + 1}`, P[i], [K(0, { o: 0, sx: 0, sy: 0 }), K(t0, { o: 0, sx: 0, sy: 0, e: 'out' }), K(t0 + 20, { o: 1, sx: 0.1, sy: 0.1, e: 'out' }), K(t0 + segDur, { e: 'lin' }), K(2000)], `차트 선분 ${i + 1} · 시작 꼭짓점 기준 확대 = 그려지는 모션`)
}
// 꼭짓점 노드 + 입자 3개씩(0 = 작은 고리, 1 = 작은 막대)
const particles = []
P.forEach(([nx, ny], i) => {
  const arrive = 380 + i * 55
  add(`node-${i + 1}`, [nx, ny], [K(0, { o: 0, sx: 0, sy: 0 }), K(arrive, { o: 0, sx: 0, sy: 0, e: 'back' }), K(arrive + 180, { o: 1, e: 'lin' }), K(2000)], `꼭짓점 ${i + 1} · 입자 도착 순간 튀어나옴`)
  for (let j = 0; j < 3; j++) {
    const n = i * 3 + j + 1
    const ang = rnd() * Math.PI * 2
    const rad = 150 + rnd() * 40
    // 시작 위치는 viewBox(±200) 안 · 꼭짓점 기준 상대 이동
    const sx = Math.max(-190, Math.min(190, Math.cos(ang) * rad)), sy = Math.max(-190, Math.min(190, Math.sin(ang) * rad))
    const start = 40 + rnd() * 160
    const id = `p-${String(n).padStart(2, '0')}`
    const rot = Math.round((rnd() * 2 - 1) * 180)
    particles.push({ id, n, kind: (n % 2) ? 'one' : 'zero', node: i })
    add(id, [nx, ny], [
      K(0, { o: 0, x: r2(sx - nx), y: r2(sy - ny), r: rot, sx: 1.4, sy: 1.4 }),
      K(Math.round(start), { o: 0, x: r2(sx - nx), y: r2(sy - ny), r: rot, sx: 1.4, sy: 1.4, e: 'lin' }),
      K(Math.round(start + 90), { o: 1, x: r2((sx - nx) * 0.85), y: r2((sy - ny) * 0.85), r: r2(rot * 0.85), sx: 1.3, sy: 1.3, e: 'inout' }),
      K(arrive, { o: 1, sx: 0.6, sy: 0.6, e: 'in' }),
      K(arrive + 120, { o: 0, sx: 0.2, sy: 0.2 }),
      K(2000, { o: 0, sx: 0.2, sy: 0.2 }),
    ], `데이터 입자(${(n % 2) ? '1' : '0'}) → 꼭짓점 ${i + 1}`)
  }
})
const last = P[P.length - 1]
add('pulse', last, [K(0, { o: 0, sx: 0.6, sy: 0.6 }), K(1250, { o: 0, sx: 0.6, sy: 0.6, e: 'lin' }), K(1270, { o: 0.9, sx: 0.7, sy: 0.7, e: 'out' }), K(1750, { o: 0, sx: 2.8, sy: 2.8 }), K(2000, { o: 0, sx: 2.8, sy: 2.8 })], '도착점 파동 1회(섬광 아님 · 1회만)')
add('shield', [0, 0], [K(0, { o: 0, sx: 0.9, sy: 0.9 }), K(1150, { o: 0, sx: 0.9, sy: 0.9, e: 'out' }), K(1550, { o: 1, e: 'lin' }), K(2000)], '지구본 앞 방패 윤곽 — "안전하게" 의 상징(글자 없음)')

// ── 그림 ── (mode 'svg' = 단독 SVG · 'jsx' = 앱 Intro.tsx 장면 — 같은 도형 1벌)
const by = Object.fromEntries(groups.map((g) => [g.id, g]))
const camel = (s) => s.replace(/-(\w)/g, (_, c) => c.toUpperCase())
const animCls = (id) => 'g' + camel(id).replace(/^\w/, (c) => c.toUpperCase())
const R = 112
const ticks = Array.from({ length: 24 }, (_, i) => {
  const a = (i / 24) * Math.PI * 2, r1 = 168, rr = i % 6 === 0 ? 156 : 162
  return `M${r2(Math.cos(a) * r1)} ${r2(Math.sin(a) * r1)}L${r2(Math.cos(a) * rr)} ${r2(Math.sin(a) * rr)}`
}).join('')
function scene(mode) {
  const C = (names) => mode === 'svg' ? `class="${names}"` : `className={${names.split(' ').length > 1 ? '`' + names.split(' ').map((n) => '${styles.' + camel(n) + '}').join(' ') + '`' : 'styles.' + camel(names)}}`
  const piv = (id, inner, extra = '') => {
    const [x, y] = by[id].pivot
    const g = mode === 'svg' ? `<g id="${id}"${extra}>${inner}</g>` : `<g className={styles.${animCls(id)}}${extra}>${inner}</g>`
    return x || y ? `<g transform="translate(${x} ${y})">${g}</g>` : g
  }
  const lats = [-70, -35, 0, 35, 70].map((y) => `<ellipse cx="0" cy="${y}" rx="${r2(Math.sqrt(R * R - y * y))}" ry="${r2(Math.sqrt(R * R - y * y) * 0.16)}" />`).join('')
  const seg = (i) => {
    const [x0, y0] = P[i], [x1, y1] = P[i + 1]
    const d = `M0 0L${x1 - x0} ${y1 - y0}`
    return piv(`seg-${i + 1}`, `<path ${C('glow c-line')} d="${d}" /><path ${C('s-line')} d="${d}" />`)
  }
  const node = (i) => piv(`node-${i + 1}`, `<circle ${C('glow f-line')} r="7" /><circle ${C('f-line')} r="3.6" />`)
  const part = (p) => piv(p.id, p.kind === 'one' ? `<rect ${C('f-bit')} x="-1.5" y="-5" width="3" height="10" />` : `<ellipse ${C('s-bit')} rx="3.2" ry="4.6" />`)
  const tag = (k) => (mode === 'svg' ? '' : ` data-intro="${k}"`)
  return [
    piv('hud', `<circle ${C('s-hud')} r="168" /><path ${C('s-hud')} d="${ticks}" /><circle ${C('s-hud s-hud-dots')} r="178" />`),
    piv('globe', `<circle ${C('glow glow-globe')} r="${R}" /><circle ${C('s-globe')} r="${R}" /><g ${C('s-lat')}>${lats}</g><path ${C('s-lat')} d="M0 -${R}V${R}" />${MER.map((_, i) => piv(`mer-${i + 1}`, `<ellipse ${C('s-lat')} rx="${R}" ry="${R}" />`)).join('')}`, tag('globe')),
    piv('orbit', `<ellipse ${C('s-orbit')} rx="158" ry="42" />`),
    piv('shield', `<path ${C('s-shield')} d="M0 -46L34 -34V2C34 26 18 40 0 48C-18 40 -34 26 -34 2V-34Z" />`, tag('shield')),
    mode === 'svg' ? '' : '<g data-intro="chart">',
    ...P.slice(0, -1).map((_, i) => seg(i)),
    ...P.map((_, i) => node(i)),
    piv('pulse', `<circle ${C('s-pulse')} r="10" />`),
    mode === 'svg' ? '' : '</g>\n<g data-intro="particles">',
    ...particles.map(part),
    mode === 'svg' ? '' : '</g>',
  ].filter(Boolean)
}

// 정적 도형 규칙(테마 토큰만) — 단독 SVG 는 var 폴백(다크)을 붙인다
const FALL = { globe: '#3b82f6', hud: '#22d3ee', line: '#34d399', bit: '#22d3ee', glow: 'inline', cap: 'round', join: 'round' }
const V = (k, svg) => (svg ? `var(--intro-${k},${FALL[k]})` : `var(--intro-${k})`)
const shapeRules = (svg) => [
  ['s-globe s-lat s-hud s-orbit s-line s-bit s-shield s-pulse glow', `fill:none;stroke-linecap:${V('cap', svg)};stroke-linejoin:${V('join', svg)}`],
  ['s-globe', `stroke:${V('globe', svg)};stroke-width:1.6`],
  ['glow-globe', `stroke:${V('globe', svg)};stroke-width:9;opacity:0.15`],
  ['s-lat', `stroke:${V('globe', svg)};stroke-width:1;opacity:0.55`],
  ['s-hud', `stroke:${V('hud', svg)};stroke-width:1.2;opacity:0.7`],
  ['s-hud-dots', 'stroke-dasharray:2 10'],
  ['s-orbit', `stroke:${V('hud', svg)};stroke-width:1.4;stroke-dasharray:6 7`],
  ['s-pulse', `stroke:${V('line', svg)};stroke-width:2`],
  ['s-line', `stroke:${V('line', svg)};stroke-width:3.4`],
  ['c-line', `stroke:${V('line', svg)};stroke-width:10;opacity:0.22`],
  ['f-line', `fill:${V('line', svg)}`],
  ['f-bit', `fill:${V('bit', svg)}`],
  ['s-bit', `stroke:${V('bit', svg)};stroke-width:1.6`],
  ['s-shield', `stroke:${V('hud', svg)};stroke-width:1.6;opacity:0.85`],
  ['glow', `display:${V('glow', svg)}`],
]
// glow 꼭짓점(f-line glow)만 투명도를 낮춘다
const kfSteps = (g) => {
  const useT = g.kf.some((k) => k.x || k.y), useR = g.kf.some((k) => k.r), useS = g.kf.some((k) => k.sx !== 1 || k.sy !== 1)
  const useO = g.kf.some((k) => k.o !== 1)
  return g.kf.map((k) => {
    const tf = [useT && `translate(${k.x}px, ${k.y}px)`, useR && `rotate(${k.r}deg)`, useS && (k.sx === k.sy ? `scale(${k.sx})` : `scale(${k.sx}, ${k.sy})`)].filter(Boolean).join(' ')
    const decl = [tf && `transform: ${tf}`, useO && `opacity: ${k.o}`, k.e !== 'lin' && `animation-timing-function: ${EZ[k.e]}`].filter(Boolean)
    return [`${r2((k.t / T) * 100)}%`, decl]
  })
}
const EZ = { ...EASE, lin: 'linear' }
const css = groups.map((g) => `@keyframes k-${g.id}{${kfSteps(g).map(([p, d]) => `${p}{${d.join(';').replace(/: /g, ':').replace(/, /g, ',')}}`).join('')}}#${g.id}{animation:k-${g.id} ${T}ms linear both}`).join('\n')

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400" role="img" aria-label="시작 인트로">
<style>
g{transform-origin:0 0}
${shapeRules(true).map(([sel, d]) => `${sel.split(' ').map((n) => '.' + n).join(',')}{${d}}`).join('\n')}
.f-line.glow{opacity:.25}
${css}
</style>
<g transform="translate(200 200)"><g id="intro">
${scene('svg').join('\n')}
</g></g>
</svg>
`
writeFileSync(`${OUT}/intro-cyber.svg`, svg)
writeFileSync(`${OUT}/keyframes.json`, JSON.stringify({ durationMs: T, viewBox: [0, 0, 400, 400], sceneOrigin: [200, 200], easings: EASE, groups }, null, 1))

// ── 동작 표 ──
const fmt = (k) => `| ${k.t} | ${k.x}, ${k.y} | ${k.sx === k.sy ? k.sx : `${k.sx} × ${k.sy}`} | ${k.r}° | ${k.o} | \`${EASE[k.e]}\` |`
let md = `# 시작 인트로 — 동작 표 (Cyber & Fintech)

- 길이 **${T}ms** · 1회 재생 · 반복 없음 · 배경 투명 · \`viewBox="0 0 400 400"\` · 장면 전체가 \`<g transform="translate(200 200)">\` 안 → 아래 좌표의 원점(0,0) = 화면 중앙
- 속성은 **이동(translate)·크기(scale)·회전(rotate)·투명도(opacity)** 4종뿐 — 블러·필터·경로 변형·stroke-dashoffset 없음
- 변환 순서: \`translate(x,y) rotate(r) scale(sx,sy)\` · 단위 = viewBox 사용자 단위(CSS 에서는 px 로 그대로 씀)
- **기준점(회전·확대 중심)**: 각 그룹은 \`<g transform="translate(px py)">\` 래퍼 안에 있고 그 안쪽 \`<g id>\` 가 애니메이션된다 → \`transform-origin: 0 0\` 이 곧 기준점. 기준점이 (0,0) 인 그룹은 래퍼가 없다
- **이징은 해당 키프레임에서 다음 키프레임까지** 구간에 적용된다(CSS \`animation-timing-function\` 의 키프레임별 규칙과 같다)
- 기계 판독용 원본: \`keyframes.json\` (이 표와 SVG 의 \`@keyframes\` 는 같은 데이터에서 생성됐다)

## 테마 변수 (SVG 안에서 \`var(--intro-*, 폴백)\` 으로 읽는다)

| 변수 | 라이트 #ffffff | 다크 #0f172a | 엑셀 #ffffff | 쓰임 |
|---|---|---|---|---|
| \`--intro-globe\` | #1d4ed8 | #3b82f6 | #2f75b5 | 지구본(구조물 · 방향 의미 없음) |
| \`--intro-hud\` | #0891b2 | #22d3ee | #5b9bd5 | HUD 링 · 궤도 · 방패 |
| \`--intro-line\` | #059669 | #34d399 | #217346 | 차트 라인 · 꼭짓점 · 파동 |
| \`--intro-bit\` | #0891b2 | #22d3ee | #595959 | 데이터 입자(0·1) |
| \`--intro-glow\` | inline | inline | **none** | 네온 번짐(넓은 반투명 선) — 엑셀은 숨김 |
| \`--intro-cap\` / \`--intro-join\` | round | round | **butt / miter** | 선 끝 — 엑셀은 각진 끝 |

- **빨강 미사용.** 파랑은 지구본(구조물)에만 쓰고 방향을 가진 요소(차트 라인)는 에메랄드 — 한국 시세의 "파랑 = 하락" 과 겹치지 않는다.
- 엑셀(평면): 그라데이션·그림자·필터는 원래 0개, 번짐 레이어와 둥근 선 끝을 끄면 같은 장면이 평면으로 성립한다.
- **글자·폰트 0.** "0·1" 은 글리프가 아니라 도형(고리 = 0, 막대 = 1)이다.

## 화면 배치

\`\`\`css
.intro { position: fixed; inset: 0; display: grid; place-items: center; background: transparent; }
.intro svg { width: min(78vmin, 460px); height: auto; overflow: visible; }
\`\`\`
정사각 viewBox 를 \`vmin\` 으로 맞춰 360px 세로 폰부터 와이드 모니터까지 잘리지 않는다(입자 시작점도 viewBox 안).

## 타임라인 요약

| 구간(ms) | 장면 |
|---|---|
| 0–700 | 홀로그램 지구본이 회전하며 커진다 · HUD 링 등장 · 경선이 자전 |
| 40–800 | 데이터 입자(0·1) 24개가 사방에서 모여 차트 꼭짓점 8개를 만든다 |
| 250–900 | 궤도 링이 펼쳐진다 |
| 700–1375 | 꼭짓점 사이 선분 7개가 왼쪽부터 차례로 그려진다(우상향 라인) |
| 1150–1550 | 지구본 앞 방패 윤곽 — "안전하게" |
| 1250–1750 | 도착점 파동 1회 |
| 1850–2000 | 전체 페이드아웃 = 앱 0.15s 페이드인 |

## 그룹별 키프레임
`
for (const g of groups) {
  md += `\n### \`#${g.id}\` — ${g.desc}\n기준점: (${g.pivot[0]}, ${g.pivot[1]})\n\n| 시각(ms) | 이동(x, y) | 크기 | 회전 | 투명도 | 이징(→ 다음) |\n|---|---|---|---|---|---|\n${g.kf.map(fmt).join('\n')}\n`
}
writeFileSync(`${OUT}/MOTION.md`, md)
console.log('groups', groups.length)

// ── 앱 반영(--app <리포 루트>) — 웹·GUI Intro 두 벌을 같은 데이터로 다시 쓴다 ──
if (process.argv[3] === '--app') {
  const { readFileSync } = await import('node:fs')
  const REPO = process.argv[4]
  const kname = (id) => 'intro' + camel(id).replace(/^\w/, (c) => c.toUpperCase())
  const appGroups = groups.filter((g) => g.id !== 'intro') // 전체 페이드는 오버레이 .root(introFade)가 맡는다
  const anim = (g) => `${kname(g.id)} ${T}ms linear 1`
  const OUT_AT = 1850
  const cssMod = `/*
 * 시작 인트로(후보 AT · AT-3 · Cyber & Fintech 판) — 2.0초 · 전체 화면 오버레이 · 전 구간 입력 = 건너뛰기.
 * ⚠️ 생성 파일이다 — 손으로 고치지 말고 design/intro-cyber/generate.mjs 를 고쳐 다시 만든다(두 트리 동일).
 * 규칙(G-AT3): transform·opacity 만 애니메이션 · 반복/교번 0 · 색은 --intro-* 토큰뿐.
 * 모든 애니메이션이 2000ms 전 구간을 덮는다(마지막 키프레임이 홀드) — 종료 상태 유지용 fill-mode 를 쓰지 않는다.
 * .root 기본 opacity 는 0 이다: 애니메이션이 끝난 프레임에 오버레이가 불투명으로 되돌아가 깜빡이지 않게.
 * 시간 상수의 소유자는 Intro.tsx 의 INTRO_MS 이고 여기 2000ms 는 그 값과 같아야 한다(게이트가 잰다).
 * 기준점: 각 그룹은 translate 래퍼 안에 있고 transform-origin 0 0 이 곧 기준점이다(동작 표 design/intro-cyber/MOTION.md).
 * viewBox 는 0 0 400 400 이고 장면은 translate(200 200) 안이다 — min 이 0 이 아니면 view-box 기준점 해석이 엔진마다 갈릴 수 있다.
 */
.root {
  position: fixed;
  inset: 0;
  z-index: 2000;
  display: flex;
  background: var(--color-bg);
  opacity: 0;
  cursor: default;
  user-select: none;
  touch-action: none;
  animation: introFade ${T}ms linear 1;
}

.leaving {
  transition: opacity 150ms ease-out;
}

.svg {
  display: block;
  margin: auto;
  width: min(78vmin, 460px);
  height: auto;
  overflow: visible;
}

.svg g {
  transform-box: view-box;
  transform-origin: 0 0;
}

${shapeRules(false).flatMap(([sel, d]) => sel.split(' ').map((n) => `.${camel(n)} {\n${d.split(';').map((x) => '  ' + x.replace(':', ': ') + ';').join('\n')}\n}\n`)).join('\n')}
.fLine.glow {
  opacity: 0.25;
}

${appGroups.map((g) => `.${animCls(g.id)} {\n  animation: ${anim(g)};\n}`).join('\n')}

@keyframes introFade {
  0% {
    opacity: 1;
  }
  ${r2((OUT_AT / T) * 100)}% {
    opacity: 1;
    animation-timing-function: ease-out;
  }
  100% {
    opacity: 0;
  }
}
${appGroups.map((g) => `
@keyframes ${kname(g.id)} {
${kfSteps(g).map(([p, d]) => `  ${p} {\n${d.map((x) => '    ' + x + ';').join('\n')}\n  }`).join('\n')}
}`).join('\n')}

/*
 * 인트로는 OS 동작 줄이기와 무관하게 항상 재생한다(사용자 판정 2026-10-26). index.css 의 전역 reduce 블록
 * (\`*\` · animation-duration 0.01ms !important)이 이기므로, 같은 !important 를 더 높은 명시도(.클래스)로
 * 인트로 규칙에만 되돌려 선언한다(shorthand 가 duration·delay·iteration-count 를 함께 복원).
 * 탭 전환은 reduce 를 그대로 존중한다. 본문은 위 규칙과 같아야 한다(G-AT3 이 잰다).
 */
@media (prefers-reduced-motion: reduce) {
  .root {
    animation: introFade ${T}ms linear 1 !important;
  }
  .leaving {
    transition: opacity 150ms ease-out !important;
  }
${appGroups.map((g) => `  .${animCls(g.id)} {\n    animation: ${anim(g)} !important;\n  }`).join('\n')}
}
`
  const jsx = scene('jsx').map((l) => '          ' + l).join('\n')
  for (const tree of ['frontend/src/components', 'gui/renderer/src/shared/components']) {
    writeFileSync(`${REPO}/${tree}/Intro.module.css`, cssMod)
    const f = `${REPO}/${tree}/Intro.tsx`
    let t = readFileSync(f, 'utf8')
    const a = t.indexOf('      <svg className={styles.svg}'), b = t.indexOf('      </svg>', a)
    if (a < 0 || b < 0) throw new Error(`${f}: svg 블록을 찾지 못했다`)
    t = t.slice(0, a) + `      <svg className={styles.svg} viewBox="0 0 400 400" preserveAspectRatio="xMidYMid meet">\n        <g transform="translate(200 200)">\n${jsx}\n        </g>\n` + t.slice(b)
    writeFileSync(f, t)
  }

  // ── 배경 효과(Ambient) — 인트로 마지막 장면을 이어받는 반복 배경 · 같은 장면 1벌 · 시작값·속도는 위 데이터에서 ──
  const fin = (id) => by[id].kf[by[id].kf.length - 1]
  const prevOf = (id, key) => { const kf = by[id].kf; for (let i = kf.length - 2; i >= 0; i--) if (kf[i][key] !== fin(id)[key]) return kf[i]; return kf[0] }
  const velDegPerSec = (id) => { const a = prevOf(id, 'r'), b = fin(id); return ((b.r - a.r) / (b.t - a.t)) * 1000 }
  const poseOf = (k) => {
    const tf = [(k.x || k.y) && `translate(${k.x}px, ${k.y}px)`, k.r && `rotate(${k.r}deg)`, (k.sx !== 1 || k.sy !== 1) && (k.sx === k.sy ? `scale(${k.sx})` : `scale(${k.sx}, ${k.sy})`)].filter(Boolean).join(' ')
    return [tf && `transform: ${tf}`, k.o !== 1 && `opacity: ${k.o}`].filter(Boolean)
  }
  // HUD: 인트로 끝 속도 v0 를 이어받아 LEAD 초 동안 V1 등속으로 내려앉는다 — 3차 베지에의 시작·끝 기울기를 두 속도에 맞춘다
  const HUD_V1 = 12, LEAD = 1.2
  const hudV0 = velDegPerSec('hud'), hudR = fin('hud').r
  const leadDeg = r2(((hudV0 + HUD_V1) / 2) * LEAD)
  const s0 = (2 * hudV0) / (hudV0 + HUD_V1), s1 = (2 * HUD_V1) / (hudV0 + HUD_V1)
  const hudEase = `cubic-bezier(0.3, ${r2(0.3 * s0)}, 0.7, ${r2(1 - 0.3 * s1)})`
  // 궤도: 인트로 끝 속도 그대로 한 바퀴
  const orbV = velDegPerSec('orbit'), orbR = fin('orbit').r
  const orbSec = r2(360 / Math.abs(orbV))
  // 경선: 인트로 마지막 위상(ph + 80°)에서 MER_V °/s 로 반 바퀴(|cos| 주기 180°)
  const MER_V = 15, merSec = 180 / MER_V
  const merKf = (ph0) => Array.from({ length: 21 }, (_, i) => `  ${i * 5}% {\n    transform: scaleX(${r2(Math.max(0.02, Math.abs(Math.cos(((ph0 + i * 9) * Math.PI) / 180))))});\n  }`).join('\n')
  // 장면은 1 → 1.1×S → S 로 펌핑(PUMP_MS) · 화면(헤더 포함 셸 전체)은 장면이 1.1×S 에서 S 로 내려앉기 시작할 때(PEAK) 0.8·투명 → 1·불투명으로 들어온다
  const STAGE_SCALE = 1.9, PUMP_MS = 900, PEAK = 0.55, SCREEN_MS = 600
  const SCREEN_DELAY = Math.round(PUMP_MS * PEAK), ENTER_MS = Math.max(PUMP_MS, SCREEN_DELAY + SCREEN_MS)
  const ambCss = `/*
 * 배경 효과(Ambient) — 시작 인트로 마지막 장면을 이어받는 반복 배경 · 라이트·다크 전용(엑셀 없음) · 헤더에서 끈다.
 * ⚠️ 생성 파일이다 — 손으로 고치지 말고 design/intro-cyber/generate.mjs 를 고쳐 다시 만든다(두 트리 동일).
 * 연속성: 장면은 인트로 오버레이(.svg)와 같은 크기·위치이고, 정지 자세(hold)는 인트로의 마지막 키프레임이다.
 *   반복 동작은 그 값에서 시작한다 — HUD ${hudR}°·${r2(hudV0)}°/s → ${HUD_V1}°/s · 궤도 ${orbR}°·${r2(orbV)}°/s · 경선 위상 ${MER.map((p) => p + 80).join('·')}° → ${MER_V}°/s.
 * 단계(data-phase): hold = 인트로가 덮고 있다(정지 자세 · 화면 0.8·투명) → enter = 인트로가 걷혔다(장면 1 → ${r2(STAGE_SCALE * 1.1)} → ${STAGE_SCALE} 펌핑 ${PUMP_MS}ms ·
 *   장면이 내려앉기 시작하는 ${SCREEN_DELAY}ms 에 화면이 0.8·투명 → 1·불투명 ${SCREEN_MS}ms) → loop(${ENTER_MS}ms 뒤).
 *   크기는 셸이, 투명도는 유리 요소(카드·헤더·레일 · --glass-fade)가 맡는다 — 셸에 opacity 를 걸면 블러가 끊긴다.
 * 규칙(G-AT7): transform·opacity 만 애니메이션 · 색은 --intro-*·--ambient-* 토큰뿐 · 입력을 받지 않는다(pointer-events none).
 * 들어오기 대상은 셸 전체([data-shell] · 헤더 포함 — 2026-10-28 사용자 판정 · G-AT2 ⓐ 의 예외는 이 1회 진입뿐이다).
 *   ⚠️ 그 대가로 헤더의 안전 표시(live 배지·경고)가 인트로 뒤 약 ${ENTER_MS}ms 더 늦게 다 보인다(투명 ${SCREEN_DELAY}ms + 페이드 ${SCREEN_MS}ms).
 *   그동안 셸은 입력을 받지 않는다(pointer-events none) — 안 보이고 자리가 어긋난 버튼이 눌리지 않게. 진입 뒤에는 움직이지 않는다.
 * OS 동작 줄이기는 index.css 전역 reduce 블록이 그대로 즉시화한다(인트로와 달리 예외 없음 → 정지 배경).
 */
.root {
  position: fixed;
  inset: 0;
  z-index: -1;
  display: flex;
  overflow: hidden;
  pointer-events: none;
  background: var(--color-bg);
}

:global(html[data-theme='excel']) .root {
  display: none;
}

.blob {
  position: absolute;
  width: 70vmax;
  height: 70vmax;
  border-radius: 50%;
  opacity: 0;
}

.b1 {
  left: -20vmax;
  top: -25vmax;
  background: radial-gradient(closest-side, var(--ambient-c1), transparent);
}

.b2 {
  right: -25vmax;
  bottom: -30vmax;
  background: radial-gradient(closest-side, var(--ambient-c2), transparent);
}

.b3 {
  left: 30vw;
  top: 20vh;
  width: 50vmax;
  height: 50vmax;
  background: radial-gradient(closest-side, var(--ambient-c3), transparent);
}

.stage {
  margin: auto;
  width: min(78vmin, 460px);
}

.svg {
  display: block;
  width: 100%;
  height: auto;
  overflow: visible;
}

.svg g {
  transform-box: view-box;
  transform-origin: 0 0;
}

${shapeRules(false).flatMap(([sel, d]) => sel.split(' ').map((n) => `.${camel(n)} {\n${d.split(';').map((x) => '  ' + x.replace(':', ': ') + ';').join('\n')}\n}\n`)).join('\n')}
.fLine.glow {
  opacity: 0.25;
}

/* 정지 자세 = 인트로 마지막 키프레임(t=${T}) */
${appGroups.map((g) => [g, poseOf(fin(g.id))]).filter(([, d]) => d.length).map(([g, d]) => `.${animCls(g.id)} {\n${d.map((x) => '  ' + x + ';').join('\n')}\n}`).join('\n')}

/* ── 들어오기: 인트로가 걷히면 장면이 펌핑하고 색이 피어오른다 · 장면이 내려앉기 시작할 때 화면이 들어온다 ── */
:global(html[data-ambient-phase='hold']:not([data-theme='excel'])) :global([data-shell]) {
  transform: scale(0.8);
  opacity: 0;
  pointer-events: none;
}

:global(html[data-ambient-phase='enter']:not([data-theme='excel'])) :global([data-shell]) {
  pointer-events: none;
  animation: ambientEnterShell ${SCREEN_MS}ms cubic-bezier(0.16, 1, 0.3, 1) ${SCREEN_DELAY}ms 1 backwards;
  /* 투명도는 셸이 아니라 유리 요소가 스스로 — 셸의 opacity 는 그 안 블러를 끊는다(전환 끝에 깜박임 · index.css glassIn 주석) */
  --glass-fade: glassIn ${SCREEN_MS}ms cubic-bezier(0.16, 1, 0.3, 1) ${SCREEN_DELAY}ms 1 backwards;
}

/* 헤더·레일은 카드 밖의 유리라 같은 페이드를 직접 받는다(헤더 안 글자·배지는 헤더의 투명도를 따른다) */
:global(html[data-ambient-phase='enter']:not([data-theme='excel'])) :global([data-shell]) > header,
:global(html[data-ambient-phase='enter']:not([data-theme='excel'])) :global([data-shell]) nav {
  animation: var(--glass-fade, none);
}

.root[data-phase='enter'] .stage {
  animation: ambientPumpStage ${PUMP_MS}ms linear 1 forwards;
}

.root[data-phase='loop'] .stage {
  transform: scale(${STAGE_SCALE});
  opacity: var(--ambient-scene-opacity);
}

.root[data-phase='enter'] .blob {
  animation: ambientBloom 1600ms ease-out 1 forwards, var(--drift);
}

.root[data-phase='loop'] .blob {
  opacity: 1;
  animation: var(--drift);
}

.b1 {
  --drift: ambientDrift1 22s ease-in-out infinite alternate;
}

.b2 {
  --drift: ambientDrift2 26s ease-in-out infinite alternate;
}

.b3 {
  --drift: ambientDrift3 30s ease-in-out infinite alternate;
}

/* ── 반복: enter·loop 에서 같은 선언이라 단계가 바뀌어도 이어진다 ── */
.root:not([data-phase='hold']) .gHud {
  animation: ambientHudLead ${LEAD * 1000}ms ${hudEase} 1, ambientHud 30s linear ${LEAD * 1000}ms infinite;
}

.root:not([data-phase='hold']) .gOrbit {
  animation: ambientOrbit ${orbSec}s linear infinite;
}

${MER.map((_, i) => `.root:not([data-phase='hold']) .gMer${i + 1} {\n  animation: ambientMer${i + 1} ${merSec}s linear infinite;\n}`).join('\n\n')}

.root:not([data-phase='hold']) .gShield {
  animation: ambientBreathe 6s ease-in-out infinite;
}

${P.slice(0, -1).map((_, i) => `.root:not([data-phase='hold']) .gSeg${i + 1}`).concat(P.map((_, i) => `.root:not([data-phase='hold']) .gNode${i + 1}`)).join(',\n')} {
  animation: ambientBreathe 5s ease-in-out 800ms infinite;
}

.root:not([data-phase='hold']) .gPulse {
  animation: ambientPulse 4s ease-out 1000ms infinite;
}

${particles.map((p, i) => `.root:not([data-phase='hold']) .${animCls(p.id)} {\n  animation: ambientRise 7s ease-out ${r2(((i * 2.9) % 7) + 0.5)}s infinite backwards;\n}`).join('\n\n')}

@keyframes ambientEnterShell {
  from {
    transform: scale(0.8);
  }
  to {
    transform: scale(1);
  }
}

@keyframes ambientPumpStage {
  0% {
    transform: scale(1);
    opacity: 1;
    animation-timing-function: cubic-bezier(0.16, 1, 0.3, 1);
  }
  ${r2(PEAK * 100)}% {
    transform: scale(${r2(STAGE_SCALE * 1.1)});
    animation-timing-function: cubic-bezier(0.65, 0, 0.35, 1);
  }
  100% {
    transform: scale(${STAGE_SCALE});
    opacity: var(--ambient-scene-opacity);
  }
}

@keyframes ambientBloom {
  to {
    opacity: 1;
  }
}

@keyframes ambientDrift1 {
  to {
    transform: translate(18vw, 14vh) scale(1.1);
  }
}

@keyframes ambientDrift2 {
  to {
    transform: translate(-16vw, -12vh) scale(0.95);
  }
}

@keyframes ambientDrift3 {
  to {
    transform: translate(-22vw, 10vh) scale(1.15);
  }
}

@keyframes ambientHudLead {
  from {
    transform: rotate(${hudR}deg);
  }
  to {
    transform: rotate(${r2(hudR + leadDeg)}deg);
  }
}

@keyframes ambientHud {
  from {
    transform: rotate(${r2(hudR + leadDeg)}deg);
  }
  to {
    transform: rotate(${r2(hudR + leadDeg + 360)}deg);
  }
}

@keyframes ambientOrbit {
  from {
    transform: rotate(${orbR}deg);
  }
  to {
    transform: rotate(${orbR + Math.sign(orbV) * 360}deg);
  }
}
${MER.map((ph, i) => `
@keyframes ambientMer${i + 1} {
${merKf(ph + 80)}
}`).join('\n')}

@keyframes ambientBreathe {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.6;
  }
}

@keyframes ambientPulse {
  0% {
    transform: scale(0.6);
    opacity: 0;
  }
  6% {
    opacity: 0.9;
  }
  45%,
  100% {
    transform: scale(2.8);
    opacity: 0;
  }
}

@keyframes ambientRise {
  0% {
    transform: scale(0.2);
    opacity: 0;
  }
  15% {
    transform: translate(0px, -6px) scale(0.8);
    opacity: 0.6;
  }
  60%,
  100% {
    transform: translate(5px, -42px) scale(0.8);
    opacity: 0;
  }
}
`
  for (const tree of ['frontend/src/components', 'gui/renderer/src/shared/components']) {
    writeFileSync(`${REPO}/${tree}/Ambient.module.css`, ambCss)
    const f = `${REPO}/${tree}/Ambient.tsx`
    let t = readFileSync(f, 'utf8')
    const a = t.indexOf('      <svg className={styles.svg}'), b = t.indexOf('      </svg>', a)
    if (a < 0 || b < 0) throw new Error(`${f}: svg 블록을 찾지 못했다`)
    t = t.slice(0, a) + `      <svg className={styles.svg} viewBox="0 0 400 400" preserveAspectRatio="xMidYMid meet">\n        <g transform="translate(200 200)">\n${jsx.replace(/ data-intro="[a-z]+"/g, '')}\n        </g>\n` + t.slice(b)
    t = t.replace(/^export const AMBIENT_ENTER_MS = \d+$/m, `export const AMBIENT_ENTER_MS = ${ENTER_MS}`)
    writeFileSync(f, t)
  }
  console.log('app updated')
}
