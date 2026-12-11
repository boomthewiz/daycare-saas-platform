/* eslint-disable @typescript-eslint/no-require-imports -- Isolated synthetic browser checks. */
const { chromium, webkit } = require('playwright')
const engine = process.env.TEST_BROWSER === 'webkit' ? webkit : chromium
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const base = process.env.TEST_BASE_URL || 'http://127.0.0.1:3047'
const source = process.env.TEST_SUPABASE_URL || 'https://workflow-test.supabase.co'
assert.ok(['127.0.0.1', 'localhost'].includes(new URL(base).hostname))
const org = '22222222-2222-4222-8222-222222222222'
const user = { id: '11111111-1111-4111-8111-111111111111', email: 'synthetic@example.invalid', aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} }
const exp = Math.floor(Date.now() / 1000) + 36000
const token = Buffer.from('{"alg":"HS256"}').toString('base64url') + '.' + Buffer.from(JSON.stringify({ sub: user.id, exp })).toString('base64url') + '.' + Buffer.from('synthetic-signature').toString('base64url')
const session = { access_token: token, refresh_token: 'synthetic', expires_at: exp, expires_in: 36000, token_type: 'bearer', user }
;(async () => {
  const browser = await engine.launch({ headless: true, ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}) })
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3 })
    const calls = [], unlockAttempts = [], errors = []
    let locked = false, forceRateLimit = false
    await context.route('**/*', async route => {
      const request = route.request(), url = new URL(request.url()), name = url.pathname.split('/').pop()
      if (url.origin === base) {
        if (url.pathname === '/api/session-policy') return route.fulfill({ json: { enabled: true } })
        if (url.pathname === '/api/device-session') {
          const action = request.method() === 'GET' ? 'status' : request.postDataJSON().action
          calls.push(action)
          if (action === 'lock') locked = true
          if (action === 'unlock') {
            const { pin } = request.postDataJSON()
            unlockAttempts.push(pin)
            // Keep the synthetic fourth-digit request pending long enough to
            // exercise duplicate-input handling while the network is busy.
            await new Promise(resolve => setTimeout(resolve, 300))
            if (forceRateLimit) {
              forceRateLimit = false
              return route.fulfill({ status: 429, json: { error: 'Too many PIN attempts. Try again in 1 minutes.' } })
            }
            if (pin !== '1234') return route.fulfill({ status: 401, json: { error: 'Incorrect PIN. Please try again.' } })
            locked = false
          }
          const now = await page.evaluate(() => Date.now())
          return route.fulfill({ json: { state: locked ? 'locked' : 'unlocked', serverNow: new Date(now).toISOString(), unlockedUntil: new Date(now + 300000).toISOString(), fullAuthUntil: new Date(now + 86400000).toISOString(), pinRequiredBy: new Date(now + 86400000).toISOString() } })
        }
        if (url.pathname === '/api/pin-status') return route.fulfill({ json: { hasPin: true, resetRequired: false } })
        if (url.pathname.startsWith('/api/')) return route.fulfill({ json: {} })
        return route.continue()
      }
      if (url.origin !== new URL(source).origin) return route.abort()
      let data = []
      if (name === 'user') data = user
      if (name === 'token') data = session
      if (name === 'users') data = { ...user, full_name: 'Synthetic Owner', organization_id: org, role: 'owner', status: 'active' }
      if (name === 'current_organization_id') data = org
      if (name === 'subscription_access') data = { canWrite: false, canFinishSession: true, managed: true, serverNow: new Date().toISOString() }
      if (name.startsWith('can_')) data = true
      if (name === 'organization_terminology') data = {}
      return route.fulfill({ json: data })
    })
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    page.on('pageerror', e => errors.push(e.message))
    await context.addInitScript(value => localStorage.setItem('sb-workflow-test-auth-token', JSON.stringify(value)), session)
    await page.goto(base + '/profile')
    await page.getByRole('heading', { name: 'Set or change password', exact: true }).waitFor()
    await new Promise(resolve => setTimeout(resolve, 200))
    await page.clock.install()
    const field = page.getByLabel('New password', { exact: true })
    await field.fill('synthetic unsaved password')
    for (let i = 0; i < 4; i++) {
      await page.clock.runFor(60000)
      await new Promise(resolve => setTimeout(resolve, 150))
      await field.press('End')
      await new Promise(resolve => setTimeout(resolve, 150))
    }
    assert.ok(calls.filter(x => x === 'activity').length <= 4)
    assert.ok(calls.includes('activity'))
    await page.getByRole('button', { name: 'Lock', exact: true }).click()
    const keypad = page.getByRole('group', { name: 'Four-digit PIN keypad' })
    const digit = value => keypad.getByRole('button', { name: value, exact: true })
    const tapPin = async value => { for (const key of value) await digit(key).tap() }
    await keypad.waitFor()
    assert.equal(await page.locator('#unlock-pin').count(), 0, 'no native keyboard field on a phone')
    assert.equal(await page.getByRole('button', { name: 'Unlock', exact: true }).count(), 0)
    await page.setViewportSize({ width: 320, height: 568 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320)
    await tapPin('129')
    await keypad.getByText('3 of 4 digits entered').waitFor()
    assert.deepEqual(unlockAttempts, [], 'partial PIN never reaches the verifier')
    await keypad.getByRole('button', { name: 'Delete last digit' }).tap()
    await keypad.getByText('2 of 4 digits entered').waitFor()
    await tapPin('90')
    await keypad.getByText('Checking…').waitFor()
    await digit('5').dispatchEvent('click')
    await digit('6').dispatchEvent('click')
    await page.getByRole('alert').getByText('Incorrect PIN. Please try again.').waitFor()
    assert.deepEqual(unlockAttempts, ['1290'], 'one request for a complete attempt; extra taps are ignored')
    assert.equal(await keypad.getByRole('button', { name: 'Delete last digit' }).getAttribute('aria-disabled'), 'true')
    forceRateLimit = true
    await tapPin('1234')
    await page.getByRole('alert').getByText(/Too many PIN attempts/).waitFor()
    assert.deepEqual(unlockAttempts, ['1290', '1234'], 'the phone shows the verifier’s rate-limit response')
    await page.setViewportSize({ width: 844, height: 390 })
    await keypad.waitFor()
    await tapPin('1234')
    await field.waitFor()
    assert.equal(await field.inputValue(), 'synthetic unsaved password')
    await new Promise(resolve => setTimeout(resolve, 200))
    await page.clock.runFor(300000)
    await keypad.waitFor()
    const dir = process.env.TEST_EVIDENCE_DIR || path.join(__dirname, '../work/heartbeat-browser')
    fs.mkdirSync(dir, { recursive: true })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.screenshot({ path: path.join(dir, 'pin-lock-mobile.png'), fullPage: true })

    // A larger touchscreen uses the same typed/paste-friendly keyboard form as a desktop.
    await page.setViewportSize({ width: 1280, height: 900 })
    const desktopPin = page.getByLabel('Four-digit PIN', { exact: true })
    await desktopPin.waitFor()
    assert.equal(await keypad.count(), 0)
    await desktopPin.fill('4321')
    await page.getByRole('button', { name: 'Checking…', exact: true }).waitFor()
    await desktopPin.press('Enter')
    await page.getByRole('alert').getByText('Incorrect PIN. Please try again.').waitFor()
    assert.equal(await desktopPin.inputValue(), '', 'the failed PIN is cleared for retry')
    assert.deepEqual(unlockAttempts, ['1290', '1234', '1234', '4321'], 'an inserted PIN and Enter send just one attempt')
    await desktopPin.pressSequentially('123')
    assert.equal(await desktopPin.inputValue(), '123')
    assert.equal(unlockAttempts.length, 4, 'partial desktop PIN is not submitted')
    await desktopPin.press('4')
    await field.waitFor()
    assert.equal(await field.inputValue(), 'synthetic unsaved password')
    assert.deepEqual(unlockAttempts, ['1290', '1234', '1234', '4321', '1234'], 'the fourth typed digit submits without Enter')
    assert.deepEqual(errors, [])
    console.log(JSON.stringify({ passed: true, browser: engine.name(), calls }))
  } finally { await browser.close() }
})().catch(error => { console.error(error); process.exitCode = 1 })
