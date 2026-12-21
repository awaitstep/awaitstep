import { describe, expect, it } from 'vitest'
import { wrapModuleCalls } from '@awaitstep/codegen'

describe('wrapModuleCalls', () => {
  it('wraps a module call that would outgrow the line once indented, keeping the call whole', () => {
    const long =
      'const SomeLongResultName = await flow.step("a-long-step-id", (ctx) => $SomeLongResultName(stepArgs({ env, event, inputs: { producer }, ctx })));'
    expect(wrapModuleCalls(long, 2)).toBe(
      'const SomeLongResultName = await flow.step("a-long-step-id", (ctx) =>\n  $SomeLongResultName(stepArgs({ env, event, inputs: { producer }, ctx })),\n);',
    )
  })

  it('leaves a call that fits on one line, and counts the indentation it will get', () => {
    const line = 'await flow.step("t", (ctx) => $t(stepArgs({ env, event, inputs: {}, ctx })));'
    expect(wrapModuleCalls(line, 2)).toBe(line)
    // The same line, indented deeper than the width allows, wraps.
    expect(wrapModuleCalls(line, 40)).toBe(
      'await flow.step("t", (ctx) =>\n  $t(stepArgs({ env, event, inputs: {}, ctx })),\n);',
    )
  })

  it('leaves a huge line of inline code alone, at once', () => {
    const huge = `await flow.step("x"${', () => $a({ env, inputs: { '.repeat(40_000)}`
    const started = performance.now()
    expect(wrapModuleCalls(huge, 2)).toBe(huge)
    expect(performance.now() - started).toBeLessThan(100)
  })

  it('wraps a custom node module call the same way', () => {
    const long =
      '  await flow.step("Post webhook (hook)", { retries: { limit: 3, delay: "5 seconds" } }, () => $Post_webhook({ env, inputs: { Fetch_data } }));'
    expect(wrapModuleCalls(long, 4)).toBe(
      '  await flow.step("Post webhook (hook)", { retries: { limit: 3, delay: "5 seconds" } }, () =>\n    $Post_webhook({ env, inputs: { Fetch_data } }),\n  );',
    )
  })
})
