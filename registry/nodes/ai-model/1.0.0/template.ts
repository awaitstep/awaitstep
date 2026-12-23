export default async function (ctx: any) {
  type Json = Record<string, unknown>
  type ToolCall = { id: string; name: string; arguments: unknown }
  type Tool = { name: string; description: string; parameters: Json }
  type Turn = {
    role: string
    content: string
    toolCalls?: ToolCall[]
    toolCallId?: string
    name?: string
    provider?: string
    native?: unknown
  }
  type Answer = {
    text: string
    toolCalls: ToolCall[]
    finishReason: string
    usage: { inputTokens: number | null; outputTokens: number | null }
    native: unknown
    raw: Json
  }

  const provider = String(ctx.config.modelProvider ?? '')
  const model = String(ctx.config.model ?? '').trim()
  if (!model) throw new Error('AI Model: choose a model')

  // The providers that speak the OpenAI chat format: where they live, the
  // name each gives the output cap, and whether they enforce a JSON schema.
  const openAiStyle: Record<
    string,
    { url: string; key: string | undefined; cap: string; schema: boolean }
  > = {
    OpenAI: {
      url: 'https://api.openai.com/v1',
      key: ctx.env.OPENAI_API_KEY,
      cap: 'max_completion_tokens',
      schema: true,
    },
    DeepSeek: {
      url: 'https://api.deepseek.com',
      key: ctx.env.DEEPSEEK_API_KEY,
      cap: 'max_tokens',
      schema: false,
    },
    OpenRouter: {
      url: 'https://openrouter.ai/api/v1',
      key: ctx.env.OPENROUTER_API_KEY,
      cap: 'max_completion_tokens',
      schema: true,
    },
    Groq: {
      url: 'https://api.groq.com/openai/v1',
      key: ctx.env.GROQ_API_KEY,
      cap: 'max_completion_tokens',
      schema: true,
    },
    Mistral: {
      url: 'https://api.mistral.ai/v1',
      key: ctx.env.MISTRAL_API_KEY,
      cap: 'max_tokens',
      schema: true,
    },
    'Other (OpenAI-compatible)': {
      // Its address is a variable, read and checked when it is used.
      url: '',
      key: ctx.env.AI_MODEL_API_KEY,
      cap: 'max_tokens',
      schema: true,
    },
  }

  function isRecord(value: unknown): value is Json {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
  }

  /** A JSON setting: text to parse, or a value an earlier step already gave. Empty is unset. */
  function setting(value: unknown, label: string): unknown {
    let result = value
    if (typeof value === 'string') {
      if (value.trim() === '') return undefined
      try {
        result = JSON.parse(value)
      } catch {
        throw new Error(`AI Model: ${label} is not valid JSON`)
      }
    }
    if (result === null || result === undefined) return undefined
    if (Array.isArray(result) && result.length === 0) return undefined
    if (isRecord(result) && Object.keys(result).length === 0) return undefined
    return result
  }

  function asText(value: unknown): string {
    if (typeof value === 'string') return value
    if (value === null || value === undefined) return ''
    return JSON.stringify(value)
  }

  function asNumber(value: unknown): number | undefined {
    if (value === null || value === undefined || value === '') return undefined
    const number = Number(value)
    return Number.isFinite(number) ? number : undefined
  }

  /** A number setting: empty is unset, anything that is not a number is refused. */
  function numberSetting(value: unknown, label: string): number | undefined {
    if (value === null || value === undefined || value === '') return undefined
    const number = Number(value)
    if (!Number.isFinite(number)) throw new Error(`AI Model: ${label} must be a number`)
    return number
  }

  /** Text given whole, or in pieces (`[{ type: 'text', text }]`). Anything else is written as JSON. */
  function textOf(value: unknown): string {
    if (!Array.isArray(value)) return asText(value)
    const pieces = value.filter(
      (piece) => isRecord(piece) && piece.type === 'text' && typeof piece.text === 'string',
    )
    if (pieces.length === 0) return value.length === 0 ? '' : asText(value)
    return pieces.map((piece) => asText((piece as Json).text)).join('')
  }

  /** A tool call's inputs as a value: providers and stored turns may hold them as JSON text. */
  function argumentsOf(value: unknown, toolName: string): unknown {
    if (typeof value !== 'string') return value ?? {}
    if (value.trim() === '') return {}
    try {
      return JSON.parse(value)
    } catch {
      throw new Error(
        `AI Model: the call to the tool "${toolName.slice(0, 80)}" has arguments that are not JSON`,
      )
    }
  }

  // An id for a call its provider gave none: unique across rounds, and never sent back to it.
  const localId = (index: number) => `local_${crypto.randomUUID().slice(0, 8)}_${index}`

  const schema = setting(ctx.config.jsonSchema, 'JSON schema')
  if (schema !== undefined && !isRecord(schema)) {
    throw new Error('AI Model: JSON schema must be an object')
  }
  const strict = ctx.config.strictSchema !== false && ctx.config.strictSchema !== 'false'
  const temperature = numberSetting(ctx.config.temperature, 'Temperature')
  const maxTokens = numberSetting(ctx.config.maxTokens, 'Max tokens')
  if (maxTokens !== undefined && (!Number.isInteger(maxTokens) || maxTokens < 1)) {
    throw new Error('AI Model: Max tokens must be a whole number above zero')
  }

  const toolList = setting(ctx.config.tools, 'Tools')
  if (toolList !== undefined && !Array.isArray(toolList)) {
    throw new Error('AI Model: Tools must be a list')
  }
  const tools: Tool[] = ((toolList as unknown[] | undefined) ?? []).map((entry) => {
    // A tool written the OpenAI way, `{ type, function: { … } }`, is taken too.
    const tool = isRecord(entry) && isRecord(entry.function) ? entry.function : entry
    if (!isRecord(tool) || typeof tool.name !== 'string' || tool.name === '') {
      throw new Error('AI Model: every tool needs a name')
    }
    return {
      name: tool.name,
      description: asText(tool.description),
      parameters: isRecord(tool.parameters) ? tool.parameters : { type: 'object', properties: {} },
    }
  })

  const history = setting(ctx.config.messages, 'Conversation')
  if (history !== undefined && !Array.isArray(history)) {
    throw new Error('AI Model: Conversation must be a list of messages')
  }
  const turns: Turn[] = []
  for (const entry of (history as unknown[] | undefined) ?? []) {
    if (!isRecord(entry)) throw new Error('AI Model: every message must be an object')
    const role = String(entry.role ?? '')
    // Instructions come from the setting alone: a stored or sent list cannot add to them.
    if (role === 'system') {
      throw new Error(
        'AI Model: a message has the role "system"; put instructions in Instructions instead',
      )
    }
    if (role !== 'user' && role !== 'assistant' && role !== 'tool') {
      throw new Error(`AI Model: a message has the role "${role}"; use user, assistant or tool`)
    }
    // A turn written the OpenAI way (`tool_calls`, `tool_call_id`) is taken too.
    const calls = [entry.toolCalls, entry.tool_calls].find(Array.isArray) ?? []
    const answers = entry.toolCallId ?? entry.tool_call_id
    turns.push({
      role,
      content: textOf(entry.content),
      toolCalls: calls.filter(isRecord).map((call) => {
        const fn = isRecord(call.function) ? call.function : call
        const name = asText(fn.name)
        return { id: asText(call.id), name, arguments: argumentsOf(fn.arguments, name) }
      }),
      toolCallId: answers === undefined || answers === null ? undefined : asText(answers),
      name: typeof entry.name === 'string' ? entry.name : undefined,
      provider: typeof entry.provider === 'string' ? entry.provider : undefined,
      native: entry.native,
    })
  }
  const userMessage = asText(ctx.config.userMessage)
  if (userMessage.trim() !== '') turns.push({ role: 'user', content: userMessage })
  if (turns.length === 0) throw new Error('AI Model: give a message or a conversation')
  const instructionText = asText(ctx.config.systemPrompt)
  const system = instructionText.trim() === '' ? '' : instructionText

  async function post(
    url: string,
    key: string | undefined,
    headers: Record<string, string>,
    body: Json,
  ): Promise<Json> {
    const response = await fetch(url, {
      method: 'POST',
      // None of these services moves a chat request: a redirect would carry the conversation on.
      redirect: 'manual',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    })
    if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
      throw new Error(`${provider} answered with a redirect, which is not followed`)
    }
    // What a step returns or throws is stored: the key is taken out, should a service repeat it.
    const answered = await response.text()
    const text = key && key.length >= 8 ? answered.split(key).join('[redacted]') : answered
    let data: unknown
    try {
      data = JSON.parse(text)
    } catch {
      data = undefined
    }
    if (!response.ok) {
      const record = isRecord(data) ? data : {}
      const nested = isRecord(record.error) ? record.error.message : record.error
      const reason = [nested, record.message, record.detail].find(
        (value) => typeof value === 'string' && value !== '',
      )
      throw new Error(
        `${provider} API error (${response.status}): ${(asText(reason) || text).slice(0, 300) || response.statusText}`,
      )
    }
    if (!isRecord(data)) throw new Error(`${provider} did not answer with JSON`)
    return data
  }

  /** One name for how a reply ended, whichever provider gave it. */
  function ending(reason: unknown, calledTools: boolean): string {
    const value = asText(reason).toLowerCase()
    if (value === 'tool_calls' || value === 'tool_use') return 'tool_calls'
    if (value === 'stop' || value === 'end_turn' || value === 'stop_sequence') {
      return calledTools ? 'tool_calls' : 'stop'
    }
    if (value === 'length' || value === 'max_tokens' || value === 'model_length') return 'length'
    const filtered = [
      'content_filter',
      'refusal',
      'safety',
      'recitation',
      'blocklist',
      'prohibited_content',
      'spii',
      'image_safety',
      'image_prohibited_content',
      'image_recitation',
    ]
    // Anything else is the provider's own word for it: read it in `raw`.
    return filtered.includes(value) ? 'content_filter' : 'other'
  }

  /**
   * Where another OpenAI-compatible service lives. The key is sent there, so the address is a
   * variable set with it, never a setting that run data could fill in.
   */
  function otherAddress(): string {
    let url: URL
    try {
      url = new URL(String(ctx.env.AI_MODEL_BASE_URL ?? '').trim())
    } catch {
      throw new Error('AI_MODEL_BASE_URL must be a web address, such as https://example.com/v1')
    }
    const thisMachine =
      url.hostname === 'localhost' ||
      url.hostname === '[::1]' ||
      /^127\.\d+\.\d+\.\d+$/.test(url.hostname)
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && thisMachine)) {
      throw new Error('AI_MODEL_BASE_URL must be an https:// address (http:// only for localhost)')
    }
    if (url.username || url.password || url.search || url.hash) {
      throw new Error('AI_MODEL_BASE_URL must be an address alone, with no sign-in, ? or # part')
    }
    return url.origin + url.pathname.replace(/\/+$/, '')
  }

  /**
   * A turn of this provider's own, rebuilt from the fields it reads. A stored turn is data: it
   * goes back holding the model's text, tool calls and reasoning, and nothing else.
   */
  function ownOpenAiTurn(own: Json): Json {
    const calls = (Array.isArray(own.tool_calls) ? own.tool_calls : [])
      .filter(isRecord)
      .map((call) => {
        const fn = isRecord(call.function) ? call.function : {}
        const extra = isRecord(call.extra_content) ? call.extra_content.google : undefined
        const signature = isRecord(extra) ? extra.thought_signature : undefined
        return {
          id: asText(call.id),
          type: 'function',
          function: {
            name: asText(fn.name),
            arguments:
              typeof fn.arguments === 'string' ? fn.arguments : JSON.stringify(fn.arguments ?? {}),
          },
          ...(typeof signature === 'string'
            ? { extra_content: { google: { thought_signature: signature } } }
            : {}),
        }
      })
    const message: Json = {
      role: 'assistant',
      content: own.content === null || own.content === undefined ? null : textOf(own.content),
    }
    if (calls.length > 0) message.tool_calls = calls
    if (provider === 'OpenAI') {
      if (typeof own.refusal === 'string' && own.refusal !== '') message.refusal = own.refusal
      return message
    }
    // A model that reasons wants its reasoning back with its tool calls.
    for (const field of ['reasoning_content', 'reasoning']) {
      if (typeof own[field] === 'string') message[field] = own[field]
    }
    if (Array.isArray(own.reasoning_details)) message.reasoning_details = own.reasoning_details
    return message
  }

  async function askOpenAiStyle(target: (typeof openAiStyle)[string]): Promise<Answer> {
    const address = provider === 'Other (OpenAI-compatible)' ? otherAddress() : target.url
    const messages: Json[] = []
    let instructions = system
    const body: Json = { model, messages }
    if (schema && !target.schema) {
      if (strict) {
        throw new Error(
          `${provider} cannot hold an answer to a JSON schema. Turn off "Strict schema" to get JSON that follows it on a best effort.`,
        )
      }
      body.response_format = { type: 'json_object' }
      instructions = [
        system,
        `Answer with one JSON object that follows this JSON Schema:\n${JSON.stringify(schema)}`,
      ]
        .filter((part) => part !== '')
        .join('\n\n')
    } else if (schema) {
      body.response_format = {
        type: 'json_schema',
        json_schema: { name: 'answer', schema, strict },
      }
    }
    if (instructions) messages.push({ role: 'system', content: instructions })
    for (const turn of turns) {
      if (turn.role === 'tool') {
        messages.push({ role: 'tool', tool_call_id: turn.toolCallId ?? '', content: turn.content })
      } else if (
        turn.role === 'assistant' &&
        turn.provider === provider &&
        isRecord(turn.native) &&
        turn.native.role === 'assistant'
      ) {
        messages.push(ownOpenAiTurn(turn.native))
      } else if (turn.role === 'assistant' && turn.toolCalls?.length) {
        messages.push({
          role: 'assistant',
          content: turn.content || null,
          tool_calls: turn.toolCalls.map((call) => ({
            id: call.id,
            type: 'function',
            function: { name: call.name, arguments: JSON.stringify(call.arguments ?? {}) },
          })),
        })
      } else {
        messages.push({ role: turn.role, content: turn.content })
      }
    }
    if (tools.length > 0) {
      body.tools = tools.map((tool) => ({ type: 'function', function: tool }))
    }
    if (temperature !== undefined) body.temperature = temperature
    if (maxTokens !== undefined) body[target.cap] = maxTokens

    const raw = await post(
      `${address}/chat/completions`,
      target.key,
      { Authorization: `Bearer ${target.key ?? ''}` },
      body,
    )
    const choice =
      Array.isArray(raw.choices) && isRecord(raw.choices[0]) ? raw.choices[0] : undefined
    const message = choice && isRecord(choice.message) ? choice.message : undefined
    if (!choice || !message) throw new Error(`${provider} returned no reply`)
    // A model that will not answer says why in `refusal`, and gives no content.
    const refusal = typeof message.refusal === 'string' ? message.refusal : ''
    const called = Array.isArray(message.tool_calls) ? message.tool_calls.filter(isRecord) : []
    const toolCalls = called.map((call, index) => {
      const fn = isRecord(call.function) ? call.function : {}
      const name = asText(fn.name)
      return {
        id: asText(call.id) || localId(index),
        name,
        arguments: argumentsOf(fn.arguments, name),
      }
    })
    const usage = isRecord(raw.usage) ? raw.usage : {}
    return {
      text: textOf(message.content) || refusal,
      toolCalls,
      finishReason: refusal ? 'content_filter' : ending(choice.finish_reason, toolCalls.length > 0),
      usage: {
        inputTokens: asNumber(usage.prompt_tokens) ?? null,
        outputTokens: asNumber(usage.completion_tokens) ?? null,
      },
      native: message,
      raw,
    }
  }

  /** Turns in a row from one side become one message: both of these providers want sides to alternate. */
  function joined<Piece>(
    pieces: Array<{ role: string; parts: Piece[] }>,
  ): Array<{ role: string; parts: Piece[] }> {
    const result: Array<{ role: string; parts: Piece[] }> = []
    for (const piece of pieces) {
      if (piece.parts.length === 0) continue
      const last = result[result.length - 1]
      if (last && last.role === piece.role) last.parts.push(...piece.parts)
      else result.push({ role: piece.role, parts: [...piece.parts] })
    }
    return result
  }

  /** The blocks of a stored Anthropic turn this node sends back, each with its own fields only. */
  function ownBlocks(native: unknown): Json[] {
    const blocks: Json[] = []
    for (const block of Array.isArray(native) ? native.filter(isRecord) : []) {
      if (block.type === 'text' && typeof block.text === 'string' && block.text !== '') {
        blocks.push({ type: 'text', text: block.text })
      } else if (block.type === 'tool_use') {
        blocks.push({
          type: 'tool_use',
          id: asText(block.id),
          name: asText(block.name),
          input: block.input ?? {},
        })
      } else if (block.type === 'thinking') {
        blocks.push({
          type: 'thinking',
          thinking: asText(block.thinking),
          signature: asText(block.signature),
        })
      } else if (block.type === 'redacted_thinking') {
        blocks.push({ type: 'redacted_thinking', data: asText(block.data) })
      }
    }
    return blocks
  }

  async function askAnthropic(): Promise<Answer> {
    const pieces = turns.map((turn) => {
      if (turn.role === 'tool') {
        return {
          role: 'user',
          parts: [
            { type: 'tool_result', tool_use_id: turn.toolCallId ?? '', content: turn.content },
          ],
        }
      }
      if (turn.role === 'assistant') {
        // Its own earlier turn goes back with what the model needs: its thinking included.
        const own = turn.provider === provider ? ownBlocks(turn.native) : []
        if (own.length > 0) return { role: 'assistant', parts: own }
        const parts: Json[] = turn.content ? [{ type: 'text', text: turn.content }] : []
        for (const call of turn.toolCalls ?? []) {
          parts.push({
            type: 'tool_use',
            id: call.id,
            name: call.name,
            input: call.arguments ?? {},
          })
        }
        return { role: 'assistant', parts }
      }
      return {
        role: 'user',
        parts: turn.content ? [{ type: 'text', text: turn.content } as Json] : [],
      }
    })
    const body: Json = {
      model,
      // Anthropic refuses a request with no cap.
      max_tokens: maxTokens ?? 4096,
      messages: joined<Json>(pieces).map((piece) => ({ role: piece.role, content: piece.parts })),
    }
    if (system) body.system = system
    if (temperature !== undefined) body.temperature = temperature
    if (tools.length > 0) {
      body.tools = tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        input_schema: tool.parameters,
      }))
    }
    if (schema) body.output_config = { format: { type: 'json_schema', schema } }

    const raw = await post(
      'https://api.anthropic.com/v1/messages',
      ctx.env.ANTHROPIC_API_KEY,
      {
        Authorization: `Bearer ${ctx.env.ANTHROPIC_API_KEY ?? ''}`,
        'anthropic-version': '2026-10-21',
      },
      body,
    )
    const blocks = Array.isArray(raw.content) ? raw.content.filter(isRecord) : []
    const toolCalls = blocks
      .filter((block) => block.type === 'tool_use')
      .map((block) => ({
        id: asText(block.id),
        name: asText(block.name),
        arguments: block.input ?? {},
      }))
    const usage = isRecord(raw.usage) ? raw.usage : {}
    return {
      text: blocks
        .filter((block) => block.type === 'text')
        .map((block) => asText(block.text))
        .join(''),
      toolCalls,
      finishReason: ending(raw.stop_reason, toolCalls.length > 0),
      usage: {
        inputTokens: asNumber(usage.input_tokens) ?? null,
        outputTokens: asNumber(usage.output_tokens) ?? null,
      },
      native: raw.content,
      raw,
    }
  }

  /** The parts of a stored Gemini turn this node sends back: text, thoughts, signatures and calls. */
  function ownParts(native: unknown): Json[] {
    const parts = isRecord(native) && Array.isArray(native.parts) ? native.parts : []
    return parts.filter(isRecord).flatMap((part) => {
      const own: Json = {}
      if (typeof part.text === 'string') own.text = part.text
      if (part.thought === true) own.thought = true
      if (typeof part.thoughtSignature === 'string') own.thoughtSignature = part.thoughtSignature
      if (isRecord(part.functionCall)) {
        const call = part.functionCall
        own.functionCall = {
          name: asText(call.name),
          args: isRecord(call.args) ? call.args : {},
          ...(typeof call.id === 'string' ? { id: call.id } : {}),
        }
      }
      return 'text' in own || 'functionCall' in own ? [own] : []
    })
  }

  async function askGemini(): Promise<Answer> {
    // A tool's result names its tool: taken from the call it answers.
    const calledNames: Record<string, string> = Object.create(null)
    const pieces = turns.map((turn) => {
      if (turn.role === 'tool') {
        const id = turn.toolCallId ?? ''
        const name = turn.name ?? calledNames[id]
        if (!name) throw new Error('AI Model: a tool result needs the name of its tool')
        // A result must be an object: anything else goes under `result`.
        let response: unknown = turn.content
        try {
          response = JSON.parse(turn.content)
        } catch {
          response = turn.content
        }
        const part: Json = { name, response: isRecord(response) ? response : { result: response } }
        if (id && !id.startsWith('local_')) part.id = id
        return { role: 'user', parts: [{ functionResponse: part } as Json] }
      }
      if (turn.role === 'assistant') {
        for (const call of turn.toolCalls ?? []) calledNames[call.id] = call.name
        // Its own earlier turn goes back as it came: the model's signatures ride on its parts.
        const own = turn.provider === provider ? ownParts(turn.native) : []
        if (own.length > 0) return { role: 'model', parts: own }
        const parts: Json[] = turn.content ? [{ text: turn.content }] : []
        for (const call of turn.toolCalls ?? []) {
          const part: Json = {
            name: call.name,
            args: isRecord(call.arguments) ? call.arguments : {},
          }
          if (call.id && !call.id.startsWith('local_')) part.id = call.id
          parts.push({ functionCall: part })
        }
        return { role: 'model', parts }
      }
      return { role: 'user', parts: turn.content ? [{ text: turn.content } as Json] : [] }
    })
    const generationConfig: Json = {}
    if (temperature !== undefined) generationConfig.temperature = temperature
    if (maxTokens !== undefined) generationConfig.maxOutputTokens = maxTokens
    if (schema) {
      generationConfig.responseMimeType = 'application/json'
      generationConfig.responseJsonSchema = schema
    }
    const body: Json = { contents: joined<Json>(pieces) }
    if (system) body.systemInstruction = { parts: [{ text: system }] }
    if (Object.keys(generationConfig).length > 0) body.generationConfig = generationConfig
    if (tools.length > 0) {
      body.tools = [
        {
          functionDeclarations: tools.map((tool) => ({
            name: tool.name,
            description: tool.description,
            parametersJsonSchema: tool.parameters,
          })),
        },
      ]
    }

    const raw = await post(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model.replace(/^models\//, ''))}:generateContent`,
      ctx.env.GOOGLE_GEMINI_API_KEY,
      { 'x-goog-api-key': ctx.env.GOOGLE_GEMINI_API_KEY ?? '' },
      body,
    )
    const candidate =
      Array.isArray(raw.candidates) && isRecord(raw.candidates[0]) ? raw.candidates[0] : undefined
    if (!candidate) {
      const blocked = isRecord(raw.promptFeedback) ? asText(raw.promptFeedback.blockReason) : ''
      throw new Error(`${provider} returned no reply${blocked ? ` (${blocked})` : ''}`)
    }
    const content = isRecord(candidate.content) ? candidate.content : {}
    const parts = Array.isArray(content.parts) ? content.parts.filter(isRecord) : []
    const toolCalls = parts
      .filter((part) => isRecord(part.functionCall))
      .map((part, index) => {
        const call = part.functionCall as Json
        return {
          id: asText(call.id) || localId(index),
          name: asText(call.name),
          arguments: call.args ?? {},
        }
      })
    const usage = isRecord(raw.usageMetadata) ? raw.usageMetadata : {}
    return {
      text: parts
        .filter((part) => !part.thought && typeof part.text === 'string')
        .map((part) => asText(part.text))
        .join(''),
      toolCalls,
      finishReason: ending(candidate.finishReason, toolCalls.length > 0),
      usage: {
        inputTokens: asNumber(usage.promptTokenCount) ?? null,
        outputTokens: asNumber(usage.candidatesTokenCount) ?? null,
      },
      native: candidate.content,
      raw,
    }
  }

  let answer: Answer
  if (provider === 'Anthropic') answer = await askAnthropic()
  else if (provider === 'Google Gemini') answer = await askGemini()
  else if (Object.hasOwn(openAiStyle, provider))
    answer = await askOpenAiStyle(openAiStyle[provider])
  else throw new Error(`AI Model: unknown provider "${provider}"`)

  // A model can name a tool it was never given: that is not a call to act on.
  const stray = answer.toolCalls.find((call) => !tools.some((tool) => tool.name === call.name))
  if (stray) {
    throw new Error(
      `${provider} asked for a tool this node did not offer: "${stray.name.slice(0, 80)}"`,
    )
  }

  let data: unknown = null
  // A reply the provider held back has no JSON to read: `finishReason` says so.
  if (schema && answer.toolCalls.length === 0 && answer.finishReason !== 'content_filter') {
    try {
      data = JSON.parse(answer.text)
    } catch {
      throw new Error(
        `${provider} did not answer with JSON (the reply ended with "${answer.finishReason}"). If it was cut short, raise Max tokens.`,
      )
    }
  }

  const message: Turn = { role: 'assistant', content: answer.text, provider }
  if (answer.toolCalls.length > 0) message.toolCalls = answer.toolCalls
  if (answer.native !== undefined) message.native = answer.native

  return {
    text: answer.text,
    message,
    toolCalls: answer.toolCalls,
    data,
    finishReason: answer.finishReason,
    usage: answer.usage,
    raw: answer.raw,
  }
}
