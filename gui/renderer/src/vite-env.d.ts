/// <reference types="vite/client" />

// @shared(frontend/src)의 CSS Modules를 그대로 import하므로 같은 타입 선언이 필요하다.
// frontend/src/vite-env.d.ts와 내용은 같지만, 이 프로젝트(gui/renderer)의 tsc가 별도로
// 컴파일되므로(gui/renderer/tsconfig.json) ambient 선언도 이 트리 안에 있어야 인식된다.
declare module '*.module.css' {
  const classes: Record<string, string>
  export default classes
}
