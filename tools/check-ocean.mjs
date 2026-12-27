// Fails if the sea that is drawn drifts from the sea that is surfed. Run it after touching either.
// Needs Playwright with Chromium, which is not a dependency of the game: npm i --no-save playwright
import { createRequire } from 'node:module'
import { createServer } from 'vite'

const { chromium } = createRequire(import.meta.url)('playwright')
const server = await createServer({ server: { port: 5188 }, logLevel: 'error' })
await server.listen()
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
try {
  const page = await browser.newPage()
  page.on('console', (m) => m.type() === 'error' && console.error(m.text()))
  page.on('pageerror', (e) => console.error(e.message))
  await page.goto('http://localhost:5188/tools/check-ocean.html')
  await page.waitForFunction('window.result', null, { timeout: 30000 })
  const r = await page.evaluate('window.result')
  console.log(`Heights run from ${r.low.toFixed(2)} to ${r.top.toFixed(2)} m with ${r.waves} waves; drawn and simulated differ by at most ${(r.worst * 1000).toFixed(1)} mm`)
  if (!(r.worst < 0.02) || r.top < 1) process.exitCode = 1
} finally {
  await browser.close()
  await server.close()
}
