/** The product pages, in the order the nav, the footer and llms.txt list them. */
import { API } from './api'
import { BUILD } from './build'
import type { ProductPageCopy } from './page'
import { RUN } from './run'
import { SELF_HOST } from './self-host'

/** What AwaitStep does, page by page. */
export const PRODUCT_PAGES: readonly ProductPageCopy[] = [BUILD, RUN, API]

/** Every product page, the self-hosted edition last. */
export const ALL_PRODUCT_PAGES: readonly ProductPageCopy[] = [...PRODUCT_PAGES, SELF_HOST]
