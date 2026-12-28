/* eslint-disable @typescript-eslint/no-require-imports -- Isolated demo login browser fixture. */
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const base = process.env.TEST_BASE_URL || 'http://127.0.0.1:3053'
assert.ok(['127.0.0.1', 'localhost'].includes(new URL(base).hostname))
const exp = Math.floor(Date.now() / 1000) + 1800
const user = { id: '11111111-1111-4111-8111-111111111111', email: 'synthetic@example.invalid', aud: 'authenticated', role: 'authenticated', app_metadata: { rejoyce_demo_guest: true }, user_metadata: {} }
const token = ['{"alg":"HS256"}', JSON.stringify({ sub: user.id, exp }), 'synthetic-signature'].map(s => Buffer.from(s).toString('base64url')).join('.')

async function main() {
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}),
  })
  try {
    for (const [width, role] of [[320, "Teacher"], [390, "Admin"], [1440, "Owner"]]) {
      const context = await browser.newContext({ viewport: { width, height: 800 } })
      const page = await context.newPage()
      let attempts = 0
      const unexpectedExternal = []
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      await context.route('**/*', async route => {
        const request = route.request()
        const url = new URL(request.url())
        if (url.origin !== base) {
          if (url.pathname === '/auth/v1/user') return route.fulfill({ json: user })
          unexpectedExternal.push(request.url())
          return route.abort()
        }
        if (url.pathname === '/api/demo-session') {
          assert.equal(request.method(), 'POST')
          assert.equal(request.postData(), null)
          assert.equal(url.searchParams.get('role'), role.toLowerCase())
          assert.equal(request.headers().origin, base)
          attempts++
          if (attempts === 1) return route.fulfill({ status: 429, json: { error: 'busy' } })
          return route.fulfill({ json: { session: { access_token: token, refresh_token: 'synthetic' }, expiresAt: new Date(exp * 1000).toISOString() } })
        }
        if (url.pathname === '/dashboard') return route.fulfill({ contentType: 'text/html', body: '<h1>Synthetic demo dashboard</h1>' })
        return route.continue()
      })
      await page.goto(base + '/demo/aba')
      await page.getByRole('heading', { name: 'From ABA session to reviewed report' }).waitFor()
      await page.getByRole('heading', { name: '1. Example session' }).waitFor()
      await page.getByRole('heading', { name: '2. Example reviewed report' }).waitFor()
      assert.equal(await page.getByRole('heading', { name: 'Sign in to continue' }).count(), 0)
      assert.equal(await page.getByRole('link', { name: 'Back to the ReJoyce walkthrough' }).getAttribute('href'), '/demo')
      assert.equal(attempts, 0)
      const welcome = await page.goto(base + '/')
      assert.equal(new URL(page.url()).pathname, '/login')
      assert.match(welcome.headers()['x-robots-tag'], /noindex/)
      await page.getByRole('heading', { name: 'Welcome to the ReJoyce Demo' }).waitFor()
      await page.getByText('ReJoyce demo sandbox.').waitFor()
      assert.equal(await page.locator('input').count(), 0)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
      assert.equal(await page.getByRole('group', {name:'Choose a demo role'}).getByRole('button').count(),3)
      assert.equal(await page.getByRole('link', { name: 'Existing demo account' }).count(),0)
      const enter = page.getByRole('button', { name: role, exact: true })
      await enter.click()
      await page.getByRole('alert').getByText(/demo is at capacity/).waitFor()
      assert.equal(await page.getByRole('link', { name: 'Watch the daily checklist walkthrough' }).getAttribute('href'), '/demo#tour-daily')
      await enter.click()
      await page.getByRole('heading', { name: 'Synthetic demo dashboard' }).waitFor()
      assert.equal(attempts, 2)
      assert.deepEqual(unexpectedExternal, [])
      assert.deepEqual(errors, [])
      await page.goto(base + '/login?mode=staff')
      await page.getByRole('button', { name: 'Sign in with password' }).waitFor()
      assert.equal(await page.getByRole('button', { name: /email code|send sign-in code/i }).count(), 0)
      await context.close()
    }
  } finally { await browser.close() }
  console.log('Demo root, guest login, retry, and existing demo sign-in passed at 320, 390 and 1440 px')
}

main().catch(error => { console.error(error); process.exitCode = 1 })
