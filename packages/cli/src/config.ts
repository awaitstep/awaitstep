import { z } from 'zod'

/** The file a project keeps at its root: which instance, which registry, which folder. */
export const CONFIG_FILE = 'awaitstep.config.json'

const address = z.url({ protocol: /^https?$/ }).transform((value) => value.replace(/\/+$/, ''))

const configSchema = z.strictObject({
  /** The AwaitStep instance fetch, pull and push talk to. */
  instance: address,
  /** Where nodes are installed from; the instance's own registry when absent. */
  registry: address.optional(),
  /** The folder the workflows are kept in, from the config file's own folder. */
  dir: z
    .string()
    .min(1)
    .refine((dir) => !dir.startsWith('/') && !dir.split(/[\\/]/).includes('..'), {
      message: 'must be a folder inside the project',
    })
    .default('awaitstep'),
})

export type CliConfig = z.infer<typeof configSchema>

/** Reads a config file's text, or says what is wrong with it in one line per problem. */
export function parseConfig(text: string): { config: CliConfig } | { problems: string[] } {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return { problems: [`${CONFIG_FILE} is not valid JSON`] }
  }
  const parsed = configSchema.safeParse(json)
  if (parsed.success) return { config: parsed.data }
  return {
    problems: parsed.error.issues.map(
      (issue) => `${CONFIG_FILE}: ${issue.path.join('.') || 'the file'} ${issue.message}`,
    ),
  }
}
