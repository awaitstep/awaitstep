import { defineConfig } from 'astro/config'
import sitemap from '@astrojs/sitemap'
import { execFileSync } from 'node:child_process'
import { lastModified } from './src/lib/lastmod.ts'
import { CODE_THEME } from './src/lib/code-theme.ts'

/**
 * The address this build is served at. Canonical links, share images and the sitemap are absolute
 * URLs on it, so a staging or preview build sets WWW_SITE_URL to its own origin and serves its own
 * share cards. Production needs nothing set.
 */
const site = process.env.WWW_SITE_URL || 'https://awaitstep.dev'

/** A preview build lists draft guides, as the dev server does, so they can be read before they ship. */
const showDrafts = process.env.WWW_SHOW_DRAFTS === 'true'

/** The newest commit date touching any of the paths, or null outside a git checkout. */
function commitDate(paths) {
  try {
    const out = execFileSync('git', ['log', '-1', '--format=%cI', '--', ...paths], {
      cwd: import.meta.dirname,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
    return out || null
  } catch {
    return null
  }
}

export default defineConfig({
  output: 'static',
  site,
  // One URL per page, no trailing slash: /changelog builds to changelog.html, and the nav
  // links, canonical tags and sitemap all use the same form.
  trailingSlash: 'never',
  build: { format: 'file' },
  // Each URL carries the date its sources last changed in git (CI checks out full history).
  integrations: [
    sitemap({
      serialize(item) {
        const lastmod = lastModified(item.url, commitDate)
        return lastmod ? { ...item, lastmod } : item
      },
    }),
  ],
  // Only the guides render Markdown (release notes are read as raw text). Their code blocks are
  // highlighted at build time in the same theme as the product pages' <Code> snippets.
  markdown: { syntaxHighlight: 'shiki', shikiConfig: { theme: CODE_THEME } },
  // A Content-Security-Policy <meta> on every page: Astro hashes the page's own scripts, so
  // nothing else can run. Styles allow 'unsafe-inline' because pages set custom properties in
  // style attributes (a drawing's width, the steps' count); every other source is this origin.
  // frame-ancestors cannot go in a <meta>, so framing is refused by X-Frame-Options in _headers.
  security: {
    csp: {
      directives: [
        "default-src 'self'",
        "img-src 'self' data:",
        "media-src 'self'",
        "font-src 'self'",
        "connect-src 'self'",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
      ],
      styleDirective: { resources: ["'self'", "'unsafe-inline'"] },
    },
  },
  // Images are transformed once, at build time, into static files in dist/_astro (the site is
  // static, so there is no /_image endpoint and nothing processes images on Cloudflare at request
  // time). Only images in this repository are transformed: no remote domain or pattern is allowed,
  // so a remote URL passed to <Image> or getImage() is never fetched or processed.
  image: {
    domains: [],
    remotePatterns: [],
  },
  // Astro 7 defaults to 'jsx', which drops whitespace around line breaks in
  // markup ("deploy<br>workflows" ran together on mobile). Keep the HTML
  // whitespace rules the page is written for.
  compressHTML: true,
  vite: {
    define: { 'import.meta.env.WWW_SHOW_DRAFTS': JSON.stringify(showDrafts) },
    build: {
      // Astro builds with target 'esnext' and Vite 8 minifies CSS with Lightning CSS, which
      // then drops prefixes Safari < 18 still needs (-webkit-backdrop-filter). Pin the CSS
      // output to Vite's own baseline-widely-available browser set.
      cssTarget: ['chrome111', 'edge111', 'firefox114', 'safari16.4', 'ios16.4'],
    },
  },
})
