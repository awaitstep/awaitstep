/** The home page's interactive sections: the pair, and Copy. */

/** The canvas-and-code pair: pointing at a node marks its lines of code, and the other way round. */
export function initPair() {
  const pair = document.querySelector<HTMLElement>('[data-pair]')
  if (!pair) return
  // The highlighted code's lines, in order, each tagged with the node its line belongs to.
  const code = pair.querySelector<HTMLElement>('[data-pair-links]')
  const links = JSON.parse(code?.dataset.pairLinks ?? '[]') as string[]
  code?.querySelectorAll<HTMLElement>('.line').forEach((line, i) => {
    if (links[i]) line.dataset.link = links[i]
  })
  const parts = [...pair.querySelectorAll<HTMLElement>('[data-link]')].filter(
    (el) => el.dataset.link,
  )
  const mark = (link: string | null) =>
    parts.forEach((el) =>
      el.classList.toggle('is-marked', link !== null && el.dataset.link === link),
    )
  parts.forEach((el) => {
    el.addEventListener('pointerenter', () => mark(el.dataset.link ?? null))
    el.addEventListener('pointerleave', () => mark(null))
  })
}

/** Copy buttons beside commands: shown only where the clipboard can be written. */
export function initCopy() {
  if (!navigator.clipboard) return
  document.querySelectorAll<HTMLElement>('[data-copy-root]').forEach((root) => {
    const button = root.querySelector<HTMLButtonElement>('[data-copy]')
    const source = root.querySelector<HTMLElement>('[data-copy-text]')
    const text = source?.dataset.copyValue ?? source?.textContent
    if (!button || !text) return
    button.hidden = false
    const show = (label: string) => {
      button.textContent = label
      setTimeout(() => (button.textContent = 'Copy'), 1600)
    }
    button.addEventListener('click', () => {
      navigator.clipboard.writeText(text).then(
        () => show('Copied'),
        () => show('Select and copy'),
      )
    })
  })
}
