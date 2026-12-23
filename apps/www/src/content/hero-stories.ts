/** The stories that play one after another on the hero's line, a step at a time. */

/** What stands on the line at a step. */
export type StoryObject =
  | { kind: 'person'; who: 'ana' | 'leo' }
  | { kind: 'agent'; name: string; title: string; line: string }
  | { kind: 'clock' }
  | { kind: 'ask'; label: string; title: string; no: string; yes: string }
  | { kind: 'mail'; to: string; title: string; line: string }
  | { kind: 'chat'; to: string; title: string; line: string }
  | { kind: 'bill'; label: string; amount: string; state: string }
  | { kind: 'day'; label: string; day: string }

export interface StoryStep {
  object: StoryObject
  title: string
  line: string
  /** The step fails first, with this caption, then goes through. For a story's last step. */
  failsFirst?: { title: string; line: string }
}

const DIDNT_SEND = { title: 'It didn’t send', line: 'Trying again' }

export interface Story {
  /** The job, named in the hero’s corner while it plays. */
  name: string
  steps: readonly StoryStep[]
}

export const HERO_STORIES: readonly Story[] = [
  {
    name: 'Refund a customer',
    steps: [
      { object: { kind: 'person', who: 'ana' }, title: 'Ana wants a refund', line: 'Monday, 9:00' },
      {
        object: {
          kind: 'agent',
          name: 'Support agent',
          title: 'Order found',
          line: 'Worth a $40 refund.',
        },
        title: 'An agent looks into it',
        line: 'Monday, 9:01',
      },
      { object: { kind: 'clock' }, title: 'It waits for your OK', line: 'For hours or days' },
      {
        object: {
          kind: 'ask',
          label: 'Needs your OK',
          title: 'Refund Ana $40?',
          no: 'No',
          yes: 'Approve',
        },
        title: 'You approve',
        line: 'Tuesday, 9:00',
      },
      {
        object: {
          kind: 'mail',
          to: 'To Ana',
          title: 'Refund on its way',
          line: 'It’s $40, to your card.',
        },
        title: 'Ana gets a reply',
        line: 'Sent on the second try',
        failsFirst: DIDNT_SEND,
      },
    ],
  },
  {
    name: 'Chase a late payment',
    steps: [
      {
        object: { kind: 'bill', label: 'Invoice 204', amount: '$320', state: 'Overdue' },
        title: 'An invoice is late',
        line: 'Monday, 9:00',
      },
      {
        object: {
          kind: 'agent',
          name: 'Billing agent',
          title: 'Reminder written',
          line: 'With the invoice.',
        },
        title: 'An agent follows up',
        line: 'Monday, 9:01',
      },
      {
        object: { kind: 'day', label: 'Days', day: '3' },
        title: 'It gives them time',
        line: 'Three days',
      },
      {
        object: { kind: 'ask', label: 'Check', title: 'Has it been paid?', no: 'No', yes: 'Yes' },
        title: 'It checks again',
        line: 'Thursday, 9:01',
      },
      {
        object: {
          kind: 'mail',
          to: 'To your customer',
          title: 'Thanks, all paid',
          line: 'Here’s your receipt.',
        },
        title: 'Receipt sent',
        line: 'Thursday, 9:02',
      },
    ],
  },
  {
    name: 'Answer a new lead',
    steps: [
      {
        object: { kind: 'person', who: 'leo' },
        title: 'Leo asks for a demo',
        line: 'Monday, 9:00',
      },
      {
        object: {
          kind: 'agent',
          name: 'Sales agent',
          title: 'A good fit',
          line: 'A shop with 40 people.',
        },
        title: 'An agent does the research',
        line: 'Monday, 9:01',
      },
      {
        object: {
          kind: 'ask',
          label: 'Needs your OK',
          title: 'Send this reply?',
          no: 'Edit',
          yes: 'Send',
        },
        title: 'You check the reply',
        line: 'Monday, 11:30',
      },
      { object: { kind: 'clock' }, title: 'It waits for Leo', line: 'For hours or days' },
      {
        object: { kind: 'day', label: 'Thursday', day: '14' },
        title: 'Demo booked',
        line: 'Everyone gets an invite',
      },
    ],
  },
  {
    name: 'Send the weekly report',
    steps: [
      {
        object: { kind: 'day', label: 'Every', day: 'Fri' },
        title: 'Friday comes round',
        line: 'Friday, 9:00',
      },
      {
        object: {
          kind: 'agent',
          name: 'Report agent',
          title: 'Numbers ready',
          line: 'Sales and signups.',
        },
        title: 'An agent writes it up',
        line: 'Friday, 9:02',
      },
      { object: { kind: 'clock' }, title: 'It waits for your OK', line: 'Even through a restart' },
      {
        object: {
          kind: 'ask',
          label: 'Needs your OK',
          title: 'Share the report?',
          no: 'Edit',
          yes: 'Share',
        },
        title: 'You give it a read',
        line: 'Friday, 10:30',
      },
      {
        object: {
          kind: 'chat',
          to: 'Team chat',
          title: 'This week’s report',
          line: 'Three things to know.',
        },
        title: 'The team gets it',
        line: 'Sent on the second try',
        failsFirst: DIDNT_SEND,
      },
    ],
  },
]
