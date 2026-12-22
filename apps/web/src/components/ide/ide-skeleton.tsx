import { Bone } from '../ui/skeletons'

export function IdeSkeleton() {
  return (
    <div className="fixed inset-0 flex flex-col overflow-hidden bg-background">
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-border bg-card px-4">
        <div className="flex items-center gap-2">
          <Bone className="h-8 w-8 rounded-md" />
          <div className="h-5 w-px bg-muted/70" />
          <Bone className="h-4 w-32" />
          <Bone className="h-4 w-10 bg-muted/25" />
        </div>
        <Bone className="h-8 w-36 rounded-md" />
        <div className="flex items-center gap-1.5">
          <Bone className="h-8 w-28 rounded-md" />
          <Bone className="h-8 w-[5.5rem] rounded-md" />
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        <aside className="flex w-[18%] min-w-[180px] shrink-0 flex-col border-r border-border bg-card">
          <div className="flex h-11 shrink-0 items-center gap-4 border-b border-border px-4">
            <Bone className="h-3 w-10" />
            <Bone className="h-3 w-8 bg-muted/25" />
            <Bone className="h-3 w-12 bg-muted/25" />
          </div>
          <div className="flex-1 space-y-4 p-4">
            {[0, 1, 2, 3].map((row) => (
              <div key={row} className="flex items-center gap-2">
                <Bone className="size-5 rounded" />
                <Bone className="h-3 w-24" />
              </div>
            ))}
          </div>
          <div className="flex gap-1.5 border-t border-border p-2">
            <Bone className="h-8 flex-1 rounded-md" />
            <Bone className="h-8 flex-1 rounded-md" />
          </div>
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex h-11 shrink-0 items-center border-b border-border bg-card px-3">
            <Bone className="h-3 w-24" />
          </div>
          <div className="flex-1 bg-editor p-4">
            <div className="space-y-2.5">
              <Bone className="h-2.5 w-2/5 bg-muted/25" />
              <Bone className="h-2.5 w-3/5 bg-muted/20" />
              <Bone className="h-2.5 w-1/3 bg-muted/20" />
              <Bone className="h-2.5 w-1/2 bg-muted/25" />
              <Bone className="h-2.5 w-2/5 bg-muted/20" />
            </div>
          </div>
        </div>
      </div>
      <div className="h-8 shrink-0 border-t border-border bg-card" />
    </div>
  )
}
