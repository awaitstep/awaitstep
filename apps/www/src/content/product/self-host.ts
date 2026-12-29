import { BUILTIN_NODE_COUNT, INTEGRATION_COUNT } from '../integrations'
import { DOCS_URL, INSTALL_URL, LICENSE_URL } from '../site'
import type { ProductPageCopy } from './page'

export const SELF_HOST: ProductPageCopy = {
  path: '/self-host',
  name: 'Self-host',
  menuLine: 'Open source, on your own server',
  title: 'Self-hosted workflow engine, open source | AwaitStep',
  description:
    'Run AwaitStep on your own server with Docker, Node or Cloudflare, on SQLite or Postgres. Your data stays in your own database. Open source under AGPL-3.0.',
  heading: 'Your server.\nYour workflows.',
  line: 'Open source, with your data in your own database and workflows on your Cloudflare account.',
  tour: {
    title: 'The whole dashboard, on your server.',
    beats: [
      {
        key: 'overview',
        title: 'See what is live',
        alt: 'A workflow’s overview in a self-hosted AwaitStep: the live version and its account, its run URL, its versions and recent runs.',
        caption: 'The whole dashboard, on your server.',
      },
      {
        key: 'run',
        title: 'Open a run',
        alt: 'A run page in AwaitStep: the run’s path, its version and each step on one time axis.',
        caption: 'Run pages, versions and alerts come with it.',
      },
    ],
  },
  topics: [
    {
      id: 'install',
      name: 'Install',
      claim: 'Up in a few minutes with Docker.',
      body: 'The install script writes the compose file, a Caddyfile and an .env with fresh secrets, then starts the containers. Caddy can manage the TLS certificate for your domain.',
      code: {
        label: 'Docker Compose',
        lang: 'sh',
        text: `mkdir awaitstep && cd awaitstep
curl -fsSL -o install.sh \\
  https://raw.githubusercontent.com/awaitstep/awaitstep/main/scripts/install.sh \\
  && bash install.sh`,
      },
      parts: [
        {
          id: 'choices',
          title: 'Run it where you like.',
          body: 'Pick the setup that fits.',
          points: [
            {
              title: 'Docker Compose',
              body: 'One image, ghcr.io/awaitstep/awaitstep. Pin a tag to control upgrades.',
            },
            { title: 'Node', body: 'Build from source and run it behind your own proxy.' },
            {
              title: 'Cloudflare Workers',
              body: 'The dashboard and API as Workers, with D1. Needs the Workers Paid plan.',
            },
            { title: 'Platforms', body: 'Guides for Railway, Render, Coolify and DigitalOcean.' },
            { title: 'Database', body: 'SQLite with no setup, or PostgreSQL 14 and later.' },
            {
              title: 'One port',
              body: 'The dashboard port answers the API too, so one proxy route is enough.',
            },
          ],
        },
        {
          id: 'upgrade',
          title: 'Upgrades in one command.',
          body: 'Back up, pull the new image and start it. Migrations run on start. A health check at /api/health tells your proxy it is up.',
          code: {
            label: 'Upgrade',
            lang: 'sh',
            text: 'docker compose pull && docker compose up -d',
          },
        },
      ],
    },
    {
      id: 'product',
      name: 'What you get',
      claim: 'Everything, nothing held back.',
      body: `The canvas, the Code view, all ${BUILTIN_NODE_COUNT} built-in nodes and ${INTEGRATION_COUNT} integrations, test runs, run pages, versions and rollback, roles, the audit log and scoped access keys.`,
      parts: [
        {
          id: 'control',
          title: 'You decide who gets in.',
          body: 'The first account owns the install. Instance settings say who can sign up, which email domains are allowed, who can create organizations and whether a second sign-in step is required.',
        },
        {
          id: 'model',
          title: 'Bring your own AI model.',
          body: 'Steppy, the assistant, runs on a model you connect. The instance’s model can be on your own network. API keys are stored encrypted.',
        },
        {
          id: 'licence',
          title: 'Open source, AGPL-3.0.',
          body: 'AwaitStep is AGPL-3.0. The SDK, templates, node registry and agent skills are Apache-2.0, and the code AwaitStep generates for your workflows is yours to use under any terms.',
        },
      ],
    },
  ],
  docs: [
    { label: 'Choose a setup', href: `${DOCS_URL}/installation/` },
    { label: 'Docker Compose', href: INSTALL_URL },
    { label: 'Cloudflare Workers', href: `${DOCS_URL}/installation/cloudflare-workers` },
    { label: 'Database', href: `${DOCS_URL}/installation/database` },
    { label: 'Upgrading', href: `${DOCS_URL}/installation/upgrading` },
    { label: 'Licence', href: LICENSE_URL },
  ],
  faq: [
    {
      q: 'Is AwaitStep free?',
      a: 'Yes. It is open source under AGPL-3.0. Your workflows run on your Cloudflare account, on its plan.',
    },
    {
      q: 'Do I need a Cloudflare account to self-host?',
      a: 'Yes, to deploy workflows. The dashboard itself runs on Docker, Node or Cloudflare.',
    },
    {
      q: 'Which databases are supported?',
      a: 'SQLite with no setup, or PostgreSQL 14 and later. On Cloudflare Workers, D1 or Postgres through Hyperdrive.',
    },
  ],
  closing: 'Your server. Your data. Same AwaitStep.',
}
