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
        await page.goto(base + "/demo")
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
        await page.emulateMedia({ media: "print" })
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
