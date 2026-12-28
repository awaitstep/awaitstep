import { useRef, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import type { AssistantStatus } from '@awaitstep/ir'
import { useAssistantStatus } from '../../data/dashboard/assistant-chats'
import { useNameFirstProject } from '../../data/dashboard/onboarding'
import { failureText } from '../../lib/action-toast'
import { organizationModel } from '../../lib/assistant/model-home'
import { projectWorkspacesPath, type ProjectSlugs } from '../../lib/dashboard-paths'
import { cn } from '../../lib/utils'
import { useModelPickStore } from '../../stores/model-pick-store'
import { ModelDialog } from '../assistant/model-dialog'
import { AuthLayout } from '../shell/auth-layout'
import { Button } from '../ui/button'
import { takeFirstProject, type FirstProject } from './first-project'
import { GoTo } from './go-to'
import { leaveFirstRun } from './leave-first-run'
import { startedProjectParam } from './onboarding-steps'
import { ProjectNameForm } from './project-name-form'
import { SteppySays } from './steppy-says'

interface SteppyWelcomeProps {
  user: { name?: string | null }
  project: ProjectSlugs
}

/** The last first-run screen: Steppy asks what to call the first project, then offers to connect a model. */
export function SteppyWelcome({ user, project }: SteppyWelcomeProps) {
  const [first] = useState(() => takeFirstProject(project))
  if (!first) return <GoTo href={projectWorkspacesPath(project)} />
  return <WelcomeChat first={first} name={user.name?.trim().split(/\s+/)[0] ?? ''} />
}

/** Nothing answers yet, and this person can change that. */
function lacksModel(status: AssistantStatus | undefined): boolean {
  return (
    status !== undefined &&
    status.canManage &&
    !status.off &&
    !status.providersOff &&
    status.models.length === 0
  )
}

function WelcomeChat({ first, name }: { first: FirstProject; name: string }) {
  const { org } = first
  const navigate = useNavigate()
  const status = useAssistantStatus(org)
  const naming = useNameFirstProject(first)
  // What the project is called was settled; the default says nothing.
  const [settled, setSettled] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const connectRef = useRef<HTMLButtonElement>(null)
  const said = naming.isSuccess ? naming.variables : null
  const path = projectWorkspacesPath({ org, project: naming.data ?? first.project })
  // Connecting one ends the offer before its window has closed.
  const offers = settled && (lacksModel(status.data) || connecting)
  const done = settled && !status.isPending && !offers

  function handleName(typed: string) {
    naming.mutate(typed, {
      onSuccess: (slug) => {
        setSettled(true)
        // A reload opens the project where it is now.
        void navigate({
          to: '/welcome',
          search: { project: startedProjectParam({ org, project: slug }) },
          replace: true,
        })
      },
    })
  }

  function handleDefault() {
    setSettled(true)
  }

  function handleConnect() {
    setConnecting(true)
  }

  function handleConnected(id?: string) {
    if (id) useModelPickStore.getState().pick(org, { id })
    leaveFirstRun(path)
  }

  function handleCloseDialog() {
    setConnecting(false)
    // The window has no trigger of its own to give the keyboard back to.
    requestAnimationFrame(() => connectRef.current?.focus())
  }

  function handleSkipAll() {
    leaveFirstRun(path)
  }

  return (
    <AuthLayout>
      <div aria-hidden="true" className="steppy-wave" />
      <div
        aria-live="polite"
        className={cn(
          'steppy-chat min-h-[338px] w-full max-w-[380px]',
          !offers ? 'pt-[89px]' : said === null && 'pt-[30px]',
        )}
      >
        <SteppySays mood="hi" newest={!offers}>
          <h1 className="mb-1 text-lg font-semibold leading-snug [overflow-wrap:anywhere]">
            {name ? `Hi ${name}, I’m Steppy` : 'Hi, I’m Steppy'}
          </h1>
          <p>I’m AwaitStep’s assistant. What should we call your first project?</p>
        </SteppySays>
        {!settled && (
          <ProjectNameForm
            saving={naming.isPending}
            error={failureText(naming.error, 'Couldn’t save the name. Try again.')}
            onEdit={naming.reset}
            onSubmit={handleName}
            onDefault={handleDefault}
          />
        )}
        {said !== null && (
          <p className="steppy-reply ml-auto mt-3.5 w-fit max-w-[70%] rounded-2xl rounded-br-sm bg-primary px-3.5 py-2.5 text-sm font-medium text-primary-foreground [overflow-wrap:anywhere]">
            {said}
          </p>
        )}
        {offers && (
          <SteppySays mood="yay" newest className="mt-3.5">
            <p>
              An AI model gives me superpowers. With one, I can build, change and explain your
              workflows. You bring your own API key.
            </p>
            <Button
              ref={connectRef}
              variant="link"
              className="mt-1 px-0 underline"
              onClick={handleConnect}
              autoFocus
            >
              Connect a model
            </Button>
          </SteppySays>
        )}
      </div>
      <div className="fixed inset-x-0 bottom-2 flex justify-center sm:bottom-8">
        <Button
          variant="ghost"
          className="text-muted-foreground"
          onClick={handleSkipAll}
          disabled={naming.isPending}
        >
          Skip all
        </Button>
      </div>
      {connecting && (
        <ModelDialog
          home={organizationModel(org)}
          model={null}
          short
          submitLabel="Connect"
          onSaved={handleConnected}
          onClose={handleCloseDialog}
        />
      )}
      {done && <GoTo href={path} />}
    </AuthLayout>
  )
}
