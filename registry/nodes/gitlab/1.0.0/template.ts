export default async function (ctx: any) {
  type Json = Record<string, unknown>
  const SERVICE = 'GitLab'
  const key = String(ctx.env.GITLAB_TOKEN ?? '').trim()
  const action = String(ctx.config.action ?? '')
  // A key with a space or a line break in it cannot be sent, and the refusal would repeat it.
  if (!/^[\x21-\x7e]+$/.test(key)) {
    throw new Error(`${SERVICE}: GITLAB_TOKEN is empty, or has a space or a line break in it`)
  }
  // A secret is taken out of what a step stores only when it is long enough not to be a common word.
  if (key.length < 8) throw new Error(`${SERVICE}: GITLAB_TOKEN is too short to be a key`)
  // What must never show in an output or an error.
  const secrets: string[] = [key]

  const isRecord = (value: unknown): value is Json =>
    typeof value === 'object' && value !== null && !Array.isArray(value)
  const asText = (value: unknown): string =>
    value === null || value === undefined
      ? ''
      : typeof value === 'string'
        ? value
        : JSON.stringify(value)
  const isOn = (value: unknown): boolean => value === true || value === 'true'

  /** A JSON setting: text is parsed, a value from an expression is taken as it is; empty is unset. */
  function setting(value: unknown, label: string): unknown {
    if (value === null || value === undefined) return undefined
    if (typeof value !== 'string') return value
    if (value.trim() === '') return undefined
    try {
      return JSON.parse(value)
    } catch {
      throw new Error(`${SERVICE}: ${label} is not valid JSON`)
    }
  }

  /** A JSON setting that must be an object. */
  function record(value: unknown, label: string): Json | undefined {
    const parsed = setting(value, label)
    if (parsed === undefined) return undefined
    if (!isRecord(parsed)) throw new Error(`${SERVICE}: ${label} must be an object`)
    return parsed
  }

  /** A whole number within bounds; empty is unset. A setting can be filled by a run's data, so the bounds are held here. */
  function whole(value: unknown, label: string, least: number, most: number): number | undefined {
    const text = typeof value === 'number' ? String(value) : asText(value).trim()
    if (text === '') return undefined
    // Only digits count: true, a blank and a list would each read as a number otherwise.
    const number = /^-?\d+$/.test(text) && typeof value !== 'boolean' ? Number(text) : NaN
    if (!Number.isInteger(number) || number < least || number > most) {
      throw new Error(`${SERVICE}: ${label} must be a whole number from ${least} to ${most}`)
    }
    return number
  }

  /** One of a setting's own choices; empty is unset. */
  function choice(value: unknown, label: string, choices: string[]): string {
    const text = asText(value).trim()
    if (text !== '' && !choices.includes(text)) {
      throw new Error(`${SERVICE}: ${label} must be one of ${choices.join(', ')}`)
    }
    return text
  }

  /** A list: JSON, a value from an expression, or one entry typed on its own. */
  function listOf(value: unknown, label: string): unknown[] {
    let list: unknown = value
    if (typeof value === 'string') {
      const text = value.trim()
      if (text === '') return []
      // One entry is kept as it was typed; only a list, an object or quoted text is read as JSON.
      // (\x7b is an opening brace: the code generator counts the braces in a template's text.)
      list = text
      if (/^[["\x7b]/.test(text)) {
        try {
          list = JSON.parse(text)
        } catch {
          throw new Error(`${SERVICE}: ${label} is not valid JSON`)
        }
      }
    }
    if (list === null || list === undefined) return []
    if (isRecord(list)) throw new Error(`${SERVICE}: ${label} must be a list`)
    return Array.isArray(list) ? list : [list]
  }

  /** Text on one line and of a sane length: a line break would start a new field where it is sent. */
  function line(value: unknown, label: string, most: number): string {
    const text = asText(value).trim()
    if (/[\r\n]/.test(text)) throw new Error(`${SERVICE}: ${label} must be on one line`)
    if (text.length > most) {
      throw new Error(`${SERVICE}: ${label} is longer than ${most} characters`)
    }
    return text
  }

  function need(text: string, label: string): string {
    if (text === '') throw new Error(`${SERVICE}: ${label} is required`)
    return text
  }

  /** Why the service refused, in its own words, whichever way it writes errors. */
  function reason(data: unknown): string {
    if (!isRecord(data)) return ''
    const first = (value: unknown): unknown => (Array.isArray(value) ? value[0] : value)
    const error = first(data.errors) ?? data.error
    const detail = first(data.details) ?? first(data.detail)
    const said = [
      isRecord(error) ? (error.long_message ?? error.message) : error,
      data.error_description,
      isRecord(data.message) ? JSON.stringify(data.message) : data.message,
      data.Message,
      data.err,
      data.title,
    ].find((value) => typeof value === 'string' && value !== '')
    const more = isRecord(detail) ? (detail.message ?? detail.msg) : detail
    return [said, more].filter((value) => typeof value === 'string' && value !== '').join(': ')
  }

  /** Each secret taken out of text, as it is and as it reads inside an address. */
  const redacted = (text: string): string =>
    secrets
      .filter((secret) => secret.length >= 8)
      .reduce(
        (kept, secret) =>
          kept
            .split(secret)
            .join('[redacted]')
            .split(encodeURIComponent(secret))
            .join('[redacted]'),
        text,
      )

  /** The secrets taken out of every text in an answer. Done after parsing, so no way of escaping them in JSON hides them. */
  function clean(value: unknown): unknown {
    if (typeof value === 'string') return redacted(value)
    if (Array.isArray(value)) return value.map(clean)
    if (!isRecord(value)) return value
    return Object.fromEntries(Object.entries(value).map(([name, entry]) => [name, clean(entry)]))
  }

  /** The answer's text, read up to a size a Worker can hold. */
  async function read(response: Response): Promise<string> {
    const MOST_BYTES = 12 * 1024 * 1024
    const reader = response.body?.getReader()
    if (!reader) return ''
    const decoder = new TextDecoder()
    let text = ''
    let bytes = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > MOST_BYTES) {
        await reader.cancel()
        throw new Error(`${SERVICE} answered with more than 12 MB, which is not read`)
      }
      text += decoder.decode(value, { stream: true })
    }
    return text + decoder.decode()
  }

  async function call(
    method: string,
    url: string,
    headers: Record<string, string>,
    body?: unknown,
    heard?: (headers: Headers) => void,
  ): Promise<unknown> {
    const form = body instanceof FormData
    let response: Response
    try {
      response = await fetch(url, {
        method,
        // A redirect would carry the request, and what is in it, somewhere else.
        redirect: 'manual',
        // A form names its own content type, with the boundary between its parts.
        headers: form ? headers : { 'Content-Type': 'application/json', ...headers },
        body: body === undefined ? undefined : form ? body : JSON.stringify(body),
      })
    } catch (error) {
      // The reason is left out: it can repeat what was sent.
      throw new Error(
        `${SERVICE} could not be reached (${error instanceof Error ? error.name : 'error'})`,
      )
    }
    if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
      throw new Error(`${SERVICE} answered with a redirect, which is not followed`)
    }
    // What a step returns or throws is stored: the secrets are taken out, should the service repeat them.
    const text = await read(response)
    let data: unknown
    try {
      data = clean(JSON.parse(text))
    } catch {
      data = undefined
    }
    if (response.ok) heard?.(response.headers)
    if (!response.ok) {
      throw new Error(
        `${SERVICE} API error (${response.status}): ${(reason(data) || redacted(text).trim()).slice(0, 300) || response.statusText}`,
      )
    }
    return data
  }

  /** The service's answer without the parts already returned under their own names. */
  function rest(raw: unknown, ...returned: string[]): Json {
    if (!isRecord(raw)) return raw === undefined || raw === null ? {} : { result: raw }
    return Object.fromEntries(Object.entries(raw).filter(([name]) => !returned.includes(name)))
  }

  /** A step's output may be about 1 MiB: an answer past that is refused here, with the reason. */
  function withinLimit<Output>(output: Output, instead: string): Output {
    if (new TextEncoder().encode(JSON.stringify(output)).length > 900_000) {
      throw new Error(`${SERVICE}: the answer is too large for one step. ${instead}`)
    }
    return output
  }

  /** The GitLab to call: gitlab.com, or your own. The token is sent there, so it is a variable. */
  function gitlabAddress(): string {
    const text = String(ctx.env.GITLAB_URL ?? '').trim()
    if (text === '') return 'https://gitlab.com'
    let url: URL
    try {
      url = new URL(text)
    } catch {
      throw new Error('GITLAB_URL must be a web address, such as https://gitlab.example.com')
    }
    if (url.protocol !== 'https:') throw new Error('GITLAB_URL must be an https:// address')
    if (url.username || url.password || url.search || url.hash) {
      throw new Error('GITLAB_URL must be an address alone, with no sign-in, ? or # part')
    }
    return url.origin + url.pathname.replace(/\/+$/, '')
  }

  // A project is its number or its path (group/project); the path goes into the address as one piece.
  const project = asText(ctx.config.project)
    .trim()
    .replace(/^\/+|\/+$/g, '')
  if (project === '') throw new Error('GitLab: Project is required')
  if (
    project.length > 500 ||
    project.split('/').some((part) => !/^[\w.-]+$/.test(part) || /^\.+$/.test(part))
  ) {
    throw new Error('GitLab: Project must be a project id or a path such as group/project')
  }
  const api = `${gitlabAddress()}/api/v4/projects/${encodeURIComponent(project)}`
  const headers = { 'PRIVATE-TOKEN': key }
  const empty = {
    id: null as number | null,
    iid: null as number | null,
    title: '',
    state: '',
    url: '',
    ref: '',
    sha: '',
    mergeRequests: [] as Json[],
    count: 0,
    nextPage: null as number | null,
    data: {} as Json,
  }
  const numberOrNull = (value: unknown): number | null => (typeof value === 'number' ? value : null)
  const TOO_LARGE = 'Ask for fewer merge requests per page.'
  /** Labels as GitLab takes them, with commas between: from text written that way, or from a list. */
  const labelsOf = (value: unknown): string =>
    listOf(value, 'Labels')
      .map((label) => line(label, 'Labels', 255))
      .filter((label) => label !== '')
      .join(',')

  switch (action) {
    case 'Create Issue': {
      const title = need(line(ctx.config.title, 'Title', 255), 'Title')
      const description = asText(ctx.config.description)
      const labels = labelsOf(ctx.config.labels)
      const dueDate = line(ctx.config.dueDate, 'Due date', 10)
      if (dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
        throw new Error('GitLab: Due date must be written YYYY-MM-DD')
      }
      const raw = await call('POST', `${api}/issues`, headers, {
        title,
        ...(description.trim() ? { description } : {}),
        ...(labels ? { labels } : {}),
        ...(dueDate ? { due_date: dueDate } : {}),
        ...(isOn(ctx.config.confidential) ? { confidential: true } : {}),
      })
      const issue = isRecord(raw) ? raw : {}
      return withinLimit(
        {
          ...empty,
          id: numberOrNull(issue.id),
          iid: numberOrNull(issue.iid),
          title: asText(issue.title),
          state: asText(issue.state),
          url: asText(issue.web_url),
          data: rest(raw, 'id', 'iid', 'title', 'state', 'web_url'),
        },
        TOO_LARGE,
      )
    }
    case 'Comment On Issue': {
      const issue = whole(ctx.config.issueIid, 'Issue', 1, 2_000_000_000)
      if (issue === undefined) throw new Error('GitLab: Issue is required')
      const body = asText(ctx.config.body)
      if (body.trim() === '') throw new Error('GitLab: Comment is required')
      const raw = await call('POST', `${api}/issues/${issue}/notes`, headers, { body })
      const note = isRecord(raw) ? raw : {}
      return withinLimit(
        { ...empty, id: numberOrNull(note.id), iid: issue, data: rest(raw, 'id') },
        TOO_LARGE,
      )
    }
    case 'List Merge Requests': {
      const state =
        choice(ctx.config.state, 'State', ['opened', 'closed', 'merged', 'locked', 'all']) ||
        'opened'
      const query = new URLSearchParams()
      query.set('state', state)
      query.set('per_page', String(whole(ctx.config.perPage, 'Per page', 1, 100) ?? 20))
      query.set('page', String(whole(ctx.config.page, 'Page', 1, 100_000) ?? 1))
      const branch = line(ctx.config.targetBranch, 'Target branch', 255)
      if (branch) query.set('target_branch', branch)
      const labels = labelsOf(ctx.config.labels)
      if (labels) query.set('labels', labels)
      // GitLab names the next page in a header; it is empty on the last one.
      let nextPage: number | null = null
      const raw = await call(
        'GET',
        `${api}/merge_requests?${query}`,
        headers,
        undefined,
        (heard) => {
          const next = heard.get('x-next-page') ?? ''
          nextPage = /^\d+$/.test(next) ? Number(next) : null
        },
      )
      // A merge request carries its whole description: what is returned is the part a workflow reads.
      const mergeRequests = (Array.isArray(raw) ? raw : []).filter(isRecord).map((request) => ({
        id: numberOrNull(request.id),
        iid: numberOrNull(request.iid),
        title: asText(request.title).slice(0, 500),
        state: asText(request.state),
        url: asText(request.web_url),
        sourceBranch: asText(request.source_branch),
        targetBranch: asText(request.target_branch),
        author: isRecord(request.author) ? asText(request.author.username) : '',
        draft: request.draft === true,
        labels: Array.isArray(request.labels) ? request.labels.slice(0, 50) : [],
        createdAt: asText(request.created_at),
        updatedAt: asText(request.updated_at),
      }))
      return withinLimit(
        { ...empty, mergeRequests, count: mergeRequests.length, nextPage },
        TOO_LARGE,
      )
    }
    case 'Start Pipeline': {
      const ref = need(line(ctx.config.ref, 'Branch or tag', 255), 'Branch or tag')
      const given = record(ctx.config.variables, 'Variables') ?? {}
      const variables = Object.entries(given).map(([name, value]) => ({
        key: name,
        value: asText(value),
      }))
      if (variables.length > 100) throw new Error('GitLab: at most 100 variables')
      const raw = await call('POST', `${api}/pipeline`, headers, {
        ref,
        ...(variables.length ? { variables } : {}),
      })
      const pipeline = isRecord(raw) ? raw : {}
      return withinLimit(
        {
          ...empty,
          id: numberOrNull(pipeline.id),
          iid: numberOrNull(pipeline.iid),
          state: asText(pipeline.status),
          url: asText(pipeline.web_url),
          ref: asText(pipeline.ref),
          sha: asText(pipeline.sha),
          data: rest(raw, 'id', 'iid', 'status', 'web_url', 'ref', 'sha'),
        },
        TOO_LARGE,
      )
    }
    default:
      throw new Error(`GitLab: unknown action "${action}"`)
  }
}
