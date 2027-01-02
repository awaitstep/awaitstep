import type { ReactNode } from 'react'
import { Check, Clock, Lock, X } from 'lucide-react'
import { AuthCard } from '../ui/auth-card'

/** The square before the title on these pages. */
export function OutcomeTile({ children }: { children: ReactNode }) {
  return (
    <span
      aria-hidden="true"
      className="flex size-12 shrink-0 items-center justify-center rounded-xl border border-border bg-muted text-foreground [&_svg]:size-5.5"
    >
      {children}
    </span>
  )
}

/** What the grant gave, on the way back to the app. */
export interface GrantSummary {
  where: string
  can: string
  until: string
}

export function AllowedView({ app, summary }: { app: string; summary: GrantSummary }) {
  return (
    <AuthCard
      width="md"
      avatar={
        <OutcomeTile>
          <Check />
        </OutcomeTile>
      }
      title={`Returning you to ${app}…`}
      lead="It finishes connecting on its own page. Nothing to do here."
    >
      <dl className="flex flex-col rounded-md border border-border text-sm">
        <dt className="px-4 py-3 text-xs font-medium text-muted-foreground">What it got</dt>
        <SummaryRow label="Where" value={summary.where} />
        <SummaryRow label="Can" value={summary.can} />
        <SummaryRow label="Until" value={summary.until} />
      </dl>
    </AuthCard>
  )
}

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid grid-cols-[88px_1fr] gap-3 border-t border-border px-4 py-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-foreground">{value}</dd>
    </div>
  )
}

export function DeniedView({ app }: { app: string }) {
  return (
    <AuthCard
      width="md"
      avatar={
        <OutcomeTile>
          <X />
        </OutcomeTile>
      }
      title={`Returning you to ${app}…`}
      lead={`You said no, so nothing was shared. To try again, connect from ${app}.`}
    />
  )
}

export function ExpiredView({ app }: { app: string }) {
  return (
    <AuthCard
      width="md"
      avatar={
        <OutcomeTile>
          <Clock />
        </OutcomeTile>
      }
      title="This request is too old"
      lead={`Nothing was shared. Go back to ${app} and connect again; it opens a fresh page.`}
    />
  )
}

interface NowhereViewProps {
  app: string
  org: string
  /** The organization has no project yet and this person may create one. */
  noProjects?: boolean
  /** "Switch organization" and "Go back to <app>". */
  actions: ReactNode
}

export function NowhereView({ app, org, noProjects = false, actions }: NowhereViewProps) {
  return (
    <AuthCard
      width="md"
      avatar={
        <OutcomeTile>
          <Lock />
        </OutcomeTile>
      }
      title={noProjects ? `${org} has no projects yet` : `You can’t give ${app} access in ${org}`}
      lead={
        noProjects
          ? `${app} works in a project. Create one in ${org}, then connect again.`
          : `That takes a role in a project or workspace. Ask an admin of ${org}, or switch to another organization.`
      }
      actions={actions}
    />
  )
}

/** Signed in, but in no organization: there is nowhere to give access. */
export function NoOrganizationView({ app, actions }: { app: string; actions: ReactNode }) {
  return (
    <AuthCard
      width="md"
      avatar={
        <OutcomeTile>
          <Lock />
        </OutcomeTile>
      }
      title={`You can’t give ${app} access yet`}
      lead="You’re not in an organization. Create one or join one first."
      actions={actions}
    />
  )
}
