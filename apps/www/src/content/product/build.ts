import { BUILTIN_NODE_COUNT, INTEGRATION_COUNT } from '../integrations'
import { DOCS_URL } from '../site'
import type { ProductPageCopy } from './page'

export const BUILD: ProductPageCopy = {
  path: '/product/build',
  name: 'Build',
  menuLine: 'Design it on a canvas or write it in TypeScript',
  title: 'Visual workflow builder with TypeScript code | AwaitStep',
  description: `Design durable workflows on a canvas and write TypeScript where you need it: branches, waits, loops, ${BUILTIN_NODE_COUNT} built-in nodes and ${INTEGRATION_COUNT} integrations, one typed editor.`,
  heading: 'Canvas or code.\nSame workflow.',
  line: 'Add steps, branches and waits on the canvas, or open any step as the TypeScript module it runs.',
  tour: {
    title: 'From a sketch to typed code.',
    beats: [
      {
        key: 'canvas',
        title: 'Design it',
        alt: 'The AwaitStep canvas: an abandoned-cart workflow that reads the cart, waits two hours for a purchase event, and either records the purchase or sends a reminder email.',
        caption: 'A workflow on the canvas, with the Add node list open.',
      },
      {
        key: 'canvasNode',
        title: 'Set it up',
        alt: 'A Wait for Event node with its settings open beside it: the event type and a two hour timeout.',
        caption: 'Every setting sits next to its node.',
      },
      {
        key: 'codeStep',
        title: 'Write a step',
        alt: 'The AwaitStep Code view: the project files on the left, a step module open in the editor, and the canvas preview on the right with that step highlighted.',
        caption: 'A step’s module in the editor; the canvas marks the step.',
      },
      {
        key: 'code',
        title: 'Read the workflow',
        alt: 'The Code view with the generated workflow file open and the same workflow drawn as a canvas preview beside it.',
        caption: 'The workflow file and its canvas, side by side.',
      },
    ],
  },
  topics: [
    {
      id: 'canvas',
      name: 'Canvas',
      claim: 'Design the workflow from durable steps.',
      body: `Connect steps on a canvas. Each one is a durable step that retries on its own. ${BUILTIN_NODE_COUNT} built-in nodes and ${INTEGRATION_COUNT} integrations cover what a long-running process needs.`,
      points: [
        { title: 'Steps', body: 'Your own code, run as a durable step that retries on failure.' },
        {
          title: 'Sleep and Sleep Until',
          body: 'Pause for seconds or up to a year, or until a set date and time.',
        },
        {
          title: 'Wait for Event',
          body: 'Hold until an event arrives, with its own path for the timeout.',
        },
        {
          title: 'Branch and Parallel',
          body: 'Pick a path, or run paths side by side.',
        },
        {
          title: 'Loop and Try / catch',
          body: 'Repeat over items or a count, and catch what fails.',
        },
        {
          title: 'Integrations',
          body: 'Slack, Stripe, OpenAI, Notion, Shopify and more, pinned to a version.',
        },
      ],
      parts: [
        {
          id: 'settings',
          title: 'Every setting next to the node.',
          body: 'Open a node to edit its fields, its retries and its timeout. Expressions such as {{step_name.field}} are checked as you type, so a broken one never reaches a deploy.',
        },
        {
          id: 'joins',
          title: 'Connect from any side.',
          body: 'Join nodes on any side, and add the next node from the + on a free side. A step after a branch or a wait runs on every path, and a path that skips straight to a shared step is caught before you save.',
        },
      ],
    },
    {
      id: 'assistant',
      name: 'AI assistant',
      claim: 'Tell Steppy, AwaitStep’s assistant, what should happen, and it builds the workflow.',
      body: 'Its chat opens on the canvas and in the Code view, and it runs on a model you connect. Prefer your terminal? Connect Claude Code over MCP.',
      shot: {
        key: 'steppy',
        title: 'AI assistant',
        alt: 'The AwaitStep canvas with a payment reminder of four nodes, each marked New, beside the chat with Steppy that built it.',
        caption: 'One message in the chat, and the workflow it became.',
      },
      points: [
        { title: 'Watch it build', body: 'The workflow appears on the canvas while Steppy works.' },
        {
          title: 'Point at things',
          body: 'Type @ for a workflow, function or module, and # for a node.',
        },
        {
          title: 'Keep or discard',
          body: 'In a workflow that already has nodes, you decide on each change before it is saved.',
        },
        {
          title: 'Test first',
          body: 'A test deploys nothing, but its calls to other services are real.',
        },
        { title: 'Your rights', body: 'Steppy can only open and change what you can.' },
        {
          title: 'Your model',
          body: 'Use an API key from Anthropic, OpenAI, Google Gemini, DeepSeek or another OpenAI-compatible service.',
        },
      ],
    },
    {
      id: 'code',
      name: 'Code view',
      claim: 'Every step is a TypeScript module.',
      body: 'Open the Code view on any workflow. A step is a default-exported async function named after the step; earlier steps arrive as inputs, so data flows from step to step without glue code.',
      code: {
        label: 'steps/purchased.ts',
        lang: 'ts',
        text: `export default async function purchased({ env, event, inputs }) {
  const { read_cart } = inputs
  return { status: 'purchased', cartId: read_cart.cartId }
}`,
      },
      parts: [
        {
          id: 'sync',
          title: 'Canvas and code follow each other.',
          body: 'Open a file and its step lights up in the graph. Click a step to open its file, its settings and its last run. Add or remove steps from Code, inside any branch, loop or wait.',
        },
        {
          id: 'editor',
          title: 'A real editor, in the browser.',
          body: 'The editor knows your types, your environment and each step’s event.',
          points: [
            {
              title: 'Imports',
              body: 'Project files through #app, published Library modules through #modules, and npm packages from package.json.',
            },
            { title: 'Search', body: 'Find text in every file, unsaved changes included.' },
            {
              title: 'Review changes',
              body: 'See every unsaved file next to its saved version before you save.',
            },
            {
              title: 'Safe saves',
              body: 'Unsaved edits survive a reload, and Save holds back files with type errors.',
            },
          ],
        },
        {
          id: 'test',
          title: 'Test while you write.',
          body: 'Press Option+Enter (Alt+Enter) to run what you are editing. A step is tried right away; a whole workflow runs in a test session that shows each step, its retries and its output as it happens.',
        },
        {
          id: 'handlers',
          title: 'Your own handlers.',
          body: 'HTTP, queue and schedule handlers are files you own, so your own checks run before a workflow starts.',
        },
      ],
    },
    {
      id: 'library',
      name: 'Library',
      claim: 'Reuse your own nodes and scripts.',
      body: 'Publish modules and custom nodes to your Library as versions. Published nodes show up in the Add node list next to the built-ins, and the Marketplace opens right over the canvas.',
      shot: {
        key: 'library',
        title: 'Library',
        alt: 'The Library page: a custom node and a module owned by the workspace, with their versions and how many workflows use them.',
        caption: 'Library: what a workspace owns, and what its project shares.',
      },
    },
    {
      id: 'templates',
      name: 'Templates',
      claim: 'Start from a template.',
      body: '16 starting points for common jobs: failed payments, trials, onboarding, invites, account deletion, incoming webhooks and more. Each one is a short skeleton you finish with your own steps.',
      shot: {
        key: 'templates',
        title: 'Templates',
        alt: 'The New workflow dialog: start from scratch, or pick a template from Billing, Onboarding, Accounts and data, Integrations and ops, and Commerce, such as Failed payment recovery and Trial ending.',
        caption: 'A new workflow: start from scratch, or from a template.',
      },
    },
  ],
  docs: [
    { label: 'The canvas and the Code view', href: `${DOCS_URL}/concepts/canvas` },
    { label: 'Assistant', href: `${DOCS_URL}/agents/assistant` },
    { label: 'Built-in nodes', href: `${DOCS_URL}/nodes/built-in` },
    { label: 'Branching', href: `${DOCS_URL}/building-workflows/branching` },
    { label: 'Sleeping and waiting', href: `${DOCS_URL}/building-workflows/sleeping` },
    { label: 'Expressions', href: `${DOCS_URL}/building-workflows/expressions` },
    { label: 'Error handling', href: `${DOCS_URL}/building-workflows/error-handling` },
    { label: 'Custom routes', href: `${DOCS_URL}/building-workflows/custom-routes` },
    { label: 'Custom nodes', href: `${DOCS_URL}/nodes/custom-nodes` },
  ],
  faq: [
    {
      q: 'Do I have to write code to use the canvas?',
      a: 'No. Built-in nodes and integrations need only their fields. Open the code when a step needs your own logic.',
    },
    {
      q: 'Can AI build a workflow for me?',
      a: 'Yes. Ask Steppy, the assistant in the app, or connect Claude Code over MCP. You can open and change what they build on the canvas.',
    },
    {
      q: 'Is the canvas the same workflow as the code?',
      a: 'Yes. The canvas and the Code view edit the same steps, so a change in one shows in the other.',
    },
    {
      q: 'Which language are workflows written in?',
      a: 'TypeScript. Each step is a module with a default-exported async function.',
    },
    {
      q: 'Can I use npm packages?',
      a: 'Yes. Add them to the project’s package.json and import them in any step; their types load in the editor.',
    },
    {
      q: 'Can I edit the generated files?',
      a: 'No. Generated files are read-only and rebuilt from your steps and the canvas. Put your code in project files instead.',
    },
    {
      q: 'How long can a workflow wait?',
      a: 'A sleep or a wait for an event can last up to a year.',
    },
  ],
  closing: 'Design it once. Let it run for a year.',
}
