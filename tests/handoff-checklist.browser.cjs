/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS browser runner. */
const assert = require("node:assert/strict")
const { chromium } = require("playwright")
const base = process.env.TEST_BASE_URL || "http://127.0.0.1:3047"
const path = "/resources/daycare-shift-handoff-checklist"
const title = "Daycare shift handoff checklist"

;(async () => {
  const browser = await chromium.launch({ executablePath: process.env.TEST_CHROMIUM_EXECUTABLE || undefined })
  try {
    for (const width of [320, 390, 1440]) {
      const context = await browser.newContext({ viewport: { width, height: 900 } })
      try {
        const page = await context.newPage()
        await page.goto(base)
        const heroLink = page.getByRole("link", { name: "Get the free daycare shift handoff checklist" })
        assert.equal(await heroLink.getAttribute("href"), path)
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
        if (width === 390) {
          const start = await page.getByRole("link", { name: "Start free" }).first().boundingBox()
          const see = await page.getByRole("link", { name: "See the demo" }).boundingBox()
          const sign = await page.getByRole("link", { name: "Sign in" }).boundingBox()
          for (const box of [start, see, sign]) assert.ok(box && box.y + box.height < 844)
        }
        await heroLink.click()
        await page.waitForURL(base + path)
        await page.getByRole("heading", { name: title, exact: true }).waitFor()
        await page.goto(base + "/demo")
        assert.equal(await page.getByRole("link", { name: "Try the daycare demo (no signup)" }).getAttribute("href"), "https://demo.rejoyceapp.com/")
        const checklistLink = page.getByRole("link", { name: "Get the free daycare shift handoff checklist" })
        assert.equal(await checklistLink.getAttribute("href"), path)
        await checklistLink.click()
        await page.waitForURL(base + path)
        await page.getByRole("heading", { name: title, exact: true }).waitFor()
        assert.equal(await page.getByText("Sign in to continue", { exact: true }).count(), 0)
        assert.equal(await page.locator('link[rel="canonical"]').getAttribute("href"), "https://www.rejoyceapp.com" + path)
        assert.equal(await page.getByRole("heading", { name: "Printable classroom handoff", exact: true }).isVisible(), true)
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
        assert.equal(await page.getByRole("link", { name: "See a ReJoyce classroom workflow" }).getAttribute("href"), "/demo")
        const print = page.getByRole("button", { name: "Print or save checklist" })
        await page.evaluate(() => { window.print = () => { window.__checklistPrinted = true } })
        await print.click()
        assert.equal(await page.evaluate(() => window.__checklistPrinted), true)
        await page.emulateMedia({ media: "print" })
        assert.equal(await print.isVisible(), false)
        assert.equal(await page.getByRole("heading", { name: "Printable classroom handoff", exact: true }).isVisible(), true)
        assert.equal(await page.getByRole("link", { name: "See a ReJoyce classroom workflow" }).isVisible(), false)
      } finally {
        await context.close()
      }
    }
    console.log("Public handoff checklist passed at 320, 390 and 1440 pixels, including print.")
  } finally {
    await browser.close()
  }
})().catch((error) => { console.error(error); process.exitCode = 1 })
