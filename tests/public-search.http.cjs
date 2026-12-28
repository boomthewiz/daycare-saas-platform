/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS smoke runner. */
const http = require("node:http")
const assert = require("node:assert/strict")
const origin = new URL(process.env.TEST_BASE_URL || "http://127.0.0.1:3047")
const primary = "www.rejoyceapp.com"
const get = (path, host = primary) => new Promise((resolve, reject) => {
  const req = http.get(new URL(path, origin), { headers: { host }, timeout: 5000 }, response => {
    response.setEncoding("utf8")
    let body = ""
    response.on("data", chunk => { body += chunk })
    response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, body }))
    response.on("error", reject)
  })
  req.once("timeout", () => req.destroy(new Error(`Timed out reading ${path}`)))
  req.once("error", reject)
})

async function main() {
  const robots = await get("/robots.txt")
  assert.equal(robots.status, 200)
  assert.match(robots.body, /Sitemap: https:\/\/www\.rejoyceapp\.com\/sitemap\.xml/)
  const sitemap = await get("/sitemap.xml")
  assert.equal(sitemap.status, 200)
  const pages = [
    ["/", 'id="hero-title"'], ["/product", 'id="product-title"'],
    ["/demo", "Explore ReJoyce features and the free plan"], ["/demo/aba", "1. Example session"],
    ["/resources/daycare-shift-handoff-checklist", "Daycare shift handoff checklist"],
    ["/resources", "Free daycare director resources"],
    ["/resources/daycare-daily-operations-binder", "Daycare daily operations binder"],
    ["/resources/texas-daycare-inspection-readiness-checklist", "Texas daycare inspection readiness checklist"],
    ["/resources/daycare-teacher-training-checklist", "First-week daycare teacher training checklist"],
  ]
  assert.equal([...sitemap.body.matchAll(/<loc>/g)].length, pages.length)
  for (const [path, visible] of pages) {
    const response = await get(path)
    assert.equal(response.status, 200, path)
    assert.doesNotMatch(response.headers["x-robots-tag"] || "", /noindex/, path)
    assert.ok(response.body.includes(visible), visible)
    assert.ok(response.body.includes(`rel="canonical" href="https://${primary}${path}"`), `${path} canonical`)
    assert.ok(sitemap.body.includes(`<loc>https://${primary}${path}</loc>`), `${path} sitemap entry`)
  }
  const logo = await get("/icon-512.png")
  assert.equal(logo.status, 200)
  assert.match(logo.headers["content-type"], /image\/png/)
  assert.doesNotMatch(logo.headers["x-robots-tag"] || "", /noindex/)
  for (const path of ["/manifest.json", "/login", "/onboarding-owner", "/support", "/resources/workspace-help", "/resources/unknown", "/schedule/aba", "/marketing/demo.html"]) {
    assert.match((await get(path)).headers["x-robots-tag"], /noindex/, path)
  }
  const mobile = await get("/demo?ref=example", "m.rejoyceapp.com")
  assert.equal(mobile.status, 308)
  assert.equal(mobile.headers.location, `https://${primary}/demo?ref=example`)
  const raw = await get("/marketing/product.html")
  assert.equal(raw.status, 308)
  assert.equal(raw.headers.location, `https://${primary}/product`)
  for (const host of ["preview.vercel.app", "demo.rejoyceapp.com"]) {
    for (const [path] of pages) assert.match((await get(path, host)).headers["x-robots-tag"], /noindex/, `${host}${path}`)
    assert.match((await get("/icon-512.png", host)).headers["x-robots-tag"], /noindex/)
    assert.doesNotMatch((await get("/robots.txt", host)).body, /Sitemap:/)
    assert.equal((await get("/sitemap.xml", host)).status, 404)
  }
  assert.match((await get("/")).body, /Get the free daycare shift handoff checklist/)
  assert.match((await get("/")).body, /href="\/resources">Explore free daycare director resources/)
  const product = await get("/product")
  assert.match(product.body, /Does ReJoyce replace our parent communication app/)
  assert.match(product.body, /href="https:\/\/demo\.rejoyceapp\.com\/"/)
  const demo = await get("/demo")
  assert.match(demo.body, /Get the free daycare shift handoff checklist/)
  assert.match(demo.body, /Try the daycare demo \(no signup\)/)
  assert.match(demo.body, /href="https:\/\/demo\.rejoyceapp\.com\/"/)
  assert.match((await get("/resources/daycare-shift-handoff-checklist")).body, /Print or save checklist/)
  assert.match((await get("/demo/aba")).body, /2\. Example reviewed report/)
  console.log("Search discovery HTTP checks passed.")
}
main().catch(error => { console.error(error); process.exitCode = 1 })
