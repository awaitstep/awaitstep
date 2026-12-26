# AI Model

One node for talking to a language model, whichever company runs it. Pick a provider and a model; the settings and the outputs stay the same, so a workflow changes provider by changing one setting.

Install it from the [Marketplace](./marketplace.md). The provider's own nodes (OpenAI, Anthropic, Google Gemini) stay for what only that provider does: embeddings, pictures, moderation, web search.

## Providers and keys

| Provider                  | Variable the key is read from |
| ------------------------- | ----------------------------- |
| OpenAI                    | `OPENAI_API_KEY`              |
| Anthropic                 | `ANTHROPIC_API_KEY`           |
| Google Gemini             | `GOOGLE_GEMINI_API_KEY`       |
| DeepSeek                  | `DEEPSEEK_API_KEY`            |
| OpenRouter                | `OPENROUTER_API_KEY`          |
| Groq                      | `GROQ_API_KEY`                |
| Mistral                   | `MISTRAL_API_KEY`             |
| Other (OpenAI-compatible) | `AI_MODEL_API_KEY`            |

A deploy asks only for the key of the provider each node has chosen.

**Other (OpenAI-compatible)** is a self-hosted model, or any service that speaks the OpenAI chat format. Its address is a variable too, `AI_MODEL_BASE_URL`, up to and including `/v1` (`https://example.com/v1`):

- The key is sent to that address, so it is set once with the key and cannot come from a run's data.
- It must be `https://`. `http://` is taken only for `localhost`, for a model on your own machine during a test.
- One workflow has one such service: every **Other** node in it uses the same address and key.

**Model** is the model's id as the provider names it. The node sends it as written.

## Settings

| Setting             | What it holds                                                                                |
| ------------------- | -------------------------------------------------------------------------------------------- |
| Instructions        | What the model is and how it should answer.                                                  |
| Message             | The new message. Empty when the conversation already ends with one, or with a tool's result. |
| Conversation so far | Earlier turns, oldest first.                                                                 |
| Tools               | The tools the model may ask for.                                                             |
| JSON schema         | The shape the answer must have.                                                              |
| Strict schema       | On by default: asks the provider to hold the answer to the schema.                           |
| Temperature         | How varied the answer is. Empty leaves the model's own setting.                              |
| Max tokens          | The longest answer allowed. Anthropic needs one: 4096 when left empty.                       |

## Outputs

| Output         | What it is                                                                                         |
| -------------- | -------------------------------------------------------------------------------------------------- |
| `text`         | The reply as text.                                                                                 |
| `message`      | The model's turn, ready to add to the conversation.                                                |
| `toolCalls`    | The tools the model asked for: `[{ id, name, arguments }]`, empty if none.                         |
| `data`         | The answer parsed as JSON, when a JSON schema was given.                                           |
| `finishReason` | `stop`, `tool_calls`, `length`, `content_filter` or `other` (the provider's own word is in `raw`). |
| `usage`        | `{ inputTokens, outputTokens }`.                                                                   |
| `raw`          | The provider's full answer.                                                                        |

## A conversation

A message is `{ role, content }`, with `role` one of `user`, `assistant` or `tool`. Instructions go in **Instructions**: a `system` turn in the list is refused. Keep the turns wherever your workflow keeps state, and hand them to the node:

- **Conversation so far:** <code v-pre>{{load_chat.history}}</code>
- **Message:** <code v-pre>{{load_chat.message}}</code>

To carry the conversation on, store the new message and the node's `message` output after the earlier turns:

```ts
const next = [
  ...inputs.load_chat.history,
  { role: 'user', content: inputs.load_chat.message },
  inputs.ask.message,
]
```

`message` also carries what its provider needs to read its own turn again. Store it whole; do not rebuild it from `text`.

Give **Conversation so far** one expression that is the whole list. Text typed around an expression inside the JSON breaks as soon as a message holds a quote or a new line. Put the new text in **Message**, or build the list in a step.

## Tools

A tool is `{ name, description, parameters }`, with `parameters` a JSON Schema for its inputs:

```json
[
  {
    "name": "get_weather",
    "description": "The weather in a city right now",
    "parameters": {
      "type": "object",
      "properties": { "city": { "type": "string" } },
      "required": ["city"]
    }
  }
]
```

The node does not run tools. When the model asks for one, `finishReason` is `tool_calls` and `toolCalls` lists what it asked for. One round on the canvas:

1. **AI Model** `ask`, with the tools.
2. **Branch** on `ask.toolCalls.length > 0`.
3. A **step** runs every tool the model asked for and returns the conversation with the results added:

   ```ts
   export default async function run_tools({ inputs }) {
     const results = []
     for (const call of inputs.ask.toolCalls) {
       const weather = await lookUpWeather(call.arguments.city)
       results.push({ role: 'tool', toolCallId: call.id, name: call.name, content: weather })
     }
     return {
       messages: [
         ...inputs.load_chat.history,
         { role: 'user', content: inputs.load_chat.message },
         inputs.ask.message,
         ...results,
       ],
     }
   }
   ```

4. A second **AI Model** with the same tools, **Conversation so far** set to <code v-pre>{{run_tools.messages}}</code> and **Message** left empty, gives the final reply.

Every call in `toolCalls` needs its own `tool` message before the model is asked again: a provider refuses a conversation with a call left unanswered.

## An answer in a set shape

Give **JSON schema** a JSON Schema and read the parsed answer from `data`:

```json
{
  "type": "object",
  "properties": { "sentiment": { "type": "string", "enum": ["good", "bad"] } },
  "required": ["sentiment"],
  "additionalProperties": false
}
```

- Providers that hold an answer to a schema want `additionalProperties: false` on every object and every property listed in `required`.
- DeepSeek cannot promise a schema. With **Strict schema** on, the node refuses; turn it off and the schema is followed on a best effort.
- If the reply is cut short (`finishReason` `length`) the JSON is incomplete and the step fails: raise **Max tokens**.
- If the model refuses or the provider holds the reply back, `finishReason` is `content_filter` and `data` is empty; the step does not fail.

## What to trust

What a model writes is shaped by everything it read: the person's message, a tool's result, a page it was given. Treat `text`, `data` and `toolCalls` as you would any outside input.

- **Check before acting.** The node refuses a call to a tool it did not offer. The arguments are the model's: check them in the step that runs the tool, and never put them straight into a query, an address or code.
- **`data` is asked for, not proven.** The node parses the answer; it does not check it against the schema. A service that ignores the schema can return any JSON.
- **Build the conversation from turns your workflow stored.** A list sent by a caller can hold turns the model never wrote. Take the caller's new message, not their history.
- **Type the model.** A model id taken from a run's input lets a caller pick the most expensive one.
- **The step's output is stored.** `message` and `raw` hold the model's reasoning when the provider returns it, and anyone who can view the workflow's runs can read them.

## What it does not do

- It does not loop. A model that keeps asking for tools needs one round per call drawn on the canvas.
- It does not stream the reply.
- It takes text only: no pictures, files or sound.
