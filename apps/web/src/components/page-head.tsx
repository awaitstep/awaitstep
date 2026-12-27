import { Asset, HeadContent, useRouter, useTags } from '@tanstack/react-router'

/**
 * The router's head tags without its `csp-nonce` meta tag. A style rule can
 * match a meta tag's `content` and send it out piece by piece, while the
 * browser hides the `nonce` attribute of a script. The router reads the nonce
 * from the page's scripts instead (`router.tsx`).
 */
export function PageHead() {
  const nonce = useRouter().options.ssr?.nonce
  return nonce ? <TagsWithoutNonceMeta nonce={nonce} /> : <HeadContent />
}

function TagsWithoutNonceMeta({ nonce }: { nonce: string }) {
  const tags = useTags().filter(
    (tag) => !(tag.tag === 'meta' && tag.attrs?.property === 'csp-nonce'),
  )
  return tags.map((tag) => <Asset {...tag} key={JSON.stringify(tag)} nonce={nonce} />)
}
