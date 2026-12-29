import { useEffect, useRef } from 'react'
import type { editor } from 'monaco-editor'
import { useAskSteppy, type AskedCode } from '../contexts/ask-steppy-context'

/** The lines selected in an editor, without the last one when only its start is in; null for none. */
function selectedLines(instance: editor.ICodeEditor): Pick<AskedCode, 'lines' | 'text'> | null {
  const selection = instance.getSelection()
  const model = instance.getModel()
  if (!selection || !model || selection.isEmpty()) return null
  const { startLineNumber: from, endLineNumber, endColumn } = selection
  const to = endColumn === 1 && endLineNumber > from ? endLineNumber - 1 : endLineNumber
  return { lines: { from, to }, text: model.getValueInRange(selection) }
}

/** "Ask Steppy", first in the editor's right-click menu, about what is selected or the file. `pathOf` is the file it shows. */
export function useAskSteppyAction(
  instance: editor.ICodeEditor | null,
  pathOf: () => string | undefined,
) {
  const ask = useAskSteppy()
  const latest = useRef({ ask, pathOf })
  latest.current = { ask, pathOf }
  const offered = ask !== null

  // Monaco holds its menu itself: an item is added to a live editor and taken out again.
  useEffect(() => {
    if (!instance || !offered) return
    const added = (instance as editor.IStandaloneCodeEditor).addAction({
      id: 'awaitstep.askSteppy',
      label: 'Ask Steppy',
      contextMenuGroupId: 'navigation',
      contextMenuOrder: 0,
      run: (editor) => {
        const path = latest.current.pathOf()
        if (path) latest.current.ask?.({ path, ...selectedLines(editor) })
      },
    })
    return () => added.dispose()
  }, [instance, offered])
}
