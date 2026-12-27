/* eslint-disable @typescript-eslint/no-require-imports -- Node test runner. */
const test = require('node:test')
const assert = require('node:assert/strict')
const { isDeepFocusToken, deepFocusHref, taskFocusToken, parseTaskDate, workspacePage, mealFocusToken } = require('./helpers/load-ts.cjs')('lib/deep-focus.ts')

test('focus is opt-in, preserves scoped route parameters and rejects selector-like tokens', () => {
  assert.equal(deepFocusHref('/sessions?client=a&group=1', 'schedule-form'), '/sessions?client=a&group=1&focus=schedule-form')
  assert.equal(deepFocusHref('/tasks?date=2026-12-05&focus=stale', 'task-list'), '/tasks?date=2026-12-05&focus=task-list')
  assert.equal(deepFocusHref('//example.invalid', 'task-list'), '//example.invalid')
  assert.equal(deepFocusHref('/tasks', 'task"]'), '/tasks')
  assert.equal(isDeepFocusToken('task-' + 'a'.repeat(80)), false)
})

test('only a canonical calendar date and concrete task id become identifiers', () => {
  assert.equal(taskFocusToken('16FEBF6D-4926-4BC0-B9D5-B3F62012B90E'), 'task-16febf6d-4926-4bc0-b9d5-b3f62012b90e')
  assert.equal(taskFocusToken('task-list'), null)
  assert.equal(parseTaskDate('2024-02-29'), '2024-02-29')
  assert.equal(parseTaskDate('2025-02-29'), '')
  assert.equal(parseTaskDate('2026-12-05T00:00:00Z'), '')
})

test('source links accept bounded numeric pages and UUID meal focus tokens',()=>{
  assert.equal(workspacePage('2'),2)
  assert.equal(workspacePage('100000'),100000)
  for(const invalid of ['100001','-1','1e2','x','01',null])assert.equal(workspacePage(invalid),0)
  assert.equal(mealFocusToken('00000000-0000-4000-8000-000000000001'),'meal-00000000-0000-4000-8000-000000000001')
  assert.equal(mealFocusToken('javascript:alert()'),null)
})
