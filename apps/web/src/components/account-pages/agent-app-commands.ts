import type { SelectOption } from '../ui/select'

/** An agent app the empty Connected apps page shows how to connect. */
interface AgentAppSetup {
  id: string
  label: string
  /** What the copy button names: "Copy the Codex command". */
  copyLabel: string
  /** One line to paste, for the AwaitStep MCP address `url`. */
  line: (url: string) => string
}

// Each from the app's own docs (Dec 2026). Codex signs in with a command of
// its own; the others open the browser on first use. An app whose current
// setup we couldn't confirm (Cursor) is under "Other apps": the address alone.
const AGENT_APPS: readonly AgentAppSetup[] = [
  {
    id: 'claude-code',
    label: 'Claude Code',
    copyLabel: 'Claude Code command',
    line: (url) => `claude mcp add --transport http awaitstep ${url}`,
  },
  {
    id: 'codex',
    label: 'Codex',
    copyLabel: 'Codex command',
    line: (url) => `codex mcp add awaitstep --url ${url} && codex mcp login awaitstep`,
  },
  {
    id: 'gemini',
    label: 'Gemini CLI',
    copyLabel: 'Gemini CLI command',
    line: (url) => `gemini mcp add --transport http awaitstep ${url}`,
  },
  {
    id: 'vscode',
    label: 'VS Code',
    copyLabel: 'VS Code command',
    line: (url) => `code --add-mcp '{"name":"awaitstep","type":"http","url":"${url}"}'`,
  },
  {
    id: 'other',
    label: 'Other apps',
    copyLabel: 'MCP address',
    line: (url) => url,
  },
]

export const DEFAULT_AGENT_APP = AGENT_APPS[0]!.id

export const AGENT_APP_OPTIONS: SelectOption[] = AGENT_APPS.map(({ id, label }) => ({
  value: id,
  label,
}))

/** The line to paste for app `id`, and what its copy button names. */
export function agentAppSetup(id: string, url: string): { line: string; copyLabel: string } {
  const app = AGENT_APPS.find((candidate) => candidate.id === id) ?? AGENT_APPS[0]!
  return { line: app.line(url), copyLabel: app.copyLabel }
}
