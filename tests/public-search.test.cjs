/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS test runner. */
const { test } = require("node:test")
const assert = require("node:assert/strict")
const { readFileSync } = require("node:fs")
const { join } = require("node:path")
const loadTs = require("./helpers/load-ts.cjs")
const { getPublicSearchPolicy: policy, publicSearchPaths } = loadTs("lib/public-search.ts")

test("allowlists exactly the public pages on the primary host", () => {
  assert.deepEqual(publicSearchPaths, ["/", "/product", "/demo", "/demo/aba", "/resources/daycare-shift-handoff-checklist"])
  for (const path of publicSearchPaths) {
    assert.deepEqual(policy("www.rejoyceapp.com", path), { allowIndex: true, serveSitemap: true, redirectPath: undefined })
    assert.equal(policy("m.rejoyceapp.com", path).redirectPath, path)
    assert.equal(policy("preview.vercel.app", path).allowIndex, false)
    assert.equal(policy("demo.rejoyceapp.com", path).allowIndex, false)
  }
  for (const path of ["/login", "/support", "/onboarding-owner", "/demo/unknown", "/schedule/aba", "/marketing/demo.html", "/api/account-password"]) {
    assert.equal(policy("www.rejoyceapp.com", path).allowIndex, false)
    assert.equal(policy("m.rejoyceapp.com", path).redirectPath, undefined)
  }
})

test("legacy marketing aliases redirect only on official production marketing hosts", () => {
  assert.equal(policy("www.rejoyceapp.com", "/marketing/index.html").redirectPath, "/")
  assert.equal(policy("m.rejoyceapp.com", "/marketing/product.html").redirectPath, "/product")
  assert.equal(policy("demo.rejoyceapp.com", "/marketing/index.html").redirectPath, undefined)
  assert.equal(policy("unknown.example", "/marketing/product.html").redirectPath, undefined)
  assert.equal(policy("demo.rejoyceapp.com", "/sitemap.xml").serveSitemap, false)
})

test("homepage signals the ReJoyce brand and canonical URL without executable JavaScript", () => {
  const html = readFileSync(join(__dirname, "../public/marketing/index.html"), "utf8")
  const json = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]
  assert.deepEqual(JSON.parse(json), { "@context": "https://schema.org", "@type": "WebSite", name: "ReJoyce", url: "https://www.rejoyceapp.com/" })
  assert.match(html, /rel="canonical" href="https:\/\/www\.rejoyceapp\.com\/"/)
})
