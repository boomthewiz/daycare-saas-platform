/* eslint-disable @typescript-eslint/no-require-imports -- Local signed-out record-free browser checks. */
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const base = process.env.TEST_BASE_URL || 'http://127.0.0.1:3047'
assert.ok(['localhost', '127.0.0.1'].includes(new URL(base).hostname))
const resources = [
  { path: '/resources/daycare-daily-operations-binder', title: 'Daycare daily operations binder', sheets: ['opening-closing', 'daily-follow-up'], visual: ['tour-daily', 'tour-care'] },
  { path: '/resources/texas-daycare-inspection-readiness-checklist', title: 'Texas daycare inspection readiness checklist', sheets: ['inspection-worksheet'], visual: ['tour-care', 'classroom-handoff-walkthrough'] },
  { path: '/resources/daycare-teacher-training-checklist', title: 'First-week daycare teacher training checklist', sheets: ['training-worksheet'], visual: ['tour-daily', 'classroom-handoff-walkthrough'] },
]
;(async () => {
  const browser = await chromium.launch({ executablePath: process.env.TEST_CHROMIUM_EXECUTABLE || process.env.PLAYWRIGHT_EXECUTABLE_PATH || undefined })
  try {
    for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 844 }, { width: 768, height: 1024 }, { width: 1280, height: 900 }]) {
      const context = await browser.newContext({ viewport })
      const calls = [], errors = []
      await context.route('**/*', async route => {
        const url = new URL(route.request().url())
        if (url.origin !== base || url.pathname.startsWith('/api/')) { calls.push(`${url.origin}${url.pathname}`); return route.abort() }
        return route.continue()
      })
      try {
        const page = await context.newPage(); page.on('pageerror', err => errors.push(err.message))
        await page.goto(base + '/'); await page.getByRole('link', { name: 'Explore free daycare director resources' }).click()
        await page.waitForURL(base + '/resources')
        assert.equal(await page.getByRole('heading', { name: 'Free daycare director resources' }).isVisible(), true)
        assert.equal(await page.getByRole('link', { name: 'Open daycare shift handoff checklist' }).getAttribute('href'), '/resources/daycare-shift-handoff-checklist')
        assert.equal(await page.getByRole('link', { name: 'Try the daycare demo', exact: true }).getAttribute('href'), 'https://demo.rejoyceapp.com/')
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
        for (const resource of resources) {
          await page.getByRole('link', { name: 'Open ' + resource.title.toLowerCase() }).click()
          await page.waitForURL(base + resource.path)
          await page.getByRole('heading', { name: resource.title, level: 1, exact: true }).waitFor()
          assert.equal(await page.locator('link[rel="canonical"]').getAttribute('href'), 'https://www.rejoyceapp.com' + resource.path)
          assert.equal(await page.locator('main form, main input, main textarea').count(), 0)
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
          assert.equal(await page.getByRole('link', { name: 'Try the daycare demo (no signup)' }).getAttribute('href'), 'https://demo.rejoyceapp.com/')
          const download = page.getByRole('link', { name: 'Download PDF' })
          const pdfPath = resource.path.replace('/resources/', '/resources/downloads/') + '.pdf'
          assert.equal(await download.getAttribute('href'), pdfPath)
          assert.equal(await download.getAttribute('download'), '')
          if (viewport.width === 1280) {
            const response = await context.request.get(base + pdfPath)
            assert.equal(response.status(), 200);assert.match(response.headers()['content-type'], /application\/pdf/)
            assert.match(response.headers()['x-robots-tag'] || '', /noindex/)
            const pdf = await response.body();assert.equal(pdf.subarray(0, 4).toString(), '%PDF')
            assert.equal([...pdf.toString('latin1').matchAll(/\/Type\s*\/Page\b/g)].length, resource.sheets.length)
          }
          for (const anchor of resource.visual) assert.equal(await page.locator(`a[href="/demo#${anchor}"]`).count(), 1)
          if (resource.sheets.length === 2) {
            await page.getByRole('link', { name: 'Daily follow-up', exact: true }).click()
            assert.equal(new URL(page.url()).hash, '#daily-follow-up')
          }
          for (const id of resource.sheets) assert.equal(await page.locator('#' + id).isVisible(), true)
          await page.evaluate(() => { window.print = () => { window.__resourcePrinted = true } })
          const print = page.getByRole('button', { name: 'Print or save PDF' })
          await print.click(); assert.equal(await page.evaluate(() => window.__resourcePrinted), true)
          await page.emulateMedia({ media: 'print' }); assert.equal(await print.isVisible(), false)
          for (const id of resource.sheets) assert.equal(await page.locator('#' + id).isVisible(), true)
          assert.equal(await page.getByRole('link', { name: 'Try the daycare demo (no signup)' }).isVisible(), false)
          if (resource.path.includes('inspection')) assert.equal(await page.getByRole('heading', { name: 'Official sources to review' }).isVisible(), true)
          if (viewport.width === 1280) {
            const printPdf = await page.pdf({ preferCSSPageSize: true, format: 'Letter', printBackground: false })
            assert.equal([...printPdf.toString('latin1').matchAll(/\/Type\s*\/Page\b/g)].length, resource.sheets.length, 'Current printable page count')
          }
          await page.emulateMedia({ media: 'screen' })
          await page.getByRole('link', { name: 'All free resources', exact: true }).click(); await page.waitForURL(base + '/resources')
        }
        assert.deepEqual(calls, [], 'Public sheets never make API or external requests')
        assert.deepEqual(errors, [])
      } finally { await context.close() }
    }
    const noJS = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } })
    try {
      const page = await noJS.newPage(); await page.goto(base + '/resources')
      for (const resource of resources) {
        await page.getByRole('link', { name: 'Open ' + resource.title.toLowerCase() }).click()
        await page.waitForURL(base + resource.path)
        assert.equal(await page.getByRole('heading', { name: resource.title, level: 1 }).isVisible(), true)
        assert.equal(await page.getByText('Or use your browser’s Print command to save a PDF. No account is needed.').isVisible(), true)
        assert.equal(await page.getByRole('link', { name: 'Try the daycare demo (no signup)' }).getAttribute('href'), 'https://demo.rejoyceapp.com/')
        await page.getByRole('link', { name: 'All free resources', exact: true }).click()
      }
      for (const anchor of [...new Set(resources.flatMap(resource => resource.visual))]) {
        await page.goto(base + '/demo#' + anchor); assert.equal(await page.locator('#' + anchor).isVisible(), true)
      }
    } finally { await noJS.close() }
    console.log('Director resources: 4 responsive sizes; public navigation, printable sheets, no signup/API/external calls, no-JS links and exact demo anchors passed.')
  } finally { await browser.close() }
})().catch(err => { console.error(err); process.exitCode = 1 })
