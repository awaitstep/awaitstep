import { DOCS_URL } from '../site'
import type { ProductPageCopy } from './page'

export const API: ProductPageCopy = {
  path: '/product/api',
  name: 'API and agents',
  menuLine: 'Scoped keys, a REST API and agent apps',
  title: 'Workflow REST API, MCP and agent skills | AwaitStep',
  description:
    'Build and run workflows from anywhere: start runs over a REST API with scoped, expiring keys, and let your agent app build over MCP with the AwaitStep skills.',
  heading: 'Build & run\nfrom anywhere.',
  line: 'Your agent app builds over MCP, and your own code starts runs with a scoped key.',
  tour: {
    title: 'A key that reaches only what it needs.',
    beats: [
      {
        key: 'apiNewKey',
        title: 'Make a key',
        alt: 'The Create an API key dialog: a name, an expiry, where it works, and a grid of permissions per resource.',
        caption: 'Where it works, what it may do, and when it expires.',
      },
      {
        key: 'apiKeys',
        title: 'Pick its reach',
        alt: 'The organization API keys page: what organization, project and workspace keys can each reach, and the list of keys.',
        caption: 'Three levels of key, and what each one reaches.',
      },
    ],
  },
  topics: [
    {
      id: 'rest',
      name: 'REST API',
      claim: 'Start a run with one request.',
      body: 'POST to the run address on the workflow’s overview with a key that may run it. The body is the run’s input, and the run shows in Runs like any other. The same address sends an event to a run that is waiting. Your install serves it at /api/run/<workflow-id> on its own address.',
      code: {
        label: 'Start a run',
        lang: 'sh',
        text: `curl -X POST https://run.awaitstep.dev/run/<workflow-id> \\
  -H "Authorization: Bearer ask_..." \\
  -H "content-type: application/json" \\
  -d '{"instanceId":"order-42","email":"ama@example.com"}'`,
      },
    },
    {
      id: 'keys',
      name: 'API keys',
      claim: 'Keys that reach only what they need.',
      body: 'Every key has a level and a permission grid.',
      points: [
        {
          title: 'Scope',
          body: 'An organization, a project, one workspace, or a set of workspaces.',
        },
        { title: 'Permissions', body: 'Read, write, delete, deploy and run, per resource.' },
        {
          title: 'Expiry',
          body: 'From an hour to 30 days, a date you pick, or never. You get a notice a week and a day before it ends.',
        },
        { title: 'Shown once', body: 'The key is shown when you create it, and never again.' },
      ],
    },
    {
      id: 'mcp',
      name: 'MCP',
      claim: 'Connect your agent app.',
      body: 'Add AwaitStep as an MCP server and sign in. You choose where it works and what it may do, and it reads the AwaitStep skills over the connection. It asks you before each deploy, take-down or delete. Your install serves it at /api/mcp on its own address.',
      code: {
        label: 'Connect Claude Code',
        lang: 'sh',
        text: 'claude mcp add --transport http awaitstep https://awaitstep.example.com/api/mcp',
      },
    },
    {
      id: 'skills',
      name: 'Agent skills',
      claim: 'A skill pack for coding agents.',
      body: 'Seven skills teach your agent how AwaitStep workflows, functions, modules, custom nodes, the canvas and the Code view work. It saves with preconditions, never edits generated files, and leaves deploys, deletes and secrets to you.',
      code: {
        label: 'Install the skills',
        lang: 'sh',
        text: 'npx skills add awaitstep/awaitstep',
      },
    },
  ],
  docs: [
    { label: 'Agents', href: `${DOCS_URL}/agents/` },
    { label: 'Connect an agent app', href: `${DOCS_URL}/agents/connect` },
    { label: 'REST API', href: `${DOCS_URL}/api/rest` },
    { label: 'Triggers', href: `${DOCS_URL}/api/triggers` },
    { label: 'Triggering workflows', href: `${DOCS_URL}/building-workflows/triggering` },
    { label: 'Project files API', href: `${DOCS_URL}/api/project-files` },
  ],
  faq: [
    {
      q: 'Which coding agents work with the skill pack?',
      a: 'Claude Code, Cursor, Codex, or any client that reads SKILL.md files.',
    },
    {
      q: 'Can an agent deploy on its own?',
      a: 'Only within what you approved when you connected it, and agent apps ask you before each deploy, take-down or delete.',
    },
    {
      q: 'How do I start a workflow from my app?',
      a: 'POST to the run address on the workflow’s overview, with an API key that may run it. Each call shows in Runs.',
    },
  ],
  closing: 'Describe the job. Let your agent build it.',
}
