/// <reference types="vite/client" />

// src/shared의 뷰 컴포넌트가 CSS Modules를 import하므로 ambient 선언이 필요하다.
// 이 프로젝트(gui/renderer)의 tsc가 별도로 컴파일되므로(gui/renderer/tsconfig.json)
// 선언도 이 트리 안에 있어야 인식된다.
declare module '*.module.css' {
  const classes: Record<string, string>
  export default classes
}
