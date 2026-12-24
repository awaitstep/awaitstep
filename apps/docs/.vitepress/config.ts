import { defineConfig } from 'vitepress'
import { withMermaid } from 'vitepress-plugin-mermaid'

export default withMermaid(
  defineConfig({
    title: 'AwaitStep',
    // The skill pack is copied into public/skills as static Markdown for agents
    // to fetch; VitePress must not turn those files into pages.
    srcExclude: ['public/**'],
    // vitepress-plugin-mermaid pre-bundles mermaid's CommonJS deps by bare name,
    // which pnpm doesn't let this app resolve; without them `vitepress dev`
    // serves raw dayjs and every page is blank. Reach them through mermaid.
    vite: {
      optimizeDeps: {
        include: [
          'mermaid > dayjs',
          'mermaid > @braintree/sanitize-url',
          'mermaid > cytoscape',
          'mermaid > cytoscape-cose-bilkent',
        ],
      },
    },
    description: 'Self-hosted visual workflow builder for Cloudflare Workflows',
    cleanUrls: true,
    head: [
      ['link', { rel: 'icon', href: '/favicon.ico' }],
      ['link', { rel: 'preconnect', href: 'https://fonts.googleapis.com' }],
      ['link', { rel: 'preconnect', href: 'https://fonts.gstatic.com', crossorigin: '' }],
      [
        'link',
        {
          href: 'https://fonts.googleapis.com/css2?family=Geist:wght@300;400;500;600;700&display=swap',
          rel: 'stylesheet',
        },
      ],
    ],
    // Mermaid 12 switched its defaults to ELK layout, the `redux-color` theme,
    // the `neo` look and narrower label wrapping with a minimum node width;
    // keep the 11.x rendering the diagrams were written for. The plugin still
    // swaps in `dark` in dark mode.
    mermaid: {
      layout: 'dagre',
      theme: 'default',
      look: 'classic',
      flowchart: { wrappingWidth: 200, minNodeWidth: 0 },
      state: { minNodeWidth: 0 },
    },
    // Mermaid 12 bundles ELK as a lazy chunk (~460 KB gzip) and VitePress
    // preloads every lazy chunk on every page. With dagre it is never run, so
    // don't preload it; a diagram that asks for ELK still loads it on demand.
    transformHtml: (html) =>
      html.replace(/<link rel="modulepreload" href="[^"]*\/elk-[^"]*">/g, ''),
    themeConfig: {
      logo: { src: '/logo.svg', alt: 'AwaitStep' },
      siteTitle: false,
      search: { provider: 'local' },
      socialLinks: [{ icon: 'github', link: 'https://github.com/awaitstep/awaitstep' }],
      editLink: {
        pattern: 'https://github.com/awaitstep/awaitstep/edit/main/apps/docs/:path',
      },
      sidebar: [
        {
          text: 'Getting Started',
          items: [
            { text: 'Introduction', link: '/' },
            { text: 'Quickstart', link: '/getting-started/quickstart' },
            { text: 'Prerequisites', link: '/getting-started/prerequisites' },
          ],
        },
        {
          text: 'Installation',
          items: [
            { text: 'Choose a Setup', link: '/installation/' },
            { text: 'Docker Compose', link: '/installation/docker-compose' },
            { text: 'From Source', link: '/installation/from-source' },
            {
              text: 'Cloudflare Workers',
              link: '/installation/cloudflare-workers',
            },
            {
              text: 'Environment Variables',
              link: '/installation/environment-variables',
            },
            { text: 'Database', link: '/installation/database' },
            { text: 'Instance Settings', link: '/installation/instance-settings' },
            {
              text: 'Cloudflare Connection',
              link: '/installation/cloudflare-connection',
            },
            { text: 'Reverse Proxy', link: '/installation/reverse-proxy' },
            { text: 'Visitor Addresses', link: '/installation/visitor-addresses' },
            { text: 'Upgrading', link: '/installation/upgrading' },
            { text: 'Health Checks', link: '/installation/health-checks' },
            {
              text: 'Platforms',
              collapsed: true,
              items: [
                { text: 'Coolify', link: '/installation/platforms/coolify' },
                { text: 'Railway', link: '/installation/platforms/railway' },
                { text: 'Render', link: '/installation/platforms/render' },
                {
                  text: 'DigitalOcean',
                  link: '/installation/platforms/digitalocean',
                },
              ],
            },
          ],
        },
        {
          text: 'Core Concepts',
          items: [
            { text: 'Architecture', link: '/concepts/architecture' },
            { text: 'Teams and access', link: '/concepts/teams' },
            { text: 'Workflows vs Functions', link: '/concepts/workflow-ir#scripts-vs-workflows' },
            { text: 'Workflow & Script IR', link: '/concepts/workflow-ir' },
            { text: 'Node Types', link: '/concepts/node-types' },
            { text: 'Canvas', link: '/concepts/canvas' },
            { text: 'Compilation', link: '/concepts/compilation' },
            { text: 'Deploy Pipeline', link: '/concepts/deploy-pipeline' },
            { text: 'Run Lifecycle', link: '/concepts/run-lifecycle' },
            { text: 'Cloudflare Limits', link: '/concepts/cloudflare-limits' },
          ],
        },
        {
          text: 'Nodes and Library',
          items: [
            { text: 'Overview', link: '/nodes/overview' },
            { text: 'Built-in Nodes', link: '/nodes/built-in' },
            { text: 'Custom Nodes', link: '/nodes/custom-nodes' },
            { text: 'Versioning', link: '/nodes/versioning' },
            { text: 'Marketplace', link: '/nodes/marketplace' },
            { text: 'AI Model', link: '/nodes/ai-model' },
            { text: 'Tools for agents', link: '/nodes/agent-tools' },
            { text: 'Email, databases and work apps', link: '/nodes/integrations' },
            { text: 'Library', link: '/nodes/library' },
          ],
        },
        {
          text: 'Building Workflows',
          items: [
            { text: 'Sequential Steps', link: '/building-workflows/sequential' },
            { text: 'Branching', link: '/building-workflows/branching' },
            {
              text: 'Parallel Execution',
              link: '/building-workflows/parallel',
            },
            { text: 'Sleeping & Waiting', link: '/building-workflows/sleeping' },
            {
              text: 'Error Handling',
              link: '/building-workflows/error-handling',
            },
            { text: 'Loops', link: '/building-workflows/loops' },
            { text: 'Expressions', link: '/building-workflows/expressions' },
            { text: 'Secrets & Env Vars', link: '/building-workflows/secrets' },
            { text: 'Code view', link: '/building-workflows/code-view' },
            { text: 'Testing', link: '/building-workflows/testing' },
            { text: 'Trigger node and handlers', link: '/building-workflows/handlers' },
            { text: 'Triggering', link: '/building-workflows/triggering' },
            { text: 'Custom Routes', link: '/building-workflows/custom-routes' },
            {
              text: 'Call Workflow',
              link: '/building-workflows/sub-workflows',
            },
          ],
        },
        {
          text: 'Deploying',
          items: [
            { text: 'Deploy', link: '/deploying/deploy' },
            { text: 'Schedules', link: '/deploying/schedules' },
            { text: 'Versions', link: '/deploying/versions' },
          ],
        },
        {
          text: 'Monitoring',
          items: [
            { text: 'Runs', link: '/monitoring/runs' },
            { text: 'Alerts', link: '/monitoring/alerts' },
          ],
        },
        {
          text: 'Templates',
          items: [
            { text: 'Overview', link: '/templates/' },
            { text: 'Failed payment recovery', link: '/templates/failed-payment-recovery' },
            { text: 'Inbound webhook handler', link: '/templates/inbound-webhook-handler' },
            { text: 'Usage sync to Stripe', link: '/templates/usage-sync' },
          ],
        },
        {
          text: 'API Reference',
          items: [
            { text: 'REST API', link: '/api/rest' },
            { text: 'API keys', link: '/api/keys' },
            { text: 'Run endpoint', link: '/api/run' },
            { text: 'Project Files', link: '/api/project-files' },
            { text: 'Functions', link: '/api/rest#functions' },
            { text: 'Triggers', link: '/api/triggers' },
            { text: 'Webhooks', link: '/api/webhooks' },
            { text: 'IR Schema', link: '/api/ir-schema' },
          ],
        },
        {
          text: 'For AI agents',
          items: [
            { text: 'Agent skills', link: '/agents/' },
            { text: 'Connect an agent app', link: '/agents/connect' },
          ],
        },
        { text: 'Configuration Reference', link: '/configuration' },
        {
          text: 'Troubleshooting',
          items: [
            { text: 'Deploy Failures', link: '/troubleshooting/deploy-failures' },
            { text: 'Stuck Runs', link: '/troubleshooting/stuck-runs' },
            { text: 'Timeouts', link: '/troubleshooting/timeouts' },
            { text: 'Token Errors', link: '/troubleshooting/token-errors' },
            { text: 'Wrangler Errors', link: '/troubleshooting/wrangler-errors' },
          ],
        },
        {
          text: 'Contributing',
          items: [
            { text: 'Local Setup', link: '/contributing/local-setup' },
            {
              text: 'Project Structure',
              link: '/contributing/project-structure',
            },
            { text: 'Adding Nodes', link: '/contributing/adding-nodes' },
            {
              text: 'Adding Providers',
              link: '/contributing/adding-providers',
            },
            { text: 'Pull Requests', link: '/contributing/pull-requests' },
          ],
        },
      ],
    },
  }),
)
