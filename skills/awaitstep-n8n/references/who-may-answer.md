# Who may answer a Wait

n8n makes a signed address for each run (`$execution.resumeUrl`). An AwaitStep
workflow has one address, and the Worker answers its `send-event` body for
anyone who names a run's id. Use this file when the event is a decision, when
the n8n Wait had `incomingAuthentication`, or when an email holds the address.

**A check in `handlers/fetch.ts` is not enough by itself.** The Worker answers
`send-event` before the handler runs, until the handler imports `sendEvent` or
`getInstance` from `#awaitstep/workflow`. From then on the handler gets every
request, and must answer that body itself: passed on, it would start a new run.

## Links in an email

Sign the run's id and the answer together, in a project file that the step and
the handler both import. `APPROVAL_SECRET` is a new secret variable: a long
random value that the user sets.

`lib/approval.ts`:

```ts
const encoder = new TextEncoder()

async function key(secret: string | undefined, use: 'sign' | 'verify') {
  if (!secret) throw new Error('APPROVAL_SECRET is not set')
  const hmac = { name: 'HMAC', hash: 'SHA-256' }
  return crypto.subtle.importKey('raw', encoder.encode(secret), hmac, false, [use])
}

export async function sign(secret: string | undefined, run: string, answer: string) {
  const bytes = await crypto.subtle.sign(
    'HMAC',
    await key(secret, 'sign'),
    encoder.encode(`${run}.${answer}`),
  )
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('')
}

export async function isSigned(
  secret: string | undefined,
  run: string,
  answer: string,
  signature: string,
) {
  if (!/^[0-9a-f]{64}$/.test(signature)) return false
  const bytes = Uint8Array.from(signature.match(/../g) ?? [], (pair) => parseInt(pair, 16))
  return crypto.subtle.verify(
    'HMAC',
    await key(secret, 'verify'),
    bytes,
    encoder.encode(`${run}.${answer}`),
  )
}
```

The step that sends the email makes one link for each answer. `PUBLIC_URL` is a
variable with the Worker's address, which the user knows after the first deploy:

```ts
import { sign } from '#app/lib/approval'

const run = event.instanceId
const link = async (answer: string) =>
  `${env.PUBLIC_URL}/decide?run=${run}&answer=${answer}&signature=${await sign(env.APPROVAL_SECRET, run, answer)}`
```

`handlers/fetch.ts`. An email scanner opens links too, so the link shows a button
and only the button answers:

```ts
import httpTrigger from '#awaitstep/trigger'
import { getInstance } from '#awaitstep/workflow'
import type { FetchContext } from '#awaitstep/runtime'
import type { Env } from '#awaitstep/env'
import { isSigned } from '#app/lib/approval'

function page(html: string, status = 200): Response {
  const headers = { 'content-type': 'text/html; charset=utf-8', 'referrer-policy': 'no-referrer' }
  return new Response(html, { status, headers })
}

async function answerRun(env: Env, run: string, payload: unknown) {
  try {
    const instance = await getInstance(env, run)
    if (!instance) return 'closed'
    const { status } = await instance.status()
    if (['complete', 'errored', 'terminated'].includes(status)) return 'closed'
    await instance.sendEvent('refund-decision', payload)
    return 'sent'
  } catch {
    return 'failed'
  }
}

export default async function (context: FetchContext<Env>): Promise<Response> {
  const { env, request } = context
  const url = new URL(request.url)
  if (url.pathname === '/decide') {
    const run = url.searchParams.get('run') ?? ''
    const answer = url.searchParams.get('answer') ?? ''
    const signature = url.searchParams.get('signature') ?? ''
    if (!(await isSigned(env.APPROVAL_SECRET, run, answer, signature))) {
      return page("<p>This link isn't valid.</p>", 403)
    }
    if (request.method !== 'POST') {
      return page(`<form method="post"><button>Answer: ${answer}</button></form>`)
    }
    const result = await answerRun(env, run, { answer })
    if (result === 'closed') return page('<p>This request is already closed.</p>', 410)
    if (result === 'failed') return page("<p>Couldn't send your answer. Try again.</p>", 502)
    return page('<p>Thank you, your answer was sent.</p>')
  }

  // Nobody sends events with a run's id alone.
  const sent: unknown = await request
    .clone()
    .json()
    .catch(() => null)
  const body = sent as { action?: unknown; instanceId?: unknown; payload?: unknown } | null
  const action = body?.action ?? url.searchParams.get('action')
  if (action === 'send-event') return Response.json({ error: 'Unauthorized' }, { status: 401 })
  return httpTrigger(context)
}
```

- `refund-decision` is the Wait's `eventType`, and the answer is
  `<wait>.payload.answer`.
- A link stays good while the run waits. In a loop that asks again, an older
  email answers the newest question, and a second click is kept for the next
  Wait of that type. When that matters, sign the round too.
- The step must not return the links: a step's value is stored with the run.
- `httpTrigger` still shows a run's status and result to anyone with its id
  (`GET ?instanceId=`), and a test session reads it there. Keep private values
  out of the result, or answer that request with a 404 before the deploy.

## A caller that is a program

The simplest is no public address: with the Worker's own URL turned off, the
caller sends the event to `POST /api/run/<workflow id>` with an AwaitStep API
key, and nobody else can. When the Worker needs its URL, give the caller a
secret instead of a link. In the handler above, replace the `401`
line; `EVENT_TOKEN` is a secret variable:

```ts
if (action === 'send-event') {
  const token = env.EVENT_TOKEN
  if (!token || request.headers.get('authorization') !== `Bearer ${token}`) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const result = await answerRun(env, String(body?.instanceId ?? ''), body?.payload)
  if (result === 'closed')
    return Response.json({ error: 'No such run is waiting' }, { status: 404 })
  if (result === 'failed')
    return Response.json({ error: "Couldn't send the event" }, { status: 502 })
  return Response.json({ ok: true })
}
```

## Tell the user

- Which variables to set, and that `PUBLIC_URL` needs a second deploy.
- A test session's own way to send an event is refused by the handler too: open
  the link, or send the token, against the test's address.
- Runs that wait in n8n finish there. Their emailed addresses do not move.
