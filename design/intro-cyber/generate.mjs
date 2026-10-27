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
add('intro', [0, 0], [K(0), K(1800, { e: 'inout' }), K(2000, { o: 0 })], '전체 · 끝 200ms 페이드아웃(앱 0.15s 페이드인과 겹침)')
add('hud', [0, 0], [K(0, { o: 0, sx: 0.85, sy: 0.85, r: -40, e: 'out' }), K(600, { o: 1, r: -10, e: 'lin' }), K(2000, { o: 1, r: 20 })], '바깥 HUD 링 · 등속 회전')
add('globe', [0, 0], [K(0, { o: 0, sx: 0.4, sy: 0.4, r: -30, e: 'out' }), K(700, { o: 1, e: 'lin' }), K(2000)], '홀로그램 지구본 몸체(외곽·위선)')
// 경선: scaleX = |cos(위상)| 를 200ms 간격으로 샘플링(경로 변형 없이 회전 착시)
const MER = [12, 57, 102, 147]
MER.forEach((ph, i) => {
  const kf = []
  for (let t = 0; t <= 1800; t += 200) {
    const deg = ph + (t / 1800) * 75
    kf.push(K(t, { sx: r2(Math.max(0.02, Math.abs(Math.cos((deg * Math.PI) / 180)))), o: 1 }))
  }
  add(`mer-${i + 1}`, [0, 0], kf, `경선 ${i + 1} · 위상 ${ph}° → ${ph + 75}° · 가로 크기만 변해 자전처럼 보임 · #globe 안쪽 자식(등장 변환을 물려받음)`)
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

// ── 그림 ──
const by = Object.fromEntries(groups.map((g) => [g.id, g]))
const piv = (id, inner) => {
  const [x, y] = by[id].pivot
  return x || y ? `<g transform="translate(${x} ${y})"><g id="${id}">${inner}</g></g>` : `<g id="${id}">${inner}</g>`
}
const R = 112
const ticks = Array.from({ length: 24 }, (_, i) => {
  const a = (i / 24) * Math.PI * 2, r1 = 168, rr = i % 6 === 0 ? 156 : 162
  return `M${r2(Math.cos(a) * r1)} ${r2(Math.sin(a) * r1)}L${r2(Math.cos(a) * rr)} ${r2(Math.sin(a) * rr)}`
}).join('')
const lats = [-70, -35, 0, 35, 70].map((y) => `<ellipse cx="0" cy="${y}" rx="${r2(Math.sqrt(R * R - y * y))}" ry="${r2(Math.sqrt(R * R - y * y) * 0.16)}"/>`).join('')
const seg = (i) => {
  const [x0, y0] = P[i], [x1, y1] = P[i + 1]
  const d = `M0 0L${x1 - x0} ${y1 - y0}`
  return piv(`seg-${i + 1}`, `<path class="glow c-line" d="${d}"/><path class="c-line s-line" d="${d}"/>`)
}
const node = (i) => piv(`node-${i + 1}`, `<circle class="glow f-line" r="7"/><circle class="f-line" r="3.6"/>`)
const part = (p) => piv(p.id, p.kind === 'one' ? `<rect class="f-bit" x="-1.5" y="-5" width="3" height="10"/>` : `<ellipse class="s-bit" rx="3.2" ry="4.6"/>`)

const EZ = { ...EASE, lin: 'linear' }
const css = groups.map((g) => {
  const useT = g.kf.some((k) => k.x || k.y), useR = g.kf.some((k) => k.r), useS = g.kf.some((k) => k.sx !== 1 || k.sy !== 1)
  const useO = g.kf.some((k) => k.o !== 1)
  const steps = g.kf.map((k) => {
    const tf = [useT && `translate(${k.x}px,${k.y}px)`, useR && `rotate(${k.r}deg)`, useS && (k.sx === k.sy ? `scale(${k.sx})` : `scale(${k.sx},${k.sy})`)].filter(Boolean).join(' ')
    const decl = [tf && `transform:${tf}`, useO && `opacity:${k.o}`, k.e !== 'lin' && `animation-timing-function:${EZ[k.e]}`].filter(Boolean).join(';')
    return `${r2((k.t / T) * 100)}%{${decl}}`
  }).join('')
  return `@keyframes k-${g.id}{${steps}}#${g.id}{animation:k-${g.id} ${T}ms linear both}`
}).join('\n')

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-200 -200 400 400" role="img" aria-label="시작 인트로">
<style>
g{transform-origin:0 0}
.s-globe,.s-lat,.s-hud,.s-orbit,.s-line,.s-bit,.s-shield,.glow{fill:none;stroke-linecap:var(--intro-cap,round);stroke-linejoin:var(--intro-join,round)}
.s-globe{stroke:var(--intro-globe,#3b82f6);stroke-width:1.6}
.s-lat{stroke:var(--intro-globe,#3b82f6);stroke-width:1;opacity:.55}
.s-hud{stroke:var(--intro-hud,#22d3ee);stroke-width:1.2;opacity:.7}
.s-orbit{stroke:var(--intro-hud,#22d3ee);stroke-width:1.4;stroke-dasharray:6 7}
.s-line{stroke:var(--intro-line,#34d399);stroke-width:3.4}
.c-line.glow{stroke:var(--intro-line,#34d399);stroke-width:10;opacity:.22}
.f-line{fill:var(--intro-line,#34d399)}
.f-line.glow{opacity:.25}
.f-bit{fill:var(--intro-bit,#22d3ee)}
.s-bit{stroke:var(--intro-bit,#22d3ee);stroke-width:1.6}
.s-shield{stroke:var(--intro-hud,#22d3ee);stroke-width:1.6;opacity:.85}
.glow{display:var(--intro-glow,inline)}
${css}
</style>
<g id="intro">
${piv('hud', `<circle class="s-hud" r="168"/><path class="s-hud" d="${ticks}"/><circle class="s-hud" r="178" stroke-dasharray="2 10"/>`)}
${piv('globe', `<circle class="glow s-globe" r="${R}" style="stroke-width:9;opacity:.15"/><circle class="s-globe" r="${R}"/><g class="s-lat" fill="none">${lats}</g><path class="s-lat" d="M0 -${R}V${R}"/>${MER.map((_, i) => piv(`mer-${i + 1}`, `<ellipse class="s-lat" rx="${R}" ry="${R}"/>`)).join('')}`)}
${piv('orbit', `<ellipse class="s-orbit" rx="158" ry="42"/>`)}
${piv('shield', `<path class="s-shield" d="M0 -46L34 -34V2C34 26 18 40 0 48C-18 40 -34 26 -34 2V-34Z"/>`)}
${P.slice(0, -1).map((_, i) => seg(i)).join('\n')}
${P.map((_, i) => node(i)).join('\n')}
${piv('pulse', `<circle class="s-orbit" r="10" style="stroke:var(--intro-line,#34d399);stroke-dasharray:none;stroke-width:2"/>`)}
${particles.map(part).join('\n')}
</g>
</svg>
`
writeFileSync(`${OUT}/intro-cyber.svg`, svg)
writeFileSync(`${OUT}/keyframes.json`, JSON.stringify({ durationMs: T, viewBox: [-200, -200, 400, 400], easings: EASE, groups }, null, 1))

// ── 동작 표 ──
const fmt = (k) => `| ${k.t} | ${k.x}, ${k.y} | ${k.sx === k.sy ? k.sx : `${k.sx} × ${k.sy}`} | ${k.r}° | ${k.o} | \`${EASE[k.e]}\` |`
let md = `# 시작 인트로 — 동작 표 (Cyber & Fintech)

- 길이 **${T}ms** · 1회 재생 · 반복 없음 · 배경 투명 · \`viewBox="-200 -200 400 400"\`(원점 = 화면 중앙)
- 속성은 **이동(translate)·크기(scale)·회전(rotate)·투명도(opacity)** 4종뿐 — 블러·필터·경로 변형·stroke-dashoffset 없음
- 변환 순서: \`translate(x,y) rotate(r) scale(sx,sy)\` · 단위 = viewBox 사용자 단위(CSS 에서는 px 로 그대로 씀)
- **기준점(회전·확대 중심)**: 각 그룹은 \`<g transform="translate(px py)">\` 래퍼 안에 있고 그 안쪽 \`<g id>\` 가 애니메이션된다 → \`transform-origin: 0 0\` 이 곧 기준점. 기준점이 (0,0) 인 그룹은 래퍼가 없다
- **이징은 해당 키프레임에서 다음 키프레임까지** 구간에 적용된다(CSS \`animation-timing-function\` 의 키프레임별 규칙과 같다)
- 기계 판독용 원본: \`keyframes.json\` (이 표와 SVG 의 \`@keyframes\` 는 같은 데이터에서 생성됐다)

## 테마 변수 (SVG 안에서 \`var(--intro-*, 폴백)\` 으로 읽는다)

| 변수 | 라이트 #ffffff | 다크 #0f172a | 엑셀 #ffffff | 쓰임 |
|---|---|---|---|---|
| \`--intro-globe\` | #2563eb | #3b82f6 | #2f75b5 | 지구본(구조물 · 방향 의미 없음) |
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
| 1800–2000 | 전체 페이드아웃 → 앱 0.15s 페이드인 |

## 그룹별 키프레임
`
for (const g of groups) {
  md += `\n### \`#${g.id}\` — ${g.desc}\n기준점: (${g.pivot[0]}, ${g.pivot[1]})\n\n| 시각(ms) | 이동(x, y) | 크기 | 회전 | 투명도 | 이징(→ 다음) |\n|---|---|---|---|---|---|\n${g.kf.map(fmt).join('\n')}\n`
}
writeFileSync(`${OUT}/MOTION.md`, md)
console.log('groups', groups.length)
