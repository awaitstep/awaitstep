/**
 * The link preview the dashboard shows when its URL is shared. The image is the website's home
 * share card; it is absolute because chat apps and social sites only fetch absolute image URLs.
 */
const TITLE = 'AwaitStep'
const DESCRIPTION =
  'Open-source workflow automation for Cloudflare. Design it, write it, or ask Steppy.'
const IMAGE = 'https://awaitstep.dev/og/home.png'

export const SHARE_CARD_META = [
  { name: 'description', content: DESCRIPTION },
  { property: 'og:type', content: 'website' },
  { property: 'og:site_name', content: TITLE },
  { property: 'og:title', content: TITLE },
  { property: 'og:description', content: DESCRIPTION },
  { property: 'og:image', content: IMAGE },
  { property: 'og:image:width', content: '1200' },
  { property: 'og:image:height', content: '630' },
  {
    property: 'og:image:alt',
    content: 'AwaitStep: open-source workflow automation for Cloudflare',
  },
  { name: 'twitter:card', content: 'summary_large_image' },
  { name: 'twitter:title', content: TITLE },
  { name: 'twitter:description', content: DESCRIPTION },
  { name: 'twitter:image', content: IMAGE },
] as const
