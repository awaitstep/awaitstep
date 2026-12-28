import { useId, useRef, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import {
  useFirstProjectPath,
  useNameFirstProject,
  useOffersFirstModel,
} from '../../data/dashboard/onboarding'
import { failureText } from '../../lib/action-toast'
import { organizationModel } from '../../lib/assistant/model-home'
import { orgPath, projectWorkspacesPath, type ProjectSlugs } from '../../lib/dashboard-paths'
import { cn } from '../../lib/utils'
import { useModelPickStore } from '../../stores/model-pick-store'
import { ModelDialog } from '../assistant/model-dialog'
import { AuthLayout } from '../shell/auth-layout'
import { Button } from '../ui/button'
import { takeFirstProject, type FirstProject } from './first-project'
import { GoTo } from './go-to'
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
  if (first.asked) return <OpenProject first={first} moved />
  return <WelcomeChat first={first} name={user.name?.trim().split(/\s+/)[0] ?? ''} />
}

/** For a ref: gives the element the keyboard as it appears. */
function focusOnce(element: HTMLElement | null) {
  element?.focus()
}

/** On to the project; `moved` when a rename may have changed its address without this page knowing. */
function OpenProject({ first, moved }: { first: FirstProject; moved: boolean }) {
  const address = useFirstProjectPath(first, moved)
  if (address.isLoading) return null
  if (address.isError) return <GoTo href={orgPath(first.org)} />
  return (
    <GoTo
      href={projectWorkspacesPath({ org: first.org, project: address.data ?? first.project })}
    />
  )
}

function WelcomeChat({ first, name }: { first: FirstProject; name: string }) {
  const { org } = first
  const navigate = useNavigate()
  const model = useOffersFirstModel(org)
  const naming = useNameFirstProject(first)
  // What the project is called was settled; the default says nothing.
  const [settled, setSettled] = useState(false)
  const [failed, setFailed] = useState(false)
  const [skipped, setSkipped] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const connectRef = useRef<HTMLButtonElement>(null)
  const questionId = useId()
  const said = naming.isSuccess ? naming.variables.name : null
  // Connecting one ends the offer before its window has closed.
  const offers = settled && (model.data === true || connecting)
  const leaves = skipped || (settled && !model.isPending && !offers)

  function handleName(typed: string) {
    naming.mutate(
      { name: typed, again: failed },
      {
        onSuccess: (slug) => {
          setFailed(false)
          setSettled(true)
          // A reload opens the project where it is now.
          void navigate({
            to: '/welcome',
            search: { project: startedProjectParam({ org, project: slug }) },
            replace: true,
          })
        },
        onError: () => setFailed(true),
      },
    )
  }

  function handleDefault() {
    setSettled(true)
  }

  function handleConnect() {
    setConnecting(true)
  }

  function handleConnected(id?: string) {
    if (id) useModelPickStore.getState().pick(org, { id })
    setSkipped(true)
  }

  function handleCloseDialog() {
    setConnecting(false)
    // The window has no trigger of its own to give the keyboard back to.
    requestAnimationFrame(() => connectRef.current?.focus())
  }

  function handleSkipAll() {
    setSkipped(true)
  }

  return (
    <AuthLayout>
      <div aria-hidden="true" className="steppy-wave" />
      <div
        className={cn(
          'steppy-chat min-h-[338px] w-full max-w-[380px]',
          !offers ? 'pt-[89px]' : said === null && 'pt-[30px]',
        )}
      >
        <SteppySays mood="hi" newest={!offers}>
          <h1 className="mb-1 text-lg font-semibold leading-snug [overflow-wrap:anywhere]">
            {name ? `Hi ${name}, I’m Steppy` : 'Hi, I’m Steppy'}
          </h1>
          <p id={questionId}>I’m AwaitStep’s assistant. What should we call your first project?</p>
        </SteppySays>
        {!offers && (
          <ProjectNameForm
            questionId={questionId}
            saving={naming.isPending}
            leaving={settled}
            error={failureText(naming.error, 'Couldn’t save the name. Try again.')}
            onEdit={naming.reset}
            onSubmit={handleName}
            onDefault={handleDefault}
          />
        )}
        {offers && said !== null && (
          <p className="steppy-reply ml-auto mt-3.5 w-fit max-w-[70%] rounded-2xl rounded-br-sm bg-primary px-3.5 py-2.5 text-sm font-medium text-primary-foreground [overflow-wrap:anywhere]">
            {said}
          </p>
        )}
        {offers && (
          <SteppySays mood="yay" newest className="mt-3.5">
            {/* The message takes the focus, not its link: a second Enter would open the window. */}
            <p ref={focusOnce} tabIndex={-1} className="outline-none">
              An AI model gives me superpowers. With one, I can build, change and explain your
              workflows. You bring your own API key.
            </p>
            <Button
              ref={connectRef}
              variant="link"
              className="mt-1 px-0 underline"
              onClick={handleConnect}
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
      {leaves && (
        <OpenProject
          first={naming.data ? { ...first, project: naming.data } : first}
          moved={failed}
        />
      )}
    </AuthLayout>
  )
}
