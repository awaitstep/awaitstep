import { describe, expect, it } from 'vitest'
import { formatClock, formatDay, formatWhen, initials, runStrip } from '../fragments.js'
import { weekRange } from '../weekly.js'
import {
  renderAccessRequestEmail,
  renderInvitationEmail,
  renderInviteRequestEmail,
  renderKeyExpiringEmail,
  renderMagicLinkEmail,
  renderNewSignInEmail,
  renderRunFailedEmail,
  renderWeeklyEmail,
  renderWelcomeEmail,
} from '../index.js'

const noTokens = (html: string) => expect(html).not.toMatch(/__[A-Z_]+__/)

describe('T1 sign-in link', () => {
  it('names the address, the link, and what the request came from', async () => {
    const { html, text, subject } = await renderMagicLinkEmail({
      url: 'https://app.test/auth/magic?token=abc',
      to: 'daniel@acme.test',
      device: 'Chrome on macOS',
      near: 'Amsterdam, NL',
      requestedAt: '2026-10-31T18:02:00Z',
      timeZone: 'Europe/Amsterdam',
    })
    expect(subject).toBe('Sign in to AwaitStep')
    expect(text).toContain('Signing in as daniel@acme.test. The link works once, for 5 minutes.')
    expect(text).toContain('Requested from Chrome on macOS')
    expect(text).toContain('Near Amsterdam, NL (approximate)')
    expect(text).toMatch(/When 31 Oct 2026, 19:02 (CET|GMT\+1)/)
    expect(html).toContain('href="https://app.test/auth/magic?token=abc"')
    noTokens(html)
  })

  it('leaves the request rows and the address line out when nothing is known', async () => {
    const { text, html } = await renderMagicLinkEmail({ url: 'https://app.test/x' })
    expect(text).not.toContain('Requested from')
    expect(text).not.toContain('Sent to')
    expect(text).toContain('This link works once, for 5 minutes.')
    noTokens(html)
  })
})

describe('T2 invitation', () => {
  const base = {
    url: 'https://app.test/invite/1',
    orgName: 'Acme Inc',
    inviterName: 'Ama Mensah',
    role: 'editor',
    place: null,
    expiresAt: '2030-11-01T00:00:00Z',
  }

  it('says who invited, where the invite leads and how to accept it', async () => {
    const { text, subject, html } = await renderInvitationEmail({
      ...base,
      workspaceName: 'Sales',
      projectName: 'Project 101',
      to: 'daniel@acme.test',
    })
    expect(subject).toBe('Ama Mensah invited you to Acme Inc on AwaitStep')
    expect(text).toMatch(/^Ama Mensah invited you to join\n+Join Acme Inc on AwaitStep$/m)
    expect(text).toContain('Organization Acme Inc')
    expect(text).toContain('Workspace Sales in Project 101')
    expect(text).toContain('Your role Editor')
    expect(text).toContain('Invited email daniel@acme.test')
    expect(text).toMatch(/^Expires 1 Nov 2030\.$/m)
    expect(html).toContain('You’ll join Sales as an editor. Expires 1 Nov 2030.')
    expect(text.split('daniel@acme.test')).toHaveLength(2) // said once
    noTokens(html)
  })

  it('words an org-wide role without a place', async () => {
    const { text, html } = await renderInvitationEmail({ ...base, role: 'admin' })
    expect(html).toContain('You’ll join as an admin.')
    expect(text).toContain('Your role Admin')
    expect(text).not.toMatch(/Workspace|Project|Access|Invited email/)
  })

  it('escapes the inviter and the organization', async () => {
    const { html } = await renderInvitationEmail({
      ...base,
      inviterName: '<img src=x onerror=1>',
      orgName: '<b>Org</b>',
    })
    expect(html).not.toContain('<img src=x')
    expect(html).not.toContain('<b>Org</b>')
    noTokens(html)
  })
})

describe('T3 access request', () => {
  it('names the asker, their message and one way to the request', async () => {
    const { html, text, subject } = await renderAccessRequestEmail({
      url: 'https://app.test/acme/inbox',
      askerName: 'Daniel Kim',
      askerEmail: 'daniel@acme.test',
      workspaceName: 'IT',
      projectName: 'Project 101',
      requestedRole: 'viewer',
      message: 'Need to check the provisioning runs.',
      to: 'admin@acme.test',
    })
    expect(subject).toBe('Daniel Kim asked to join IT')
    expect(text).toContain('Daniel Kim is asking to join IT')
    expect(text).toContain('Nothing changes until you decide.')
    expect(text).toContain('Person Daniel Kim daniel@acme.test')
    expect(text).toContain('Workspace IT in Project 101')
    expect(text).toContain('Role asked for Viewer')
    expect(text).toContain('Message “Need to check the provisioning runs.”')
    expect(text).toContain('Open request (https://app.test/acme/inbox)')
    expect(text).not.toMatch(/Approve|Decline/)
    expect(text).toContain('Sent because you manage access to IT.')
    expect(text).toContain('Needs your decision')
    noTokens(html)
  })

  it('words an edit request for a Viewer as asking for edit access', async () => {
    const { text, subject } = await renderAccessRequestEmail({
      url: 'https://app.test/acme/inbox',
      askerName: 'Priya Shah',
      workspaceName: 'Sales',
      projectName: 'Project 101',
      kind: 'edit',
    })
    expect(subject).toBe('Priya Shah asked for edit access to Sales')
    expect(text).toContain('Priya Shah wants edit access to Sales')
    expect(text).toContain('They can view Sales today.')
    expect(text).toContain('Project Project 101')
    expect(text).toContain('Role Viewer · today')
    expect(text).not.toMatch(/Role asked for|Message|Person/)
  })

  it('puts an edit request’s message in a paragraph of its own, escaped', async () => {
    const { html, text } = await renderAccessRequestEmail({
      url: 'https://app.test/acme/inbox',
      askerName: 'Priya Shah',
      askerEmail: 'priya@acme.test',
      workspaceName: 'Sales',
      kind: 'edit',
      message: 'Fix <b>the</b> step',
    })
    expect(text).toContain('“Fix <b>the</b> step”')
    expect(html).not.toContain('<b>the</b>')
    expect(text).toContain('Email priya@acme.test')
  })
})

describe('T4 workflow failing', () => {
  const base = {
    url: 'https://app.test/runs',
    workflowName: 'Lead enrichment',
    stepName: 'Fetch company',
    placeName: 'Project 101 · Sales',
  }

  it('counts the failures, shows the error and the way to the workflow', async () => {
    const { html, text, subject } = await renderRunFailedEmail({
      ...base,
      projectName: 'Project 101',
      workspaceName: 'Sales',
      failedRuns: 3,
      recentRuns: 4,
      errorMessage: '502 Bad Gateway',
      lastFailure: '5 minutes ago',
      workflowUrl: 'https://app.test/wf',
    })
    expect(subject).toBe('Lead enrichment failed 3 times in the last hour')
    expect(text).toMatch(
      /^Alert\nFailing\n+Lead enrichment is failing\n3 of the last 4 runs failed\.$/m,
    )
    expect(text).toContain('Workflow Lead enrichment')
    expect(text).toContain('Workspace Sales in Project 101')
    expect(text).toContain('Failing step Fetch company')
    expect(text).toContain('Last failure 5 minutes ago')
    expect(html).toMatch(/class="ae-danger"[^>]*color:#BB061E/)
    expect(text).toContain('Error 502 Bad Gateway')
    expect(text).toContain('See failed runs (https://app.test/runs)')
    expect(html).toContain('href="https://app.test/wf"')
    noTokens(html)
  })

  it('promises no recovery mail and does not call one failure "failing"', async () => {
    const { text } = await renderRunFailedEmail(base)
    expect(text).not.toMatch(/recovers|is failing|from now on/)
  })

  it('sends the recovery as its own state', async () => {
    const { html, text, subject } = await renderRunFailedEmail({ ...base, state: 'recovered' })
    expect(subject).toBe('Lead enrichment recovered')
    expect(text).toContain('are passing again')
    expect(text).toContain('Recovered')
    expect(html).toContain('class="ae-ok"')
    expect(html).not.toContain('class="ae-danger"')
    expect(text).not.toContain('Error')
    expect(text).not.toContain('At most one email')
    noTokens(html)
  })
})

describe('T5 API key expiring', () => {
  const base = {
    url: 'https://app.test/keys/new',
    keyName: 'Read-only dashboard',
    daysLeft: 3,
    expiresAt: '2030-11-03T00:00:00Z',
  }

  it('says when it stops working and how to replace it', async () => {
    const { html, text, subject } = await renderKeyExpiringEmail({
      ...base,
      keyPrefix: 'as_live_8f3k…',
      reaches: 'Project 101 · read only',
      lastUsed: '2 hours ago',
      reviewUrl: 'https://app.test/keys/1',
      to: 'daniel@acme.test',
    })
    expect(subject).toBe('API key “Read-only dashboard” expires in 3 days')
    expect(text).toContain('Your API key expires in 3 days')
    expect(text).toContain('Requests with this key stop working on 3 Nov 2030, 00:00 UTC.')
    expect(text).toContain('Key Read-only dashboard')
    expect(text).toContain('Create replacement (https://app.test/')
    expect(text).toContain('Reaches Project 101 read only')
    expect(text).not.toContain('Sent ')
    expect(html).toContain('href="https://app.test/keys/1"')
    noTokens(html)
  })

  it('speaks of one day in the singular and a key never used as such', async () => {
    const { text, subject } = await renderKeyExpiringEmail({ ...base, daysLeft: 1 })
    expect(subject).toContain('expires in 1 day')
    expect(text).toContain('Last used Never')
  })
})

describe('T6 new sign-in', () => {
  it('tells the device, the place and the time, and offers the sessions page', async () => {
    const { html, text, subject } = await renderNewSignInEmail({
      url: 'https://app.test/account/sessions',
      device: 'Chrome on Windows 11',
      near: 'Rotterdam, NL',
      signedInAt: '2026-10-31T17:47:00Z',
      method: 'GitHub',
      to: 'daniel@acme.test',
    })
    expect(subject).toBe('New sign-in to AwaitStep from Chrome on Windows 11')
    expect(text).toContain('Device Chrome on Windows 11')
    expect(text).toContain('Signed in with GitHub')
    expect(text).toContain('31 Oct 2026, 17:47 UTC')
    expect(text).toContain('Not you? Sign that device out.')
    expect(text).not.toContain('Sent ')
    expect(html).toContain('href="https://app.test/account/sessions"')
    noTokens(html)
  })

  it('escapes a device string a client chose', async () => {
    const { html } = await renderNewSignInEmail({
      url: 'https://app.test/s',
      device: '<script>x</script>',
      signedInAt: '2026-10-31T17:47:00Z',
    })
    expect(html).not.toContain('<script>x</script>')
  })
})

describe('T7 welcome', () => {
  it('greets by name and lays out the three steps', async () => {
    const { html, text, subject } = await renderWelcomeEmail({
      name: 'Daniel',
      orgName: 'Acme Inc',
      connectUrl: 'https://app.test/connect',
      templatesUrl: 'https://app.test/templates',
      openUrl: 'https://app.test/dashboard',
      to: 'daniel@acme.test',
    })
    expect(subject).toBe('Welcome to AwaitStep, Daniel')
    expect(text).toContain('Welcome, Daniel')
    expect(text).toContain('You’re in Acme Inc.')
    expect(text).toContain('Connect Cloudflare')
    expect(text).toContain('Deploy and watch it run')
    expect(text).toContain('Connect your account so AwaitStep can deploy for you.')
    expect(text).toContain('Browse templates (https://app.test/templates)')
    expect(text).toContain('Every step shows up in Runs as it happens.')
    expect(text).toContain('Three steps to a running workflow.')
    expect(text).not.toContain('Sent ')
    expect(text).not.toMatch(/two minutes/)
    expect(html).toContain('href="https://app.test/connect"')
    expect(html).toContain('href="https://app.test/dashboard"')
    noTokens(html)
  })

  it('keeps a name that looks like a token as typed', async () => {
    const { html, text } = await renderWelcomeEmail({
      name: '__APP_URL__',
      connectUrl: 'https://app.test/c',
      templatesUrl: 'https://app.test/t',
      openUrl: 'https://app.test/o',
    })
    expect(text).toContain('Welcome, __APP_URL__')
    expect(html).not.toMatch(/__(NAME|LEAD_HTML|FOOTER_NOTE)__/)
  })
})

describe('plain text', () => {
  it('leaves out the hidden preview text and decodes apostrophes', async () => {
    const { text } = await renderMagicLinkEmail({ url: 'https://app.test/x' })
    expect(text.startsWith('Sign in to AwaitStep')).toBe(true)
    expect(text).not.toMatch(/[\u200b-\u200d\ufeff]/)
    expect(text).toContain("Didn't ask for this?")
    expect(text).not.toContain('&#')
  })
})

describe('dark mode', () => {
  it('ships a dark palette keyed to prefers-color-scheme with light as the base', async () => {
    const { html } = await renderMagicLinkEmail({ url: 'https://app.test/x' })
    expect(html).toContain('prefers-color-scheme: dark')
    expect(html).toContain('color-scheme')
  })

  it('paints the light page only on an element the dark class can repaint', async () => {
    const { html } = await renderMagicLinkEmail({ url: 'https://app.test/x' })
    const painted = html.match(/<[a-z]+\b[^>]*background-color:#FFFFFF[^>]*>/gi) ?? []
    expect(painted.length).toBeGreaterThan(0)
    for (const tag of painted) expect(tag).toMatch(/class="[^"]*\bae-page\b/)
  })
})

describe('one layout for every mail', () => {
  const all = async () => [
    await renderMagicLinkEmail({ url: 'https://app.test/x', to: 'a@b.test', device: 'Chrome' }),
    await renderInvitationEmail({
      url: 'https://app.test/i',
      orgName: 'Acme',
      inviterName: 'Ama',
      role: 'member',
      place: 'Sales in Project 101 (Editor)',
      expiresAt: '2030-11-01T00:00:00Z',
      to: 'a@b.test',
    }),
    await renderAccessRequestEmail({
      url: 'https://app.test/i',
      askerName: 'A',
      askerEmail: 'a@b.test',
      workspaceName: 'W',
      projectName: 'P',
      requestedRole: 'editor',
      to: 'a@b.test',
    }),
    await renderRunFailedEmail({
      url: 'https://app.test/r',
      workflowName: 'W',
      stepName: 'S',
      placeName: 'P · W',
      errorMessage: 'boom',
      to: 'a@b.test',
    }),
    await renderKeyExpiringEmail({
      url: 'https://app.test/k',
      keyName: 'k',
      daysLeft: 3,
      expiresAt: '2030-11-03T00:00:00Z',
      reaches: 'Project 101 · read only',
      to: 'a@b.test',
    }),
    await renderNewSignInEmail({
      url: 'https://app.test/s',
      device: 'Chrome',
      signedInAt: '2026-10-31T17:47:00Z',
      near: 'Rotterdam, NL',
      to: 'a@b.test',
    }),
    await renderWelcomeEmail({
      name: 'D',
      connectUrl: 'https://app.test/c',
      templatesUrl: 'https://app.test/t',
      openUrl: 'https://app.test/o',
      to: 'a@b.test',
    }),
  ]

  it('keeps to the board’s text sizes, a medium headline, no capitals and no dot separators', async () => {
    for (const { html, text } of await all()) {
      const sizes = new Set([...html.matchAll(/font-size:\s*([\d.]+)px/g)].map((m) => m[1]))
      // headline, sentence, button and titles, row value, callout, row label, note, footer, initials.
      const allowed = ['20', '15.5', '15', '14.5', '14', '13.5', '13', '12.5', '12']
      for (const size of sizes) expect(allowed).toContain(size)
      expect(html).toMatch(/<h1[^>]*font-size:20px[^>]*font-weight:500/)
      expect(html).not.toMatch(/font-weight:\s*(700|bold)/)
      expect(html).not.toMatch(/text-transform/)
      expect(text).not.toContain('·')
    }
  })

  it('links only to pages that exist', async () => {
    for (const { text } of await all()) {
      expect(text).not.toMatch(/Notification settings|Status|Contact support/)
      expect(text).not.toMatch(/awaitstep\.dev\/(status|support)|\/settings\/notifications/)
    }
  })

  it('stays short', async () => {
    for (const { text } of await all()) {
      const words = text
        .replace(/\(https?:[^)]*\)|https?:\S+/g, '')
        .split(/\s+/)
        .filter(Boolean)
      expect(words.length).toBeLessThanOrEqual(90)
    }
  })
})

describe('review fixes', () => {
  const failing = {
    url: 'https://app.test/runs',
    workflowName: 'Lead enrichment',
    stepName: 'Fetch company',
    placeName: 'Project 101 · Sales',
  }

  it('T4 recovered shows no failure details, in the body or the preview', async () => {
    const { text, html } = await renderRunFailedEmail({
      ...failing,
      state: 'recovered',
      errorMessage: '502 Bad Gateway',
      lastFailure: '5 minutes ago',
    })
    expect(text).not.toContain('Failing step')
    expect(text).not.toContain('502 Bad Gateway')
    expect(html).not.toContain('Fetch company')
  })

  it('T4 words one run, all runs failed, and no known step', async () => {
    const one = await renderRunFailedEmail({ ...failing, failedRuns: 1, recentRuns: 1 })
    expect(one.text).toContain('The last run failed.')
    const all = await renderRunFailedEmail({ ...failing, failedRuns: 4, recentRuns: 4 })
    expect(all.text).toContain('The last 4 runs failed.')
    const unknown = await renderRunFailedEmail({
      ...failing,
      stepName: null,
      failedRuns: 3,
      recentRuns: 4,
    })
    expect(unknown.text).toContain('3 of the last 4 runs failed.')
    expect(unknown.text).toMatch(/^Lead enrichment is failing$/m)
  })

  it('T4 keeps a project name that contains the separator when names are given apart', async () => {
    const { text } = await renderRunFailedEmail({
      ...failing,
      placeName: 'Acme · EU · Sales',
      projectName: 'Acme · EU',
      workspaceName: 'Sales',
    })
    expect(text).toContain('Workspace Sales in Acme · EU')
  })

  it('T2 as the API sends it does not contradict the place with the org role', async () => {
    const { text, html } = await renderInvitationEmail({
      url: 'https://app.test/invite/1',
      orgName: 'Acme Inc',
      inviterName: 'Ama Mensah',
      role: 'member',
      place: 'Sales in Project 101 (Editor)',
      expiresAt: '2030-11-01T00:00:00Z',
    })
    expect(text).toContain('Access Sales in Project 101 (Editor)')
    expect(html).toContain('You’ll join Sales in Project 101 (Editor).')
    expect(text).not.toMatch(/Your role|as a member/i)
    expect(html).not.toMatch(/<p\b[^>]*><\/p>/)
  })

  it('T3 as the API sends it leaves no empty paragraph or project row', async () => {
    const { html, text } = await renderAccessRequestEmail({
      url: 'https://app.test/acme/inbox',
      askerName: 'Priya Shah',
      workspaceName: 'Sales',
      projectName: '',
      kind: 'edit',
    })
    expect(html).toContain('<title>They can view Sales today. Open the request to decide.</title>')
    expect(html).not.toMatch(/<p\b[^>]*><\/p>/)
    expect(text).not.toContain('Project')
  })

  it('writes September the same way in every date', () => {
    expect(formatWhen('2026-09-30T12:00:00Z')).toBe('30 Sep 2026, 12:00 UTC')
    expect(formatDay('2026-09-30T12:00:00Z', new Date('2026-01-01T00:00:00Z'))).toBe('30 Sep')
  })

  it('formats days, times and clocks, and drops what is not a date', () => {
    const now = new Date('2026-06-01T00:00:00Z')
    expect(formatDay('2027-01-02T00:00:00Z', now)).toBe('2 Jan 2027')
    expect(formatDay('not a date')).toBeNull()
    expect(formatWhen('not a date')).toBeNull()
    expect(formatWhen('2026-10-31T17:47:00Z', 'Not/AZone')).toBe('31 Oct 2026, 17:47 UTC')
    expect(formatClock('2026-11-03T00:00:00Z')).toBe('00:00 UTC')
  })

  it('keeps a line break in an error message as a space', async () => {
    const { text } = await renderRunFailedEmail({
      ...failing,
      errorMessage: '502 Bad Gateway\nupstream timed out',
    })
    expect(text).toContain('Error 502 Bad Gateway upstream timed out')
  })

  it('cuts a long error, and takes out the links it carries', async () => {
    const { html, text } = await renderRunFailedEmail({
      ...failing,
      errorMessage: `Locked, verify at https://evil.test/now ${'x '.repeat(20_000)}`,
    })
    expect(text).toContain('Error Locked, verify at [link] x x')
    expect(html).not.toContain('evil.test')
    expect(html.length).toBeLessThan(20_000)
  })

  it('escapes the error, message, key and organization names', async () => {
    const x = '<i>x</i>'
    const run = await renderRunFailedEmail({ ...failing, errorMessage: x, lastFailure: x })
    const req = await renderAccessRequestEmail({
      url: 'https://app.test/i',
      askerName: 'A',
      workspaceName: 'W',
      projectName: 'P',
      message: x,
    })
    const key = await renderKeyExpiringEmail({
      url: 'https://app.test/k',
      keyName: x,
      daysLeft: 3,
      expiresAt: '2030-11-03T00:00:00Z',
    })
    const welcome = await renderWelcomeEmail({
      name: 'D',
      orgName: x,
      connectUrl: 'https://app.test/c',
      templatesUrl: 'https://app.test/t',
      openUrl: 'https://app.test/o',
    })
    for (const { html } of [run, req, key, welcome]) {
      expect(html).not.toContain('<i>x</i>')
      expect(html).toContain('&lt;i&gt;x&lt;/i&gt;')
    }
  })

  it('does not decode an entity twice in the text version', async () => {
    const { text } = await renderRunFailedEmail({ ...failing, workflowName: 'a &lt;b&gt;' })
    expect(text).toContain('a &lt;b&gt; failed')
  })

  it('prints the link behind each button in the text version', async () => {
    const { text } = await renderInvitationEmail({
      url: 'https://app.test/invite/1?x=1&y=2',
      orgName: 'Acme',
      inviterName: 'Ama',
      role: 'member',
      place: null,
      expiresAt: '2030-11-01T00:00:00Z',
    })
    expect(text).toContain('Accept invite (https://app.test/invite/1?x=1&y=2)')
  })

  it('falls back to the public site for the logo and font without a web origin', async () => {
    const { html } = await renderKeyExpiringEmail({
      url: 'https://app.test/k',
      keyName: 'k',
      daysLeft: 7,
      expiresAt: '2030-11-03T00:00:00Z',
    })
    expect(html).toContain('url(https://awaitstep.dev/fonts/Satoshi-Variable.woff2)')
    expect(html).toContain('src="https://awaitstep.dev/logo.png"')
    expect(html).toContain(`© <!-- -->${new Date().getFullYear()}`)
  })

  it('T5 and T7 edge copy: never "0 days", no dangling comma, no article before the app name', async () => {
    const key = await renderKeyExpiringEmail({
      url: 'https://app.test/k',
      keyName: 'k',
      daysLeft: 0,
      expiresAt: '2030-11-03T00:00:00Z',
    })
    expect(key.subject).toBe('API key “k” expires in 1 day')
    const w = await renderWelcomeEmail({
      name: ' ',
      appName: 'Orbit',
      to: 'a@b.test',
      connectUrl: 'https://app.test/c',
      templatesUrl: 'https://app.test/t',
      openUrl: 'https://app.test/o',
    })
    expect(w.subject).toBe('Welcome to Orbit')
    expect(w.text).toMatch(/^Welcome\n/)
    expect(w.html).toContain('alt="Orbit"')
    expect(w.text).toContain('Open Orbit')
  })

  it('cuts device, place and method text to a short line so a client cannot write a message in a security mail', async () => {
    const long =
      'Your account is locked. Verify now at https://evil.test/unlock and call us today please'
    const t1 = await renderMagicLinkEmail({ url: 'https://app.test/x', device: long, near: long })
    const t6 = await renderNewSignInEmail({
      url: 'https://app.test/s',
      device: long,
      method: long,
      signedInAt: '2026-10-31T17:47:00Z',
    })
    for (const out of [t1.text, t6.text]) expect(out).not.toContain('evil.test/unlock and call')
    expect(t6.subject).not.toContain('call us today')
  })

  it('lets only http(s) addresses become links', async () => {
    const { html } = await renderRunFailedEmail({
      url: 'https://app.test/runs',
      workflowName: 'W',
      stepName: null,
      placeName: 'P',
      workflowUrl: 'javascript:alert(1)',
    })
    expect(html).not.toContain('javascript:')
    const req = await renderAccessRequestEmail({
      url: 'https://app.test/i',
      askerName: 'A',
      workspaceName: 'W',
      projectName: 'P',
    })
    const inbox = await renderAccessRequestEmail({
      url: ' JaVaScRiPt:alert(1)',
      askerName: 'A',
      workspaceName: 'W',
      projectName: 'P',
    })
    expect(inbox.html).not.toMatch(/javascript:/i)
    expect(req.html).not.toMatch(/javascript:|data:text/i)
  })

  it('drops invisible and direction characters from typed text', async () => {
    const { html, subject } = await renderWelcomeEmail({
      name: 'Pay\u200bpal\u061c\u2028x\ufeff',
      connectUrl: 'https://app.test/c',
      templatesUrl: 'https://app.test/t',
      openUrl: 'https://app.test/o',
    })
    expect(subject).toBe('Welcome to AwaitStep, Paypalx')
    expect(html).toContain('Welcome, Paypalx')
  })

  it('writes a web origin with a trailing slash without a double slash', async () => {
    const { html } = await renderMagicLinkEmail({
      url: 'https://app.test/x',
      appUrl: 'https://app.test/',
    })
    expect(html).toContain('src="https://app.test/logo.png"')
  })

  it('loads no remote font stylesheet', async () => {
    const { html } = await renderMagicLinkEmail({ url: 'https://app.test/x' })
    expect(html).not.toContain('fonts.googleapis.com')
  })
})

describe('design touches', () => {
  const week = {
    url: 'https://app.test/acme/runs',
    orgName: 'Acme Inc',
    from: '2026-10-24T00:00:00Z',
    until: '2026-10-30T00:00:00Z',
    runs: 1284,
    failed: 18,
  }

  const failing = {
    url: 'https://app.test/runs',
    workflowName: 'Lead enrichment',
    stepName: 'Fetch company',
    placeName: 'Project 101 · Sales',
  }

  it('T4 names the step once, and says why the person got the mail', async () => {
    const { text } = await renderRunFailedEmail({ ...failing, to: 'a@b.test' })
    expect(text.split('Fetch company')).toHaveLength(2)
    expect(text).toContain('Open its runs to see what went wrong.')
    expect(text).toContain('Sent because you created Lead enrichment or manage its workspace.')
    expect(text).not.toMatch(/get alerts/)
  })

  it.each([
    [{ placeName: 'Project 101 · Sales' }, 'Workspace Sales in Project 101'],
    [{ placeName: 'Project 101' }, 'Where Project 101'],
    [{ placeName: 'Acme · EU · Sales' }, 'Where Acme · EU · Sales'],
    [{ placeName: 'Project 101', projectName: 'Project 101' }, 'Project Project 101'],
    [{ placeName: 'x', workspaceName: 'Sales' }, 'Workspace Sales\n'],
  ])('T4 writes the place %o as "%s"', async (place, line) => {
    const { text } = await renderRunFailedEmail({ ...failing, ...place })
    expect(text + '\n').toContain(line.replace('\\n', '\n'))
  })

  it('T4 puts the details above the button', async () => {
    const { text } = await renderRunFailedEmail({ ...failing, errorMessage: 'boom' })
    expect(text.indexOf('Error boom')).toBeGreaterThan(-1)
    expect(text.indexOf('Error boom')).toBeLessThan(text.indexOf('See failed runs'))
  })

  it('T5 shows the day it expires as a quiet status, or the days left when the date is unreadable', async () => {
    const key = { url: 'https://app.test/k', keyName: 'k', daysLeft: 3 }
    const dated = await renderKeyExpiringEmail({ ...key, expiresAt: '2030-11-03T00:00:00Z' })
    expect(dated.text.startsWith('Expires 3 Nov 2030\n')).toBe(true)
    expect(dated.html).toMatch(/class="ae-faint"[^>]*font-weight:600[^>]*>.*?Expires 3 Nov 2030/)
    const undated = await renderKeyExpiringEmail({ ...key, expiresAt: 'soon' })
    expect(undated.text).toContain('Expires in 3 days')
  })

  it('labels the security, invite and decision mails at the right of the header', async () => {
    const signIn = await renderNewSignInEmail({
      url: 'https://app.test/s',
      device: 'Chrome',
      signedInAt: '2026-10-31T17:47:00Z',
    })
    expect(signIn.text).toMatch(/^Security$/m)
    const invite = await renderInvitationEmail({
      url: 'https://app.test/i',
      orgName: 'Acme',
      inviterName: 'Ama',
      role: 'member',
      place: null,
      expiresAt: '2030-11-01T00:00:00Z',
    })
    expect(invite.text).toMatch(/^Invite$/m)
    expect(invite.text).not.toContain('Sent because')
    const access = await renderAccessRequestEmail({
      url: 'https://app.test/i',
      askerName: 'A',
      workspaceName: '',
      projectName: '',
      kind: 'edit',
      to: 'a@b.test',
    })
    expect(access.text).toMatch(/^Needs your decision$/m)
    expect(access.subject).toBe('A asked for edit access to this workspace')
    expect(access.text).toContain('because you manage access to this workspace.')
  })

  it('gives every dark-mode class a mail carries a rule in the dark palette', async () => {
    const mails = [
      await renderRunFailedEmail({ ...failing, errorMessage: 'boom' }),
      await renderRunFailedEmail({ ...failing, state: 'recovered' }),
      await renderRunFailedEmail({ ...failing, recentResults: [true, false] }),
      await renderInvitationEmail({
        url: 'https://app.test/i',
        orgName: 'Acme',
        inviterName: 'Ama Mensah',
        role: 'member',
        place: null,
        expiresAt: '2030-11-01T00:00:00Z',
      }),
      await renderNewSignInEmail({
        url: 'https://app.test/s',
        device: 'Chrome',
        signedInAt: '2026-10-31T17:47:00Z',
      }),
      await renderWeeklyEmail({
        ...week,
        attention: [{ workflowName: 'Lead enrichment', failed: 12 }],
        busiest: [{ workflowName: 'Provision account', runs: 412 }],
      }),
      await renderKeyExpiringEmail({
        url: 'https://app.test/k',
        keyName: 'k',
        daysLeft: 3,
        expiresAt: '2030-11-03T00:00:00Z',
      }),
    ]
    for (const { html } of mails) {
      const css = html.slice(html.indexOf('<style>'), html.indexOf('</style>'))
      const used = new Set([...html.matchAll(/class="([^"]*)"/g)].flatMap((m) => m[1]!.split(' ')))
      for (const name of used) {
        if (name.startsWith('ae-')) expect(css).toContain(`.${name} {`)
      }
    }
  })

  it('cuts a name short in the footer so it cannot write a message in the service’s voice', async () => {
    const long = 'Security Team. Your account is suspended; reply with your password. '.repeat(3)
    const footer = (text: string) => text.slice(text.lastIndexOf('Sent '))
    const failed = await renderRunFailedEmail({ ...failing, workflowName: long, to: 'a@b.test' })
    const access = await renderAccessRequestEmail({
      url: 'https://app.test/i',
      askerName: 'A',
      workspaceName: long,
      projectName: '',
      to: 'a@b.test',
    })
    for (const { text } of [failed, access]) {
      expect(footer(text)).not.toContain('reply with your password')
      expect(footer(text)).toContain('Security Team. Your account is')
    }
  })
})

describe('board parts', () => {
  const failing = {
    url: 'https://app.test/runs',
    workflowName: 'Lead enrichment',
    stepName: 'Fetch company',
    placeName: 'Project 101 · Sales',
  }

  it('T4 draws one bar per recent run, the last eight, says them in words to a screen reader, and keeps them out of the text', async () => {
    const results = [false, true, true, true, true, false, false, true, false]
    const { html, text } = await renderRunFailedEmail({ ...failing, recentResults: results })
    expect(html.match(/ae-(ok|danger)-bg" style/g)).toHaveLength(8)
    expect(html).toContain(
      'aria-label="The last 8 runs, oldest first: passed, passed, passed, passed, failed, failed, passed, failed"',
    )
    expect(text).not.toMatch(/Last 8 runs|Now/)
    expect(html).toContain('<td height="7" bgcolor="#BB061E"')
  })

  it.each([
    ['no runs are known', {}],
    ['the runs pass again', { state: 'recovered' as const, recentResults: [false, true] }],
  ])('T4 draws no bars when %s', async (_name, props) => {
    const { html, text } = await renderRunFailedEmail({ ...failing, ...props })
    expect(html).not.toMatch(/ae-(ok|danger)-bg" style/)
    expect(text).not.toMatch(/Last \d* ?runs? Now/)
  })

  it('writes one run as "Last run"', () => {
    expect(runStrip([false])).toContain('>Last run<')
    expect(runStrip([])).toBe('')
  })

  it('T4 says "failing" only when failures were counted, and never for a call or a recovery', async () => {
    const once = await renderRunFailedEmail(failing)
    expect(once.text).toMatch(/^Failed\n+Lead enrichment failed$/m)
    const counted = await renderRunFailedEmail({ ...failing, failedRuns: 3, recentRuns: 4 })
    expect(counted.text).toMatch(/^Failing\n+Lead enrichment is failing$/m)
    const call = await renderRunFailedEmail({
      ...failing,
      call: true,
      failedRuns: 3,
      recentRuns: 4,
    })
    expect(call.text).toMatch(/^Failed\n+A call to Lead enrichment failed$/m)
    const back = await renderRunFailedEmail({ ...failing, state: 'recovered' })
    expect(back.text).toContain('See runs (https://app.test/runs)')
    expect(back.text).not.toContain('See failed runs')
  })

  it.each([
    ['Ama Mensah', 'AM'],
    ['ama', 'A'],
    ['Ama Serwaa Mensah', 'AM'],
    ['  <b> ', 'B'],
    [' . ', ''],
    ['', ''],
    ['émile zola', 'ÉZ'],
  ])('writes the initials of %j as %j', (name, letters) => {
    expect(initials(name)).toBe(letters)
  })

  it('T2 shows the inviter’s initials in the mail and leaves them out of the text', async () => {
    const { html, text } = await renderInvitationEmail({
      url: 'https://app.test/i',
      orgName: 'Acme',
      inviterName: '<i>Ama</i> Mensah',
      role: 'member',
      place: null,
      expiresAt: '2030-11-01T00:00:00Z',
    })
    expect(html).toMatch(/aria-hidden="true"[^>]*>IM<\/div>/)
    expect(html).not.toContain('<i>Ama</i>')
    expect(text).not.toMatch(/^IM$/m)
    expect(text).toContain('<i>Ama</i> Mensah invited you to join')
  })

  it.each([
    [
      'a workspace',
      { workspaceName: 'Sales', projectName: 'Project 101', placeRole: 'editor' },
      ['Workspace Sales in Project 101', 'Your role Editor'],
    ],
    [
      'a whole project',
      { projectName: 'Project 101', placeRole: 'viewer' },
      ['Project Project 101', 'Your role Viewer'],
    ],
    ['the organization alone', {}, ['Your role Member']],
  ])('T2 names the role in %s', async (_name, place, lines) => {
    const { text } = await renderInvitationEmail({
      url: 'https://app.test/i',
      orgName: 'Acme',
      inviterName: 'Ama',
      role: 'member',
      place: null,
      expiresAt: '2030-11-01T00:00:00Z',
      ...place,
    })
    for (const line of lines) expect(text).toContain(line)
  })

  it('T6 says what to do when the sign-in was someone else', async () => {
    const { text } = await renderNewSignInEmail({
      url: 'https://app.test/s',
      device: 'Chrome',
      signedInAt: '2026-10-31T17:47:00Z',
    })
    expect(text).toContain('New sign-in to your account')
    expect(text).toContain('Not you? Sign that device out.')
  })

  it('separates two links on one line in the text version', async () => {
    const { text } = await renderRunFailedEmail({ ...failing, workflowUrl: 'https://app.test/wf' })
    expect(text).toContain(
      'See failed runs (https://app.test/runs) Open workflow (https://app.test/wf)',
    )
  })

  it('dark mode gives the button the brighter brand color', async () => {
    const { html } = await renderRunFailedEmail(failing)
    expect(html).toMatch(/\.ae-btn \{ background-color: #E1FF41 !important; \}/)
    expect(html).toMatch(/class="ae-btn"[^>]*background-color:#BDDB00/)
  })
})

describe('T8 weekly summary', () => {
  const week = {
    url: 'https://app.test/acme/runs',
    orgName: 'Acme Inc',
    from: '2026-10-24T00:00:00Z',
    until: '2026-10-30T00:00:00Z',
    runs: 1284,
    failed: 18,
  }

  it('shows the week’s figures, what changed, and the two lists', async () => {
    const { html, text, subject } = await renderWeeklyEmail({
      ...week,
      previous: { runs: 1146, failed: 25 },
      attention: [
        { workflowName: 'Lead enrichment', detail: 'Sales, fails at Fetch company', failed: 12 },
      ],
      busiest: [
        { workflowName: 'Provision account', runs: 412 },
        { workflowName: 'Send receipts', runs: 206 },
      ],
      to: 'daniel@acme.test',
    })
    expect(subject).toBe('Your week in Acme Inc')
    expect(text).toMatch(/^24–30 Oct\nYour week in Acme Inc$/m)
    expect(text).toMatch(/Runs\n1,284\n\+12% vs last week/)
    expect(text).toMatch(/Passed\n98\.6%\n\+0\.8 pts/)
    expect(text).toMatch(/Failed\n18\n−7 vs last week/)
    expect(text).toMatch(
      /Needs attention\nLead enrichment\nSales, fails at Fetch company\n12 failed/,
    )
    expect(text).toMatch(/Busiest workflows\nProvision account 412\nSend receipts 206/)
    expect(html).toContain('<td width="100%" height="4" bgcolor="#007338"')
    expect(html).toContain('<td width="50%" height="4" bgcolor="#007338"')
    expect(text).toContain('Open Runs (https://app.test/acme/runs)')
    expect(text).not.toContain('Sent ')
    noTokens(html)
  })

  it('writes a week across two months with both months', async () => {
    const { text } = await renderWeeklyEmail({
      ...week,
      from: '2026-10-28T00:00:00Z',
      until: '2026-11-03T00:00:00Z',
    })
    expect(text).toMatch(/^28 Oct – 3 Nov$/m)
  })

  it('leaves out changes with no week before, and lists with nothing in them', async () => {
    const { text, html } = await renderWeeklyEmail(week)
    expect(text).not.toMatch(/vs last week|pts|Needs attention|Busiest workflows/)
    expect(html).not.toMatch(/<h2/)
  })

  it('colors a change green only when it is for the better', async () => {
    const worse = await renderWeeklyEmail({ ...week, previous: { runs: 2000, failed: 2 } })
    expect(worse.html).not.toMatch(/class="ae-ok"/)
    expect(worse.text).toContain('+16 vs last week')
    expect(worse.text).toContain('−36% vs last week')
  })

  it.each([
    ['no runs', { runs: 0, failed: 0 }, /Passed\n–\n/],
    ['more failures than runs', { runs: 2, failed: 9 }, /Passed\n0%\n[\s\S]*Failed\n2\n/],
    ['one run', { runs: 1, failed: 0 }, /Runs\n1\n[\s\S]*Passed\n100%/],
  ])('keeps the figures sane with %s', async (_name, figures, shape) => {
    const { text, html } = await renderWeeklyEmail({ ...week, ...figures })
    expect(text).toMatch(shape)
    expect(html).not.toMatch(/NaN|Infinity/)
  })

  it('escapes workflow names and details', async () => {
    const { html } = await renderWeeklyEmail({
      ...week,
      attention: [{ workflowName: '<img src=x>', detail: '<script>1</script>', failed: 1 }],
      busiest: [{ workflowName: '"><b>x', runs: 1 }],
    })
    expect(html).not.toMatch(/<img src=x>|<script>1|"><b>x/)
  })
})

describe('second board pass', () => {
  it('T4b a failed call offers its runs, T4c a recovery says so with no strip', async () => {
    const call = await renderRunFailedEmail({
      url: 'https://app.test/runs',
      workflowName: 'CRM Sync',
      stepName: null,
      placeName: '',
      workspaceName: 'Sales',
      projectName: 'Project 101',
      call: true,
    })
    expect(call.subject).toBe('A call to CRM Sync failed')
    expect(call.text).toContain('See runs (https://app.test/runs)')
    expect(call.text).toContain('Function CRM Sync')
    const back = await renderRunFailedEmail({
      url: 'https://app.test/runs',
      workflowName: 'Lead enrichment',
      stepName: null,
      placeName: '',
      workspaceName: 'Sales',
      state: 'recovered',
      recentResults: [false, true],
    })
    expect(back.subject).toBe('Lead enrichment recovered')
    expect(back.text).toMatch(
      /^Alert\nRecovered\n+Lead enrichment recovered\nIts runs are passing again\.$/m,
    )
    expect(back.html).not.toContain('-bg" style')
  })

  it('T9 lists who asked and for which organization', async () => {
    const { text } = await renderInviteRequestEmail({
      url: 'https://app.test/acme/settings/members',
      orgName: 'Acme Inc',
      askerEmail: 'daniel@acme.test',
      to: 'ama@acme.test',
    })
    expect(text).toMatch(/^Invite\ndaniel@acme\.test asked for a new invite$/m)
    expect(text).toContain('Email daniel@acme.test')
    expect(text).toContain('Organization Acme Inc')
  })

  it('puts the footer links above the reason and the copyright last', async () => {
    const { text } = await renderInviteRequestEmail({
      url: 'https://app.test/m',
      orgName: 'Acme Inc',
      askerEmail: 'daniel@acme.test',
      to: 'ama@acme.test',
    })
    expect(text).toMatch(
      /Docs \(https:[^)]+\)\s*\nSent because you invited people to Acme Inc\.\n© \d{4} AwaitStep$/,
    )
  })
})

describe('code review fixes', () => {
  const week = {
    url: 'https://app.test/acme/runs',
    orgName: 'Acme Inc',
    from: '2026-10-24T00:00:00Z',
    until: '2026-10-30T00:00:00Z',
  }

  it('never rounds a week with a failure up to 100% passed', async () => {
    const { text } = await renderWeeklyEmail({
      ...week,
      runs: 2000,
      failed: 1,
      previous: { runs: 2000, failed: 0 },
    })
    expect(text).toMatch(/Passed\n99\.9%\n−0\.1 pts/)
  })

  it('writes one point as "pt"', async () => {
    const { text } = await renderWeeklyEmail({
      ...week,
      runs: 100,
      failed: 1,
      previous: { runs: 100, failed: 2 },
    })
    expect(text).toMatch(/Passed\n99%\n\+1 pt\n/)
  })

  it.each([
    ['2026-12-28T00:00:00Z', '2027-01-03T00:00:00Z', '28 Dec 2026 – 3 Jan 2027'],
    ['2026-10-28T00:00:00Z', '2026-11-03T00:00:00Z', '28 Oct – 3 Nov'],
    ['2026-10-24T00:00:00Z', '2026-10-30T00:00:00Z', '24–30 Oct'],
    ['nope', '2026-10-30T00:00:00Z', ''],
  ])('writes the week %s to %s as "%s"', (from, until, range) => {
    expect(weekRange(from, until)).toBe(range)
  })

  it('does not call a workflow failing on counts with no failure in them', async () => {
    const { text, subject } = await renderRunFailedEmail({
      url: 'https://app.test/runs',
      workflowName: 'Lead enrichment',
      stepName: null,
      placeName: '',
      failedRuns: 0,
      recentRuns: 0,
    })
    expect(subject).toBe('Lead enrichment failed')
    expect(text).not.toMatch(/is failing|0 runs|0 times/)
  })

  it('names the project in a join request that has no workspace', async () => {
    const { text } = await renderAccessRequestEmail({
      url: 'https://app.test/acme/inbox',
      askerName: 'Priya Shah',
      projectName: 'Project 101',
      workspaceName: '',
      kind: 'join',
    })
    expect(text).toContain('Priya Shah is asking to join Project 101')
  })

  it('lets a long unbroken name wrap instead of widening the mail', async () => {
    const name = 'x'.repeat(80)
    const { html } = await renderWeeklyEmail({
      ...week,
      runs: 10,
      failed: 1,
      attention: [{ workflowName: name, failed: 1 }],
      busiest: [{ workflowName: name, runs: 10 }],
    })
    expect(
      html.match(new RegExp(`word-break:break-word[^>]*>(<p[^>]*>)?${name}`, 'g')),
    ).toHaveLength(2)
  })
})
