import nodePath from 'node:path'
import { z } from 'zod'

/** The file a project keeps at its root: which instance, which registry, which folder. */
export const CONFIG_FILE = 'awaitstep.config.json'

/** The address read as one, or null for text that isn't an address (said by the check before). */
const urlOf = (value: string) => (URL.canParse(value) ? new URL(value) : null)

/**
 * An address as the file may hold it. The file is committed, so it never
 * carries a name or password; and an address with a `?` or `#` part is a page
 * someone copied, not where an instance or registry answers.
 */
const address = z
  .url({ protocol: /^https?$/, error: 'must be an address that starts with https://' })
  .refine((value) => !urlOf(value)?.username && !urlOf(value)?.password, {
    message: 'must not contain a username or password, because this file is committed',
  })
  .refine((value) => !urlOf(value)?.search && !urlOf(value)?.hash, {
    message: 'must be the address alone, without a ? or # part',
  })
  .transform((value) => value.replace(/\/+$/, ''))

/** This computer's own addresses: the only ones a sign-in may travel to unencrypted. */
const isThisComputer = (hostname: string) =>
  hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]'

const configSchema = z.strictObject({
  /** The AwaitStep instance fetch, pull and push talk to. */
  instance: address.refine(
    (value) => {
      const url = new URL(value)
      return url.protocol === 'https:' || isThisComputer(url.hostname)
    },
    { message: 'must start with https:// (http:// works only for an instance on this computer)' },
  ),
  /** Where nodes are installed from; the instance's own registry when absent. */
  registry: address.optional(),
  /** The folder the workflows are kept in, from the config file's own folder. */
  dir: z
    .string()
    .min(1)
    .refine(
      (dir) =>
        !nodePath.posix.isAbsolute(dir) &&
        !nodePath.win32.isAbsolute(dir) &&
        !/^[a-z]:/i.test(dir) &&
        !dir.split(/[\\/]/).includes('..'),
      {
        message: 'must be a folder inside your repository',
      },
    )
    .default('awaitstep'),
  /**
   * The projects this repository works with, each as `organization/project`
   * by slug. Absent: every project the sign-in reaches.
   */
  projects: z
    .array(z.string().regex(/^[^/\\\s]+\/[^/\\\s]+$/, 'must look like organization/project'))
    .optional(),
})

export type CliConfig = z.infer<typeof configSchema>

/** Reads a config file's text, or says what is wrong with it in one line per problem. */
export function parseConfig(text: string): { config: CliConfig } | { problems: string[] } {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return { problems: [`${CONFIG_FILE} isn’t valid JSON`] }
  }
  const parsed = configSchema.safeParse(json)
  if (parsed.success) return { config: parsed.data }
  return {
    problems: parsed.error.issues.map(
      (issue) => `${CONFIG_FILE}: ${issue.path.join('.') || 'the file'} ${issue.message}`,
    ),
  }
}

/**
 * The workflows folder for a config found in `configDir`, or null when `dir`
 * leads out of it on this system (a drive letter, a root, `..`).
 */
export function workflowsRoot(
  configDir: string,
  dir: string,
  path: Pick<typeof nodePath, 'resolve' | 'relative' | 'isAbsolute'> = nodePath,
): string | null {
  const root = path.resolve(configDir, dir)
  const from = path.relative(configDir, root)
  if (from === '' || from.split(/[\\/]/)[0] === '..' || path.isAbsolute(from)) return null
  return root
}
