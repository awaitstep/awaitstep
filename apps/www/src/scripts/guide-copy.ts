/**
 * The Copy button in each code block's name bar. Without script, or without clipboard access, the
 * block stays selectable text and no button shows.
 */
export function initGuideCopy(root: ParentNode = document) {
  if (!navigator.clipboard) return
  for (const block of root.querySelectorAll<HTMLElement>('.gd__code')) {
    const pre = block.querySelector('pre')
    const bar = block.querySelector('.gd__bar')
    if (!pre || !bar) continue
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'gd__copy'
    button.textContent = 'Copy'
    button.addEventListener('click', () => copyBlock(pre, button))
    bar.append(button)
  }
}

async function copyBlock(pre: HTMLPreElement, button: HTMLButtonElement) {
  const text = pre.querySelector('code')?.innerText ?? pre.innerText
  try {
    await navigator.clipboard.writeText(text.replace(/\n$/, ''))
    button.textContent = 'Copied'
  } catch {
    button.textContent = 'Select and copy'
  }
  setTimeout(() => (button.textContent = 'Copy'), 2000)
}
