import { Character } from './character'

/** Why there is no chat to have here. */
export function DockNotice({ kind }: { kind: 'off' | 'viewer' }) {
  const off = kind === 'off'
  return (
    <div className="m-auto flex flex-col items-center px-6 text-center">
      {off && <Character mood="zz" className="mb-4 size-24" />}
      <p className="text-sm font-semibold">
        {off ? 'The Assistant is off' : 'You can’t build workflows yet'}
      </p>
      {!off && (
        <p className="pt-1 text-sm text-muted-foreground">
          Ask an admin for the Editor role in a workspace.
        </p>
      )}
    </div>
  )
}
