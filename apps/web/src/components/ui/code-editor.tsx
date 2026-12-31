import { Suspense, useState, useEffect, useRef, useMemo, useCallback, useId } from 'react'
import { cn } from '../../lib/utils'
import { debounce } from '../../lib/debounce'
import { holdPendingEdit, releasePendingEdit } from '../../lib/pending-edits'
import { configureMonaco, snippetModelPath } from '../../lib/monaco/setup'
import { BASE_EDITOR_OPTIONS, FULLSCREEN_EDITOR_OPTIONS } from '../../lib/monaco/options'
import { useMonacoTheme } from '../../lib/monaco/theme'
import { MonacoEditor } from '../../lib/monaco/runtime'
import { EnlargedEditorBar, EnlargedEditorDialog, OpenLargerButton } from './enlarged-editor'

interface CodeEditorProps {
  value: string
  onChange: (value: string) => void
  language?: string
  height?: string
  bordered?: boolean
  expandable?: boolean
  title?: string
  debounceMs?: number
  /** The code is one value, such as a request body: `{ a: 1 }` is an object, not a block. */
  holdsValue?: boolean
  /** Shows the code without accepting edits (a read-only version). */
  readOnly?: boolean
  /** Monaco's error count for the text it just checked, each time it checks. */
  onValidate?: (errors: number, text: string) => void
}

/** Monaco's MarkerSeverity.Error. */
const ERROR_SEVERITY = 8

const editorOptions = { ...BASE_EDITOR_OPTIONS, padding: { top: 6, bottom: 6 } }

export function CodeEditor({
  value,
  onChange,
  language = 'typescript',
  height = '200px',
  bordered = true,
  expandable = true,
  title,
  debounceMs,
  holdsValue = false,
  readOnly = false,
  onValidate,
}: CodeEditorProps) {
  const monacoTheme = useMonacoTheme()
  const instanceId = useId()
  const modelPath = snippetModelPath(instanceId, language, holdsValue)
  // Its own model: an editor disposes its model as it goes, and the larger one
  // fades out after the small one is back.
  const largerModelPath = snippetModelPath(`${instanceId}larger`, language, holdsValue)
  const [mounted, setMounted] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const [localValue, setLocalValue] = useState(value)
  const pendingRef = useRef(false)
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange

  const debouncedOnChange = useMemo(
    () =>
      debounceMs
        ? debounce((v: string) => {
            pendingRef.current = false
            onChangeRef.current(v)
          }, debounceMs)
        : null,
    [debounceMs],
  )

  useEffect(() => {
    if (!pendingRef.current) setLocalValue(value)
  }, [value])

  // A pending edit is written, not dropped, when the editor goes away or loses focus.
  useEffect(
    () => () => {
      if (!debouncedOnChange) return
      debouncedOnChange.flush()
      releasePendingEdit(debouncedOnChange.flush)
    },
    [debouncedOnChange],
  )

  const editorRef = useRef<{ getValue: () => string } | null>(null)
  const onValidateRef = useRef(onValidate)
  onValidateRef.current = onValidate

  const handleMount = useCallback(
    (editor: {
      onDidBlurEditorText: (listener: () => void) => unknown
      getValue: () => string
    }) => {
      editorRef.current = editor
      editor.onDidBlurEditorText(() => debouncedOnChange?.flush())
    },
    [debouncedOnChange],
  )

  const handleValidate = useCallback((markers: readonly { severity: number }[]) => {
    const text = editorRef.current?.getValue()
    if (text === undefined) return
    onValidateRef.current?.(markers.filter((m) => m.severity === ERROR_SEVERITY).length, text)
  }, [])

  const handleChange = useCallback(
    (v: string) => {
      if (debouncedOnChange) {
        setLocalValue(v)
        pendingRef.current = true
        debouncedOnChange(v)
        // ⌘S while typing writes this before it saves.
        holdPendingEdit(debouncedOnChange.flush)
      } else {
        onChangeRef.current(v)
      }
    },
    [debouncedOnChange],
  )

  const displayValue = debouncedOnChange ? localValue : value

  useEffect(() => {
    setMounted(true)
  }, [])

  if (!mounted) {
    return (
      <div
        style={{ height }}
        className={cn(
          'flex items-center justify-center overflow-hidden bg-editor text-xs text-muted-foreground/60',
          bordered && 'rounded-lg border border-input',
        )}
      >
        Loading editor…
      </div>
    )
  }

  function handleOpenLarger() {
    setFullscreen(true)
  }

  function handleCollapse() {
    setFullscreen(false)
  }

  return (
    <div
      // A definite height lets a percentage (`height="100%"` to fill a pane) resolve.
      style={{ height }}
      className={cn('relative overflow-hidden', bordered && 'rounded-lg border border-input')}
      onKeyDown={(e) => e.stopPropagation()}
    >
      {/* Stays mounted while the larger editor is open, so focus comes back to it. */}
      {expandable && <OpenLargerButton onClick={handleOpenLarger} />}
      {fullscreen ? (
        // The small one steps aside while the larger one is open.
        <div style={{ height }} className="bg-editor" />
      ) : (
        <Suspense
          fallback={
            <div
              style={{ height }}
              className="flex items-center justify-center bg-editor text-xs text-muted-foreground/60"
            >
              Loading editor…
            </div>
          }
        >
          <MonacoEditor
            height={height}
            language={language}
            value={displayValue}
            path={modelPath}
            onChange={(v) => handleChange(v ?? '')}
            onMount={handleMount}
            onValidate={handleValidate}
            theme={monacoTheme}
            beforeMount={configureMonaco}
            options={{ ...editorOptions, readOnly }}
          />
        </Suspense>
      )}
      {expandable && (
        <EnlargedEditorDialog
          open={fullscreen}
          onOpenChange={setFullscreen}
          label={title ?? 'Code'}
          description={readOnly ? 'Read-only.' : 'Edits apply as you type.'}
        >
          <EnlargedEditorBar
            title={title ?? 'Code'}
            meta={languageName(language)}
            collapseLabel="Close larger editor"
            onCollapse={handleCollapse}
          />
          <div className="min-h-0 flex-1 bg-background">
            <Suspense fallback={null}>
              <MonacoEditor
                height="100%"
                language={language}
                value={displayValue}
                path={largerModelPath}
                onChange={(v) => handleChange(v ?? '')}
                onMount={handleMount}
                onValidate={handleValidate}
                theme={monacoTheme}
                beforeMount={configureMonaco}
                options={{ ...FULLSCREEN_EDITOR_OPTIONS, readOnly }}
              />
            </Suspense>
          </div>
        </EnlargedEditorDialog>
      )}
    </div>
  )
}

const LANGUAGE_NAMES: Readonly<Record<string, string>> = {
  json: 'JSON',
  typescript: 'TypeScript',
  javascript: 'JavaScript',
  html: 'HTML',
  sql: 'SQL',
  markdown: 'Markdown',
  yaml: 'YAML',
}

function languageName(language: string): string {
  return Object.hasOwn(LANGUAGE_NAMES, language) ? LANGUAGE_NAMES[language]! : language
}
