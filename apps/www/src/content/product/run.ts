import { DOCS_URL } from '../site'
import type { ProductPageCopy } from './page'

export const RUN: ProductPageCopy = {
  path: '/product/run',
  name: 'Deploy and run',
  menuLine: 'Ship, roll back and see every step of every run',
  title: 'Deploy, run and monitor durable workflows | AwaitStep',
  description:
    'Deploy workflows to one or several Cloudflare accounts, roll back any version, and see every step of every run. Failed runs reach your inbox and email.',
  heading: 'Ship it. Then see every step of every run.',
  line: 'One page to deploy, a version for every deploy, and a page for every run: the path it took, what each step returned and the version that ran.',
  tour: {
    title: 'From deploy to every run.',
    beats: [
      {
        key: 'deploy',
        title: 'Check it',
        alt: 'The Deploy page: the Cloudflare account it goes to, each group of settings with its value, and what this deploy does before you confirm.',
        caption: 'The account, the settings, and what this deploy changes.',
      },
      {
        key: 'deployments',
        title: 'Track it',
        alt: 'A workflow’s Deployments tab: what is live on each account, and the history of every deploy with a Roll back button.',
        caption: 'What is live on each account, and every deploy before it.',
      },
      {
        key: 'run',
        title: 'Open a run',
        alt: 'A run page: how long the run took, its version, the path it took through the workflow, and each step on one time axis.',
        caption: 'Its path on the left, its steps on one time axis.',
      },
      {
        key: 'runs',
        title: 'Scan them all',
        alt: 'A workflow’s Runs tab: each run’s result, version, duration and start time.',
        caption: 'A workflow’s runs, with the version each one ran.',
      },
    ],
  },
  topics: [
    {
      id: 'deploy',
      name: 'Deploy',
      claim: 'One page to ship it.',
      body: 'Pick the account, check the settings, see what this deploy changes against what is live, and follow it to the end.',
      parts: [
        {
          id: 'accounts',
          title: 'Live on one account, or several.',
          body: 'Deploy a workflow to more than one Cloudflare account. Each account shows the version it runs, and taking one down leaves the others live.',
        },
        {
          id: 'checks',
          title: 'Checked before it goes out.',
          body: 'A deploy stops before it starts if something would break it.',
          points: [
            {
              title: 'Expressions',
              body: 'Every {{reference}} must point at a real step and field.',
            },
            { title: 'Required fields', body: 'Each node needs its required settings filled in.' },
            { title: 'Library', body: 'Modules and nodes must be published, with no conflicts.' },
            {
              title: 'Cancel',
              body: 'Stop a deploy while it is being prepared; nothing reaches Cloudflare.',
            },
          ],
        },
        {
          id: 'variables',
          title: 'Variables and secrets.',
          body: 'Set variables for the whole project or one workflow. Secrets are masked once saved and never sent back by the API. Edit them from the canvas or Code without saving the workflow.',
        },
        {
          id: 'schedules',
          title: 'Schedules with a timezone.',
          body: 'Add a schedule in the deploy settings, in your own timezone, and see when it fires next. No handler file needed.',
        },
      ],
    },
    {
      id: 'versions',
      name: 'Versions',
      claim: 'Every deploy is a version.',
      body: 'Runs keep showing the version they ran. Roll back from a deployment’s details; AwaitStep asks first, and tells you the version will run with your variables as they are now.',
      shot: {
        key: 'overview',
        title: 'Overview',
        alt: 'A workflow’s overview: the live version and the account it runs on, its run URL, its versions and recent runs.',
        caption: 'The overview: what runs where, its versions, and what ran lately.',
      },
      parts: [
        {
          id: 'live',
          title: 'What is live, at a glance.',
          body: 'A workflow’s overview shows where it is live and which version runs there, the address to start it, the last day’s runs and its recent versions.',
        },
      ],
    },
    {
      id: 'runs',
      name: 'Runs',
      claim: 'See every step of every run.',
      body: 'Each run gets its own page: the path it took, what every step returned, how often it was tried, and the version that ran.',
      points: [
        {
          title: 'The path',
          body: 'The workflow drawn with the branch, wait or loop each run took.',
        },
        {
          title: 'Each step',
          body: 'What it returned, how long it took and how many attempts it needed.',
        },
        {
          title: 'Live',
          body: 'A run you are watching shows each step as it starts and finishes.',
        },
        { title: 'Run again', body: 'Start a failed run again with the same payload.' },
      ],
      parts: [
        {
          id: 'history',
          title: 'Every run, in one list.',
          body: 'A workflow’s Runs tab lists each run with its result, its version and how long it took. Show only the failed ones in one click.',
        },
        {
          id: 'outside',
          title: 'Runs from anywhere.',
          body: 'Runs started from the dashboard, the API, a schedule or another service all show in the same list. Function calls are recorded too, with their request, response and duration.',
        },
      ],
    },
    {
      id: 'alerts',
      name: 'Alerts',
      claim: 'Failures find you.',
      body: 'When a workflow fails, its creator and the workspace admins get a notice in their Inbox and by email. Repeats fold into one notice, so a bad hour is one message, not a hundred.',
      shot: {
        key: 'alerts',
        title: 'Failure email',
        alt: 'A failure email: the workflow is failing, 3 of its last 8 runs failed, with the failing step, the error, when it last failed, and a See failed runs button.',
        caption: 'The email a failing workflow sends: its recent runs, the step and the error.',
      },
    },
  ],
  docs: [
    { label: 'Quickstart', href: `${DOCS_URL}/getting-started/quickstart` },
    { label: 'Connect Cloudflare', href: `${DOCS_URL}/installation/cloudflare-connection` },
    { label: 'Secrets', href: `${DOCS_URL}/building-workflows/secrets` },
    { label: 'Triggering workflows', href: `${DOCS_URL}/building-workflows/triggering` },
    { label: 'Deploy failures', href: `${DOCS_URL}/troubleshooting/deploy-failures` },
    { label: 'Stuck runs', href: `${DOCS_URL}/troubleshooting/stuck-runs` },
  ],
  faq: [
    {
      q: 'Where do workflows run?',
      a: 'On AwaitStep Cloud, or on your own Cloudflare account. More providers are on the way.',
    },
    {
      q: 'How do I connect a Cloudflare account?',
      a: 'On Cloud, sign in with Cloudflare. A self-hosted install uses a scoped API token, or Cloudflare sign-in once you add an OAuth app.',
    },
    {
      q: 'Can I undo a deploy?',
      a: 'Yes. Roll back to an earlier version from its deployment. AwaitStep asks before it does.',
    },
    {
      q: 'How do I know when a workflow fails?',
      a: 'A failed run lands in the Inbox of the workflow’s creator and the workspace admins, and by email.',
    },
    {
      q: 'Can I see what a step returned?',
      a: 'Yes. The run page shows each step’s output, its attempts and how long it took.',
    },
    {
      q: 'Can I start a failed run again?',
      a: 'Yes. Run it again from its page with the same payload.',
    },
  ],
  closing: 'Ship on Friday. Know what ran, and why it stopped.',
}
