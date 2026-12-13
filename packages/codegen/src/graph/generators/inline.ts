/** The statement that notes where an inline node's code begins or ends. */
export const inlineMark = (label: string, what: 'start' | 'end') =>
  `flow.mark("${label}", "${what}");`

/**
 * A call made as the inline node `label`: not a step, so nothing of it is
 * kept or retried, but the run reports when it began and how it came out.
 */
export const inlineCall = (label: string, call: string) => `flow.inline("${label}", () => ${call})`
