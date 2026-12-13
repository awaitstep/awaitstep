import { createContext, useContext, type ReactNode } from 'react'
import { PLAIN_FILE_LABELS, type FileLabels } from '../../lib/ide/step-labels'

const FileLabelsContext = createContext<FileLabels | null>(null)

/** Shows step files by their step's name everywhere in the workspace. */
export function FileLabelsProvider({
  value,
  children,
}: {
  value: FileLabels
  children: ReactNode
}) {
  return <FileLabelsContext.Provider value={value}>{children}</FileLabelsContext.Provider>
}

/** Outside the workspace (a preview, a test) every file shows its own name. */
export function useFileLabel(): FileLabels {
  return useContext(FileLabelsContext) ?? PLAIN_FILE_LABELS
}

/** The workspace's labels, or null outside it (the canvas works a step's label out itself). */
export function useWorkspaceFileLabels(): FileLabels | null {
  return useContext(FileLabelsContext)
}
