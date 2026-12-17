/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS test runner. */
const { test } = require("node:test")
const { readFileSync } = require("node:fs")
const { join } = require("node:path")
const assert = require("node:assert/strict")

const homepage = readFileSync(join(__dirname, "../public/marketing/index.html"), "utf8")

test("the splash keeps demo playback out of the homepage", () => {
  assert.match(homepage, /href="\/demo" target="_blank" rel="noopener noreferrer"/)
  assert.match(homepage, /demo opens in a new tab/i)
  assert.doesNotMatch(homepage, /<(iframe|dialog)\b|supademo/i)
  assert.doesNotMatch(homepage.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/g, ""), /<script\b/i)
})

test("the splash presents mobile entry points, current Free limits, and the ReJoyce icon", () => {
  assert.equal((homepage.match(/<h1\b/g) || []).length, 1)
  assert.match(homepage, /href="\/login">Sign in/)
  assert.match(homepage, /href="\/onboarding-owner">Start free/)
  assert.match(homepage, /One active classroom, up to 10 active children, and two staff accounts, including the owner\. No credit card required\./)
  assert.doesNotMatch(homepage, /one (active )?location/i)
  assert.match(homepage, /href="\/favicon\.ico\?v=rejoyce-sun"/)
})
