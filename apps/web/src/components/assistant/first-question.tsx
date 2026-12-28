import { Character } from './character'

interface FirstQuestionProps {
  /** Without one it says who it is, and asks what to build. */
  question?: string
  /** What the question is about. */
  about?: string
}

/** What a chat opens with, before anything was said. */
export function FirstQuestion({
  question,
  about = question ? undefined : 'I’m Steppy, AwaitStep’s assistant.',
}: FirstQuestionProps) {
  return (
    <div className="m-auto flex max-w-full flex-col items-center gap-4 px-6 text-center">
      <Character looks className="size-24 animate-in fade-in-0 zoom-in-95 duration-300" />
      <p className="text-xl font-semibold">{question ?? 'What are we building today?'}</p>
      {about && (
        <p className="-mt-1.5 max-w-full truncate text-sm text-muted-foreground">{about}</p>
      )}
    </div>
  )
}
