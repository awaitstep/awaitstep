/**
 * A Copy button on each code block in a guide. Without script, or without clipboard access, the
 * block stays selectable text and no button shows.
 */
export function initGuideCopy(root: ParentNode = document) {
  if (!navigator.clipboard) return
  for (const pre of root.querySelectorAll<HTMLPreElement>('.guide__body pre')) {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'guide__copy'
    button.textContent = 'Copy'
    button.addEventListener('click', () => copyBlock(pre, button))
    pre.append(button)
  }
}

async function copyBlock(pre: HTMLPreElement, button: HTMLButtonElement) {
  const text = pre.querySelector('code')?.innerText ?? ''
  try {
    await navigator.clipboard.writeText(text.replace(/\n$/, ''))
    button.textContent = 'Copied'
  } catch {
    button.textContent = 'Select and copy'
  }
  setTimeout(() => (button.textContent = 'Copy'), 2000)
}
