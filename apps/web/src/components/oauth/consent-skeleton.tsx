import { Bone, LoadingRegion } from '../ui/skeletons'

/** The consent form's shape while its places load: same column, same rows, so nothing jumps. */
export function ConsentSkeleton() {
  return (
    <div className="w-full max-w-[460px]">
      <LoadingRegion label="Loading the access request">
        <div className="flex flex-col gap-4.5">
          <div className="flex items-center gap-2.5">
            <Bone className="size-12 rounded-xl" />
            <Bone className="h-1 w-6 bg-muted/25" />
            <Bone className="size-12 rounded-xl" />
          </div>
          <div className="flex flex-col gap-2">
            <Bone className="h-6 w-4/5" />
            <Bone className="h-3.5 w-48 bg-muted/25" />
            <Bone className="h-3.5 w-72 bg-muted/25" />
          </div>
        </div>
        <div className="flex flex-col gap-2">
          <Bone className="h-3.5 w-24" />
          <Bone className="h-12 w-full rounded-md" />
          <Bone className="h-3 w-56 bg-muted/20" />
        </div>
        <div className="flex flex-col gap-2">
          <Bone className="h-3.5 w-28" />
          {[0, 1, 2, 3].map((row) => (
            <Bone key={row} className="h-15 w-full rounded-md bg-muted/25" />
          ))}
        </div>
        <div className="flex flex-col gap-3">
          <div className="flex gap-2.5">
            <Bone className="h-10 flex-1 rounded-md" />
            <Bone className="h-10 flex-1 rounded-md" />
          </div>
          <Bone className="h-3 w-64 bg-muted/20" />
        </div>
      </LoadingRegion>
    </div>
  )
}
