/* eslint-disable @typescript-eslint/no-require-imports -- Local PDF generation script. */
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const { mkdir } = require('node:fs/promises')
const path = require('node:path')
const base = process.env.TEST_BASE_URL || 'http://127.0.0.1:3047'
assert.ok(['localhost', '127.0.0.1'].includes(new URL(base).hostname), 'Generate from a local built application only')
const slugs = ['daycare-daily-operations-binder', 'texas-daycare-inspection-readiness-checklist', 'daycare-teacher-training-checklist']
const folder = path.join(__dirname, '..', 'public', 'resources', 'downloads')
;(async () => {
  const browser = await chromium.launch({ executablePath: process.env.TEST_CHROMIUM_EXECUTABLE || process.env.PLAYWRIGHT_EXECUTABLE_PATH || undefined })
  try {
    await mkdir(folder, { recursive: true })
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
    await context.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort())
    const page = await context.newPage()
    for (const slug of slugs) {
      const response = await page.goto(`${base}/resources/${slug}`)
      assert.equal(response.status(), 200)
      await page.getByRole('heading', { level: 1 }).waitFor()
      await page.emulateMedia({ media: 'print' })
      await page.pdf({ path: path.join(folder, `${slug}.pdf`), preferCSSPageSize: true, format: 'Letter', printBackground: false, displayHeaderFooter: false, tagged: true })
      await page.emulateMedia({ media: 'screen' })
      console.log(`Generated ${slug}.pdf`)
    }
  } finally { await browser.close() }
})().catch(err => { console.error(err); process.exitCode = 1 })
