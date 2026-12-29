import {
  bigint,
  boolean,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
} from 'drizzle-orm/pg-core'
import { sql } from 'drizzle-orm'
import { organization, user } from './auth.js'
import { isoTimestamp } from './iso-timestamp.js'
import { workflows } from './workflows.js'

// Whether an organization's Assistant is off. No row: it is on.
export const assistantSettings = pgTable('assistant_settings', {
  organizationId: text('organization_id')
    .primaryKey()
    .references(() => organization.id, { onDelete: 'cascade' }),
  off: boolean('off').notNull().default(false),
})

// The models an organization's Assistant can use. None: the instance's own, when it has one.
export const assistantModels = pgTable(
  'assistant_models',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    // What people know it by: a provider can be there more than once.
    name: text('name').notNull().default(''),
    provider: text('provider').notNull(),
    // A JSON array of names; the first answers unless another is picked.
    models: text('models').notNull(),
    // Set for a provider without an address of its own.
    address: text('address'),
    // Encrypted, and never read by a page. Null for an address that needs none.
    key: text('key'),
    keySetBy: text('key_set_by').references(() => user.id, { onDelete: 'set null' }),
    keySetAt: isoTimestamp('key_set_at'),
    // A new one with every save, so an edit of an older one is refused.
    revision: text('revision').notNull(),
    // Connected, but not to be used: its key and models are kept.
    off: boolean('off').notNull().default(false),
    createdAt: isoTimestamp('created_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_assistant_models_name').on(table.organizationId, sql`lower(${table.name})`),
  ],
)

// One person's conversation with the Assistant, in one organization.
export const assistantChats = pgTable(
  'assistant_chats',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    // The workflow it was last about.
    workflowId: text('workflow_id').references(() => workflows.id, { onDelete: 'set null' }),
    createdAt: isoTimestamp('created_at').notNull(),
    updatedAt: isoTimestamp('updated_at').notNull(),
    // All its answers used, added up as they come in; null until one was counted.
    // Cached tokens and cache writes are part of the input.
    inputTokens: bigint('input_tokens', { mode: 'number' }),
    cachedTokens: bigint('cached_tokens', { mode: 'number' }),
    cacheWriteTokens: bigint('cache_write_tokens', { mode: 'number' }),
    outputTokens: bigint('output_tokens', { mode: 'number' }),
    // What was looked up and done for its messages was let go, as nobody wrote in it for a while.
    trimmed: boolean('trimmed').notNull().default(false),
  },
  (table) => [
    index('idx_assistant_chats_person').on(table.organizationId, table.userId, table.updatedAt),
    index('idx_assistant_chats_user').on(table.userId),
    index('idx_assistant_chats_workflow').on(table.workflowId),
    index('idx_assistant_chats_idle')
      .on(table.updatedAt)
      .where(sql`not trimmed`),
  ],
)

// What the Assistant used in one organization on one day (UTC), a row per
// connection, model and workflow: running totals, so no answer has a row of its own.
export const assistantUsage = pgTable(
  'assistant_usage',
  {
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    day: text('day').notNull(),
    // No foreign keys: what was used stays when either is deleted. Empty for the
    // instance's model, and for a chat about no workflow.
    connectionId: text('connection_id').notNull(),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    workflowId: text('workflow_id').notNull(),
    // What the connection was called.
    name: text('name').notNull(),
    // Null while the provider sent no counts.
    inputTokens: bigint('input_tokens', { mode: 'number' }),
    cachedTokens: bigint('cached_tokens', { mode: 'number' }),
    cacheWriteTokens: bigint('cache_write_tokens', { mode: 'number' }),
    outputTokens: bigint('output_tokens', { mode: 'number' }),
  },
  (table) => [
    primaryKey({
      name: 'pk_assistant_usage',
      columns: [
        table.organizationId,
        table.day,
        table.connectionId,
        table.provider,
        table.model,
        table.workflowId,
      ],
    }),
    index('idx_assistant_usage_day').on(table.day),
  ],
)

// One message of the person, and the work that answers it.
export const assistantTurns = pgTable(
  'assistant_turns',
  {
    id: text('id').primaryKey(),
    chatId: text('chat_id')
      .notNull()
      .references(() => assistantChats.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    text: text('text').notNull(),
    status: text('status', { enum: ['running', 'done', 'stopped', 'failed'] }).notNull(),
    // Why it stopped or failed: a fixed code the page has words for.
    reason: text('reason'),
    // The page it was asked on, and what the model is told of it: JSON.
    place: text('place').notNull(),
    // When the work last said it is still going: silent for long enough, it is dead.
    heardAt: isoTimestamp('heard_at').notNull(),
    createdAt: isoTimestamp('created_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_assistant_turns_seq').on(table.chatId, table.seq),
    uniqueIndex('uq_assistant_turns_running')
      .on(table.chatId)
      .where(sql`status = 'running'`),
  ],
)

// What was said and done in a turn, in order, as the model is sent it again.
export const assistantRounds = pgTable(
  'assistant_rounds',
  {
    turnId: text('turn_id')
      .notNull()
      .references(() => assistantTurns.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    // JSON: the answer's text and tool calls, or the tools' results.
    content: text('content').notNull(),
    // The provider's own form of an answer, only for the same model again: which one, and JSON.
    nativeFor: text('native_for'),
    native: text('native'),
    // What its page shows of it, JSON: a page never reads the tools' answers.
    shown: text('shown').notNull(),
  },
  (table) => [primaryKey({ columns: [table.turnId, table.seq] })],
)

// A workflow's draft as it was before a turn first changed it. The newest per
// person and workflow: an older one could not be put back.
export const assistantUndo = pgTable(
  'assistant_undo',
  {
    id: text('id').primaryKey(),
    turnId: text('turn_id')
      .notNull()
      .references(() => assistantTurns.id, { onDelete: 'cascade' }),
    workflowId: text('workflow_id')
      .notNull()
      .references(() => workflows.id, { onDelete: 'cascade' }),
    // `mixed`: someone else changed the draft between two of the turn's changes.
    state: text('state', { enum: ['kept', 'undone', 'mixed'] }).notNull(),
    // The draft an undo (or then a redo) puts back: its version row and its
    // project files, as JSON. What it replaces takes its place here.
    content: text('content').notNull(),
    // Which state of the draft this row last left: another one means it changed since.
    stamp: text('stamp').notNull(),
    // The press that last put it back.
    claim: text('claim'),
  },
  (table) => [
    uniqueIndex('uq_assistant_undo_turn').on(table.turnId, table.workflowId),
    index('idx_assistant_undo_workflow').on(table.workflowId),
  ],
)

// What the Assistant would change in a workflow for one person, who hasn't kept or
// discarded all of it yet: only what differs, read on top of the workflow as saved.
export const assistantProposals = pgTable(
  'assistant_proposals',
  {
    workflowId: text('workflow_id')
      .notNull()
      .references(() => workflows.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    // The message that last changed it. Null once its chat is gone: the changes outlive it.
    turnId: text('turn_id').references(() => assistantTurns.id, { onDelete: 'set null' }),
    // The changed nodes, edges and files, each with a hash of what it replaces: JSON.
    content: text('content').notNull(),
    // What a chat lists of it: each change by name, and what became of it. JSON.
    changes: text('changes').notNull(),
    // A new one with every write, so a write or a press on an older one is refused.
    revision: text('revision').notNull(),
    updatedAt: isoTimestamp('updated_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.workflowId, table.userId] }),
    index('idx_assistant_proposals_user').on(table.userId),
    index('idx_assistant_proposals_turn').on(table.turnId),
  ],
)

// Something the Assistant asked for that only the person's press carries out.
export const assistantActions = pgTable(
  'assistant_actions',
  {
    id: text('id').primaryKey(),
    turnId: text('turn_id')
      .notNull()
      .references(() => assistantTurns.id, { onDelete: 'cascade' }),
    kind: text('kind', {
      enum: ['deploy', 'run', 'test', 'take-down', 'delete', 'variables', 'publish', 'install'],
    }).notNull(),
    // The workflow, the Library item a `publish` is of, or the project an
    // `install` was asked in. No foreign key: a
    // deleted workflow's card still says it was deleted.
    targetId: text('target_id').notNull(),
    // What the tool is called with, and what the card says: JSON, from our own data.
    input: text('input').notNull(),
    facts: text('facts').notNull(),
    // All it ships, as it was when it was asked for: another one means it is out of date.
    stamp: text('stamp').notNull(),
    status: text('status', {
      enum: ['waiting', 'working', 'done', 'failed', 'cancelled'],
    }).notNull(),
    // How it went: JSON.
    result: text('result'),
    expiresAt: isoTimestamp('expires_at').notNull(),
    createdAt: isoTimestamp('created_at').notNull(),
    pressedAt: isoTimestamp('pressed_at'),
  },
  (table) => [index('idx_assistant_actions_turn').on(table.turnId, table.createdAt)],
)
