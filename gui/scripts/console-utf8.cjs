// Windows 콘솔 코드 페이지를 UTF-8(65001)로 바꾼다 — `npm run start` 에서 electron 직전에만 부른다.
// Electron 메인의 console.log 는 UTF-8 바이트를 쓰는데 한국어 Windows 콘솔 기본값이 CP949 라
// 한글 로그가 `?덉쟾 諛⑹?` 처럼 깨진다. 코드 페이지는 콘솔 단위라 자식(chcp)이 바꾼 값이 그 터미널에 남는다.
// Windows 밖에서는 no-op · 실패해도 기동을 막지 않는다(표시 문제일 뿐이다).
if (process.platform === 'win32') {
  require('node:child_process').spawnSync('chcp.com', ['65001'], { stdio: 'ignore' })
}
