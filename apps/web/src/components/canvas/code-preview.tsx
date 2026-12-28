import { Suspense } from 'react'
import { AlertTriangle, Code2, Copy, X } from 'lucide-react'
import { actionToast } from '../../lib/action-toast'
import { fileLanguage } from '../../lib/ide/file-tree'
import { copyToClipboard } from '../../lib/utils'
import { READONLY_EDITOR_OPTIONS } from '../../lib/monaco/options'
import { configureMonaco } from '../../lib/monaco/setup'
import { useMonacoTheme } from '../../lib/monaco/theme'
import { useGeneratedEntry } from '../../hooks/use-generated-entry'
import { MonacoEditor } from '../../lib/monaco/runtime'
import { Button } from '../ui/button'

interface CodePreviewProps {
  onClose: () => void
}

/**
 * The generated graph module, read-only, in a panel beside the canvas.
 *
 * It is generated from the graph on screen, so it moves with the canvas rather
 * than with the last save. It is always the provider-neutral
 * `awaitstep/workflow.ts` / `awaitstep/function.ts`; deploy entries and
 * platform adapters are not shown here.
 *
 * The editor gets its own model, not the code workspace's project model: this
 * is a detached view of one generated file, and the workspace's language
 * service owns the live project. Unresolved imports stay quiet through the
 * shared Monaco configuration, which mutes the "cannot find module" class for
 * code that is shown outside the project.
 */
export function CodePreview({ onClose }: CodePreviewProps) {
  const monacoTheme = useMonacoTheme()
  const { path, source, error } = useGeneratedEntry()

  function handleCopy() {
    if (source === null) return
    void copyToClipboard(source)
      .then(() => actionToast.success('Code copied'))
      .catch(() => actionToast.error('Couldn’t copy the code'))
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/60 py-2 pl-3 pr-2">
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="text-xs font-semibold text-foreground">Generated code</span>
          <span className="truncate text-2xs text-muted-foreground">
            {path !== null && <span className="font-mono">{path} · </span>}
            Read-only
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-1">
          {source !== null && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleCopy}
              className="h-7 gap-1 px-2 text-xs"
            >
              <Copy className="size-3" aria-hidden="true" />
              Copy
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onClose}
            title="Close"
            aria-label="Close generated code"
            className="size-7 text-muted-foreground"
          >
            <X className="size-3.5" aria-hidden="true" />
          </Button>
        </span>
      </div>
      <div className="min-h-0 flex-1">
        {error !== null ? (
          <PreviewMessage
            icon={<AlertTriangle className="mb-1 h-5 w-5 text-status-warning/60" />}
            title="Couldn’t generate code"
            body={error}
          />
        ) : path === null ? (
          <PreviewMessage
            icon={<Code2 className="mb-1 h-5 w-5 text-muted-foreground/30" />}
            title="Nothing to preview yet"
            body="Add a node to the canvas to see the code it generates."
          />
        ) : source === null ? (
          <PreviewMessage
            icon={<Code2 className="mb-1 h-5 w-5 text-muted-foreground/30" />}
            title="No generated code"
            body={`The generated bundle has no ${path}.`}
          />
        ) : (
          <Suspense fallback={<div className="h-full bg-editor" />}>
            <MonacoEditor
              height="100%"
              // A model of its own: the code workspace's model for this path is
              // the saved project, not this live preview.
              path={`inmemory://code-preview/${encodeURIComponent(path)}`}
              language={fileLanguage(path)}
              value={source}
              theme={monacoTheme}
              options={{ ...READONLY_EDITOR_OPTIONS, ariaLabel: 'Generated code' }}
              saveViewState={false}
              beforeMount={configureMonaco}
            />
          </Suspense>
        )}
      </div>
    </div>
  )
}

function PreviewMessage({
  icon,
  title,
  body,
}: {
  icon: React.ReactNode
  title: string
  body: string
}) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-1.5 px-6 text-center">
      {icon}
      <p className="text-xs font-medium text-muted-foreground">{title}</p>
      <p className="max-w-md break-words text-2xs text-muted-foreground">{body}</p>
    </div>
  )
}
