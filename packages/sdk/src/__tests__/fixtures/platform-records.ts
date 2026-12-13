// The platform's record of two runs seen on a real account, as a provider reads it into steps.
import type { PlatformRecord } from '../../index.js'

export const RETRIED: PlatformRecord = {
  steps: [
    {
      key: 'do:0:step-1',
      name: 'step-1',
      kind: 'do',
      idx: 0,
      status: 'complete',
      attempt: 2,
      output: '{"i":1}',
      error: null,
      startedAt: 1796408430456,
      endedAt: 1796408430487,
      waitUntil: null,
    },
    {
      key: 'do:0:step-2',
      name: 'step-2',
      kind: 'do',
      idx: 0,
      status: 'complete',
      attempt: 2,
      output: '{"i":2}',
      error: null,
      startedAt: 1796408430497,
      endedAt: 1796408430529,
      waitUntil: null,
    },
  ],
  endedAt: 1796408430625,
}

export const RETRIED_FIRST_PART: PlatformRecord = {
  steps: [
    {
      key: 'do:0:step-1',
      name: 'step-1',
      kind: 'do',
      idx: 0,
      status: 'complete',
      attempt: 2,
      output: '{"i":1}',
      error: null,
      startedAt: 1796408430456,
      endedAt: 1796408430487,
      waitUntil: null,
    },
    {
      key: 'do:0:step-2',
      name: 'step-2',
      kind: 'do',
      idx: 0,
      status: 'running',
      attempt: 1,
      output: null,
      error: null,
      startedAt: 1796408430497,
      endedAt: null,
      waitUntil: null,
    },
  ],
  endedAt: null,
}

export const RETRIED_REST: PlatformRecord = {
  steps: [
    {
      key: 'do:0:step-2',
      name: 'step-2',
      kind: 'do',
      idx: 0,
      status: 'complete',
      attempt: 2,
      output: '{"i":2}',
      error: null,
      startedAt: 1796408430519,
      endedAt: 1796408430529,
      waitUntil: null,
    },
  ],
  endedAt: 1796408430625,
}

export const TERMINATED_MID_STEP: PlatformRecord = {
  steps: [
    {
      key: 'do:0:step-1',
      name: 'step-1',
      kind: 'do',
      idx: 0,
      status: 'running',
      attempt: 1,
      output: null,
      error: null,
      startedAt: 1796408662092,
      endedAt: null,
      waitUntil: null,
    },
  ],
  endedAt: 1796408664154,
}

export const LATER_ATTEMPT: PlatformRecord = {
  steps: [
    {
      key: 'do:0:step-1',
      name: 'step-1',
      kind: 'do',
      idx: 0,
      status: 'running',
      attempt: 2,
      output: null,
      error: null,
      startedAt: 1796408430476,
      endedAt: null,
      waitUntil: null,
    },
  ],
  endedAt: null,
}

export const ERRORED_NO_ERROR: PlatformRecord = {
  steps: [
    {
      key: 'do:0:step-1',
      name: 'step-1',
      kind: 'do',
      idx: 0,
      status: 'errored',
      attempt: 1,
      output: null,
      error: null,
      startedAt: null,
      endedAt: 1796408430600,
      waitUntil: null,
    },
  ],
  endedAt: null,
}
