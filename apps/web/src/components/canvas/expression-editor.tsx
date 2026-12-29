import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Braces } from 'lucide-react'
import * as Popover from '@radix-ui/react-popover'
import type { editor } from 'monaco-editor'
import type { Monaco } from '@monaco-editor/react'
import { useShallow } from 'zustand/react/shallow'
import { useWorkflowStore } from '../../stores/workflow-store'
import { useIrNodes } from '../../hooks/use-ir-nodes'
import { useNodeRegistry } from '../../contexts/node-registry-context'
import { scopesOnScreen } from '../../lib/expressions/graph-scopes'
import {
  flattenOutputPaths,
  type ExpressionEditorContext,
} from '../../lib/expressions/editor-support'
import {
  EXPRESSION_LANGUAGE_ID,
  clearExpressionContext,
  clearExpressionMarkers,
  configureExpressionLanguage,
  setExpressionContext,
  validateExpressionModel,
} from '../../lib/monaco/expression-language'
import { useMonacoTheme } from '../../lib/monaco/theme'
import { debounce } from '../../lib/debounce'
import { holdPendingEdit, releasePendingEdit } from '../../lib/pending-edits'
import { cn } from '../../lib/utils'
import { MonacoEditor } from '../../lib/monaco/runtime'

const EXPRESSION_EDITOR_OPTIONS: editor.IStandaloneEditorConstructionOptions = {
  fontSize: 13,
  // One line and its padding fit the 30px field exactly.
  lineHeight: 18,
  lineNumbers: 'off',
  folding: false,
  minimap: { enabled: false },
  wordWrap: 'off',
  scrollBeyondLastLine: false,
  scrollBeyondLastColumn: 2,
  renderLineHighlight: 'none',
  overviewRulerLanes: 0,
  hideCursorInOverviewRuler: true,
  scrollbar: { vertical: 'hidden', horizontal: 'auto', horizontalScrollbarSize: 4 },
  glyphMargin: false,
  lineDecorationsWidth: 6,
  contextmenu: false,
  quickSuggestions: true,
  suggestOnTriggerCharacters: true,
  // Suggest/hover widgets must escape the 30px-tall container.
  fixedOverflowWidgets: true,
  automaticLayout: true,
  padding: { top: 6, bottom: 6 },
}

interface ExpressionEditorProps {
  value: string
  onChange: (value: string) => void
  /** The node whose config field this is — scopes upstream refs. */
  nodeId: string
  placeholder?: string
  /** Shown, not changed: Monaco takes input outside a disabled fieldset's reach. */
  readOnly?: boolean
}

const READ_ONLY_OPTIONS: editor.IStandaloneEditorConstructionOptions = {
  ...EXPRESSION_EDITOR_OPTIONS,
  readOnly: true,
  domReadOnly: true,
}

/**
 * Compact Monaco field for `{{node.path}}` expressions: typed completions
 * and hovers from upstream outputSchemas, inline squiggles from the same
 * validator the workflow panel uses, and an insert-binding picker.
 */
export function ExpressionEditor({
  value,
  onChange,
  nodeId,
  placeholder,
  readOnly = false,
}: ExpressionEditorProps) {
  const monacoTheme = useMonacoTheme()
  const [mounted, setMounted] = useState(false)
  const [localValue, setLocalValue] = useState(value)
  const pendingRef = useRef(false)
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const editorRef = useRef<editor.IStandaloneCodeEditor | null>(null)
  const monacoRef = useRef<Monaco | null>(null)

  const irNodes = useIrNodes()
  const { edges, kind, nameStyle } = useWorkflowStore(
    useShallow((s) => ({ edges: s.edges, kind: s.kind, nameStyle: s.nameStyle })),
  )
  const { registry } = useNodeRegistry()

  const ctx = useMemo<ExpressionEditorContext>(() => {
    // What the check holds a field to, so completions, underlines and the panel agree.
    const scope = scopesOnScreen(irNodes, edges, kind, nameStyle).scopeOf(nodeId)
    return {
      nodeId,
      nameStyle,
      nodes: irNodes.map((n) => ({ id: n.id, name: n.name, type: n.type })),
      upstream: scope.upstream,
      ...(scope.inputNames && { inputNames: scope.inputNames }),
      resolveDefinition: (nodeType) => registry.get(nodeType),
    }
  }, [irNodes, edges, kind, nameStyle, nodeId, registry])
  const ctxRef = useRef(ctx)
  ctxRef.current = ctx

  useEffect(() => {
    setMounted(true)
  }, [])

  const debouncedOnChange = useMemo(
    () =>
      debounce((v: string) => {
        pendingRef.current = false
        onChangeRef.current(v)
      }, 300),
    [],
  )
  // A pending edit is written, not dropped, when the field goes away.
  useEffect(
    () => () => {
      debouncedOnChange.flush()
      releasePendingEdit(debouncedOnChange.flush)
    },
    [debouncedOnChange],
  )
  useEffect(() => {
    if (!pendingRef.current) setLocalValue(value)
  }, [value])

  const handleChange = useCallback(
    (v: string | undefined) => {
      const next = v ?? ''
      setLocalValue(next)
      pendingRef.current = true
      debouncedOnChange(next)
      // ⌘S while typing writes this before it saves.
      holdPendingEdit(debouncedOnChange.flush)
      // Squiggles track keystrokes, not just context changes.
      const monaco = monacoRef.current
      const model = editorRef.current?.getModel()
      if (monaco && model) validateExpressionModel(monaco, model, ctxRef.current)
    },
    [debouncedOnChange],
  )

  // Push context updates (canvas edits while the field is open) to the
  // language providers and refresh squiggles.
  useEffect(() => {
    const instance = editorRef.current
    const monaco = monacoRef.current
    const model = instance?.getModel()
    if (!monaco || !model) return
    setExpressionContext(model.uri.toString(), ctx)
    validateExpressionModel(monaco, model, ctx)
  }, [ctx])

  // Dispose the model registration exactly once on unmount.
  useEffect(
    () => () => {
      const instance = editorRef.current
      const monaco = monacoRef.current
      const model = instance?.getModel()
      if (monaco && model) {
        clearExpressionContext(model.uri.toString())
        clearExpressionMarkers(monaco, model)
      }
    },
    [],
  )

  const handleMount = useCallback((instance: editor.IStandaloneCodeEditor, monaco: Monaco) => {
    editorRef.current = instance
    monacoRef.current = monaco
    const model = instance.getModel()
    if (!model) return
    setExpressionContext(model.uri.toString(), ctxRef.current)
    validateExpressionModel(monaco, model, ctxRef.current)
    // Single-line field: no key adds a line. Enter and Shift+Enter still
    // accept a suggestion that changes the text; ⌘↵ and ⌘⇧↵ (insert a line
    // after / before) never apply. An action's key binding applies to its own
    // editor only and goes with it; `addCommand` registers in the service
    // every editor shares, and swallowed Enter in all of them for good.
    const { KeyCode, KeyMod } = monaco
    const enter = instance.addAction({
      id: 'awaitstep.singleLine.enter',
      label: 'Keep the field on one line',
      keybindings: [KeyCode.Enter, KeyMod.Shift | KeyCode.Enter],
      keybindingContext: '!suggestWidgetVisible || !suggestionMakesTextEdit',
      run: () => {},
    })
    const newLine = instance.addAction({
      id: 'awaitstep.singleLine.newLine',
      label: 'Keep the field on one line',
      keybindings: [KeyMod.CtrlCmd | KeyCode.Enter, KeyMod.CtrlCmd | KeyMod.Shift | KeyCode.Enter],
      run: () => {},
    })
    instance.onDidDispose(() => {
      enter.dispose()
      newLine.dispose()
    })
  }, [])

  const insertBinding = useCallback((expression: string) => {
    const instance = editorRef.current
    if (!instance) return
    const selection = instance.getSelection()
    const model = instance.getModel()
    if (!selection || !model) return
    instance.executeEdits('binding-picker', [{ range: selection, text: expression }])
    instance.focus()
  }, [])

  const pickerNodes = useMemo(
    () =>
      ctx.nodes.filter(
        (n) => n.id !== nodeId && ctx.upstream.has(n.id) && /^[A-Za-z0-9_]+$/.test(n.id),
      ),
    [ctx, nodeId],
  )

  if (!mounted) {
    return <div className="h-[30px] rounded-md border border-input bg-editor" />
  }

  return (
    <div className="group relative" onKeyDown={(e) => e.stopPropagation()}>
      <div className="h-[30px] overflow-hidden rounded-md border border-input">
        <Suspense fallback={<div className="h-full bg-editor" />}>
          <MonacoEditor
            height="100%"
            language={EXPRESSION_LANGUAGE_ID}
            value={localValue}
            onChange={handleChange}
            theme={monacoTheme}
            beforeMount={configureExpressionLanguage}
            onMount={handleMount}
            options={readOnly ? READ_ONLY_OPTIONS : EXPRESSION_EDITOR_OPTIONS}
          />
        </Suspense>
      </div>
      {localValue === '' && placeholder && (
        <span className="pointer-events-none absolute left-2.5 top-1.5 font-mono text-xs text-muted-foreground/40">
          {placeholder}
        </span>
      )}
      {!readOnly && (
        <BindingPicker
          nodes={pickerNodes}
          resolve={ctx.resolveDefinition}
          onInsert={insertBinding}
        />
      )}
    </div>
  )
}

function BindingPicker({
  nodes,
  resolve,
  onInsert,
}: {
  nodes: { id: string; name: string; type: string }[]
  resolve: ExpressionEditorContext['resolveDefinition']
  onInsert: (expression: string) => void
}) {
  const [open, setOpen] = useState(false)

  const handleInsert = useCallback(
    (expression: string) => {
      onInsert(expression)
      setOpen(false)
    },
    [onInsert],
  )

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          title="Insert binding"
          className={cn(
            'absolute right-1 top-1 flex h-[22px] w-[22px] items-center justify-center rounded',
            'text-muted-foreground/50 opacity-0 transition-opacity hover:bg-muted/60',
            'hover:text-foreground group-hover:opacity-100',
            open && 'opacity-100',
          )}
        >
          <Braces className="h-3 w-3" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="bottom"
          align="end"
          sideOffset={4}
          className="z-50 max-h-72 w-72 overflow-y-auto rounded-lg border border-border bg-card p-1 shadow-lg"
        >
          {nodes.length === 0 ? (
            <p className="px-2 py-1.5 text-xs text-muted-foreground/60">
              No upstream nodes to reference yet.
            </p>
          ) : (
            nodes.map((node) => {
              const paths = flattenOutputPaths(resolve(node.type)?.outputSchema)
              return (
                <div key={node.id} className="mb-1">
                  <button
                    type="button"
                    onClick={() => handleInsert(`{{${node.id}}}`)}
                    className="flex w-full items-baseline gap-2 rounded px-2 py-1 text-left hover:bg-muted/60"
                  >
                    <span className="text-xs font-medium text-foreground/80">{node.name}</span>
                    <span className="truncate font-mono text-xs text-muted-foreground/50">
                      {node.id}
                    </span>
                  </button>
                  {paths.map((p) => (
                    <button
                      key={p.path}
                      type="button"
                      onClick={() => handleInsert(`{{${node.id}${p.path}}}`)}
                      title={p.description}
                      className="flex w-full items-baseline gap-2 rounded py-0.5 pl-6 pr-2 text-left hover:bg-muted/60"
                    >
                      <span className="font-mono text-xs text-foreground/70">{p.path}</span>
                      <span className="truncate text-xs text-muted-foreground/50">{p.type}</span>
                    </button>
                  ))}
                </div>
              )
            })
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
