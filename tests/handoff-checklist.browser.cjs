/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS browser runner. */
const assert = require("node:assert/strict")
const { chromium } = require("playwright")
const base = process.env.TEST_BASE_URL || "http://127.0.0.1:3047"
const path = "/resources/daycare-shift-handoff-checklist"
const title = "Daycare shift handoff checklist"

;(async () => {
  const browser = await chromium.launch({ executablePath: process.env.TEST_CHROMIUM_EXECUTABLE || undefined })
  try {
    for (const [width, height] of [[320, 568], [390, 844], [768, 1024], [1440, 900]]) {
      const context = await browser.newContext({ viewport: { width, height } })
      try {
        const page = await context.newPage()
        await page.goto(base)
        const heroLink = page.getByRole("link", { name: "Get the free daycare shift handoff checklist" })
        assert.equal(await heroLink.getAttribute("href"), path)
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
        const startLink = page.getByRole("link", { name: "Start free" }).first()
        const demoLink = page.getByRole("link", { name: "Explore demo" })
        assert.equal(await startLink.getAttribute("href"), "/onboarding-owner")
        assert.equal(await demoLink.getAttribute("href"), "/demo")
        assert.equal(await demoLink.getAttribute("target"), "_blank")
        assert.match(await demoLink.getAttribute("rel"), /noopener/)
        for (const link of [startLink, demoLink, page.getByRole("link", { name: "Sign in" })]) {
          const box = await link.boundingBox()
          assert.ok(box && box.y >= 0 && box.y + box.height < height, `CTA above fold on ${width}`)
        }
        await page.getByRole("heading", { name: "Less paperwork. More time for the children." }).waitFor()
        const story = page.locator(".workflow-preview")
        assert.equal(await story.getByText("Fictional example", { exact: true }).isVisible(), true)
        assert.equal(await story.locator(".story-step").count(), 3)
        assert.equal(await story.getByText("Director assigns a task").isVisible(), true)
        assert.equal(await story.getByText("Teacher completes the task").isVisible(), true)
        assert.equal(await story.getByText("Jamie Example, 11:42 AM", { exact: false }).isVisible(), true)
        assert.equal(await story.getByText("Sends handoff cue", { exact: false }).isVisible(), true)
        assert.equal(await story.getByText("To Alex Example", { exact: false }).isVisible(), true)
        assert.equal(await story.getByText("Next teacher receives a handoff").isVisible(), true)
        assert.equal(await story.getByText("Awaiting acknowledgment", { exact: true }).isVisible(), true)
        assert.equal(await story.getByText("A classroom handoff is waiting for you.", { exact: true }).isVisible(), true)
        assert.equal(await story.getByText("Review outstanding tasks", { exact: false }).isVisible(), true)
        assert.equal(await story.getByText("Acknowledge receipt", { exact: false }).isVisible(), true)
        assert.equal(await story.getByText("Acknowledgment records receipt only, not task completion.", { exact: false }).isVisible(), true)
        assert.equal(await story.locator("a, button, input, select").count(), 0)
        assert.deepEqual(await story.locator(".story-step").evaluateAll(nodes =>
          nodes.map(node => getComputedStyle(node).animationName)), ["story-arrive", "story-arrive", "story-arrive"])
        await page.emulateMedia({ reducedMotion: "reduce" })
        assert.deepEqual(await story.locator(".story-step").evaluateAll(nodes =>
          nodes.map(node => getComputedStyle(node).animationName)), ["none", "none", "none"])
        // Small status labels must remain readable on their solid surfaces.
        const ratios = await story.locator(".status-chip, .sample-label").evaluateAll(nodes => {
          const lum = color => color.match(/[\d.]+/g).slice(0, 3).map(Number).map(value => {
            const v = value / 255
            return v <= .04045 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4)
          }).reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0)
          return nodes.map(node => {
            const style = getComputedStyle(node)
            const fg = lum(style.color), bg = lum(style.backgroundColor)
            return (Math.max(fg, bg) + .05) / (Math.min(fg, bg) + .05)
          })
        })
        assert.ok(ratios.every(ratio => ratio >= 4.5), `Status contrast at ${width}: ${ratios}`)
        await page.emulateMedia({ reducedMotion: "no-preference" })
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
    const noJs = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } })
    try {
      const page = await noJs.newPage()
      await page.goto(base)
      assert.equal(await page.getByRole("heading", { name: "Less paperwork. More time for the children." }).isVisible(), true)
      assert.equal(await page.getByRole("link", { name: "Start free" }).first().getAttribute("href"), "/onboarding-owner")
      assert.equal(await page.getByRole("link", { name: "Explore demo" }).getAttribute("href"), "/demo")
      assert.equal(await page.locator(".workflow-preview .story-step").count(), 3)
      assert.equal(await page.getByText("A classroom handoff is waiting for you.", { exact: true }).isVisible(), true)
      assert.equal(await page.getByText("Acknowledgment records receipt only, not task completion.", { exact: false }).isVisible(), true)
      assert.equal(await page.getByRole("link", { name: "Get the free daycare shift handoff checklist" }).getAttribute("href"), path)
    } finally { await noJs.close() }
    console.log("Public splash and handoff checklist passed at 320, 390, 768 and 1440 pixels, including reduced motion, no JavaScript, print and contrast.")
  } finally {
    await browser.close()
  }
})().catch((error) => { console.error(error); process.exitCode = 1 })
