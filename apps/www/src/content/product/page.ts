/**
 * The shape every product page's copy takes. A page owns one search theme (building, deploying
 * and running, the API): a title band, a tour of its screens, a few topics that each answer one
 * question, the docs that go deeper, and its own questions. Every claim traces to a release note
 * or a docs page (the website facts register in the AwaitStep reference).
 */

export interface ProductPoint {
  title: string
  body: string
}

/**
 * A screenshot named by key (the page file maps keys to the imported images), a short title and
 * one line: a step of the tour, or the picture under a topic.
 */
export interface ProductShot {
  key: string
  title: string
  alt: string
  caption: string
}

/** The screens, shown the way the home page's How it works shows its steps. */
interface ProductTour {
  title: string
  beats: readonly ProductShot[]
}

/** Code or a command shown as text (crawlers read it; nothing is an image of text). */
export interface ProductCode {
  /** A file name for code, or what a command does. */
  label: string
  /** `ts` for a file, `sh` for commands to type in a terminal. */
  lang: 'ts' | 'sh'
  text: string
}

/** One point inside a topic, under its own h3. */
interface ProductPart {
  id: string
  title: string
  body: string
  points?: readonly ProductPoint[]
  code?: ProductCode
}

/**
 * One topic of the page under an h2 (its name), with an id the nav's Product menu links to: its
 * claim and text, points and code, an optional screenshot under it, and its parts.
 */
interface ProductTopic {
  id: string
  /** Its h2, and its name in the Product menu: the plain term a searcher uses. */
  name: string
  /** One sentence that says what it does for you; it opens the topic's text. */
  claim: string
  body: string
  points?: readonly ProductPoint[]
  code?: ProductCode
  shot?: ProductShot
  parts?: readonly ProductPart[]
}

interface ProductDoc {
  label: string
  href: string
}

interface ProductQuestion {
  q: string
  a: string
}

export interface ProductPageCopy {
  /** The page's own path, e.g. `/product/build`. */
  path: string
  /** Its name in the Product menu, the breadcrumb and the footer. */
  name: string
  /** One short line under the name in the Product menu. */
  menuLine: string
  /** `<title>`: "<what it is> | AwaitStep", at most 60 characters. */
  title: string
  /** Meta description, at most 160 characters. */
  description: string
  /** The h1: two short lines (about four words), split by a newline. */
  heading: string
  line: string
  tour: ProductTour
  topics: readonly ProductTopic[]
  docs: readonly ProductDoc[]
  faq: readonly ProductQuestion[]
  closing: string
}
