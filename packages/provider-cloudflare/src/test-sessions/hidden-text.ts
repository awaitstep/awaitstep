/** Text kept out of what a session shows, as the pieces of a `RegExp`: it also runs inside the container. */
export interface HiddenText {
  source: string
  flags: string
}

const SHOWN_INSTEAD = '[secret]'
/** A shorter password would blank out ordinary words; a secret has the same floor. */
const MIN_PASSWORD = 6

const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function decoded(text: string): string {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/** Longest first, so an address goes as a whole before its parts do. */
function anyOf(texts: Iterable<string>, flags: string): HiddenText[] {
  return [...new Set(texts)]
    .sort((a, b) => b.length - a.length)
    .map((text) => ({ source: literal(text), flags }))
}

function parsed(databases: Record<string, string> | undefined): URL[] {
  return Object.values(databases ?? {}).flatMap((address) =>
    URL.canParse(address) ? [new URL(address)] : [],
  )
}

/** The hosts of a session's test databases, which wrangler names when it can't reach one. */
export function hiddenHosts(databases: Record<string, string> | undefined): HiddenText[] {
  const urls = parsed(databases).filter(
    ({ hostname }) => !/^(localhost|127\..*|\[::1\])$/.test(hostname),
  )
  const isAddress = (hostname: string) => /[.:]/.test(hostname)
  return [
    ...anyOf(urls.map((url) => url.hostname).filter(isAddress), 'gi'),
    // One word (`db`, `postgres`) is hidden only where it is a host: anywhere else it is just a word.
    ...urls
      .map((url) => url.hostname)
      .filter((hostname) => !isAddress(hostname))
      .map((hostname) => ({
        source: `(?<=\\bhost\\s*[=:]\\s*)${literal(hostname)}\\b|\\b${literal(hostname)}(?=:\\d)`,
        flags: 'gi',
      })),
  ]
}

/** Everything of a session's test databases that its output leaves out: addresses, passwords, hosts. */
export function hiddenDatabases(databases: Record<string, string> | undefined): HiddenText[] {
  const urls = parsed(databases)
  const passwords = urls.flatMap(({ password }) => {
    const raw = decoded(password)
    return [password, raw, encodeURIComponent(raw)]
  })
  return [
    ...anyOf([...Object.values(databases ?? {}), ...urls.map((url) => url.href)], 'g'),
    ...anyOf(
      passwords.filter((password) => password.length >= MIN_PASSWORD),
      'g',
    ),
    ...hiddenHosts(databases),
  ]
}

export function hide(text: string, hidden: readonly HiddenText[]): string {
  return hidden.reduce(
    (out, { source, flags }) => out.replace(new RegExp(source, flags), SHOWN_INSTEAD),
    text,
  )
}

/** The file a container runs its worker through when the worker's output has something to hide. */
export const OUTPUT_FILTER_PATH = 'awaitstep-output.mjs'

/**
 * Runs the command it is given and passes its output on, line by line, without
 * what is hidden. The container keeps what a process prints and the runner
 * keeps nothing, so it has to be gone before it is printed. Lines with one of
 * `markers` pass as they are: the runner reads those, and the session's entry
 * already hid what they carry.
 */
export function outputFilterSource(
  hidden: readonly HiddenText[],
  markers: readonly string[],
): string {
  return `// Generated for an AwaitStep test session: not part of a deploy.
import { spawn } from "node:child_process";
const HIDDEN = ${JSON.stringify(hidden)}.map(({ source, flags }) => new RegExp(source, flags));
const MARKERS = ${JSON.stringify(markers)};
const MAX_PENDING = 65536;

function shown(line) {
  if (MARKERS.some((marker) => line.includes(marker))) return line;
  return HIDDEN.reduce((out, pattern) => out.replace(pattern, ${JSON.stringify(SHOWN_INSTEAD)}), line);
}

function pass(from, to) {
  let pending = "";
  from.setEncoding("utf8");
  from.on("data", (chunk) => {
    const lines = (pending + chunk).split("\\n");
    pending = lines.pop();
    if (pending.length > MAX_PENDING) {
      lines.push(pending);
      pending = "";
    }
    if (lines.length > 0) to.write(lines.map(shown).join("\\n") + "\\n");
  });
  from.on("end", () => {
    if (pending) to.write(shown(pending) + "\\n");
  });
}

const [command, ...args] = process.argv.slice(2);
const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
pass(child.stdout, process.stdout);
pass(child.stderr, process.stderr);
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => child.kill(signal));
child.on("error", (err) => {
  console.error("Could not start " + command + ": " + err.message);
  process.exitCode = 1;
});
child.on("close", (code) => {
  process.exitCode = code ?? 1;
});
`
}
