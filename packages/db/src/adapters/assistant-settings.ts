import { and, asc, eq, isNull, ne, sql, type SQL } from 'drizzle-orm'
import type {
  AssistantModelRow,
  AssistantModelSecrets,
  AssistantModelWrite,
  AssistantOrgSettings,
  AssistantSettingsStore,
} from '../assistant-types.js'
import type { TokenCrypto } from '../crypto.js'
import { NoEncryptionKeyError } from './notification-channels.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

/** What a page may show of a model: the key is only told to be there. */
export function modelFields(s: AnyTable, u: AnyTable) {
  return {
    provider: s.provider,
    model: s.model,
    address: s.address,
    hasKey: sql<unknown>`(${s.key} is not null)`,
    keySetByName: u.name,
    keySetAt: s.keySetAt,
    revision: s.revision,
  }
}

type ModelFieldsRow = Omit<AssistantModelRow, 'provider' | 'model' | 'hasKey'> & {
  provider: string | null
  model: string | null
  hasKey: unknown
}

export function toModelRow(row: ModelFieldsRow | undefined): AssistantModelRow | null {
  if (!row?.provider || !row.model) return null
  const { provider, model, address, keySetByName, keySetAt, revision } = row
  const hasKey = row.hasKey === true || row.hasKey === 1
  return { provider, model, address, hasKey, keySetByName, keySetAt, revision }
}

export interface StoredModelRow {
  provider: string | null
  model: string | null
  address: string | null
  key: string | null
  revision: string
}

/** A stored model with its key opened. */
export async function openModel(
  crypto: TokenCrypto | undefined,
  row: StoredModelRow | undefined,
): Promise<AssistantModelSecrets | null> {
  if (!row?.provider || !row.model) return null
  let key: string | null = null
  let readable = true
  if (row.key !== null) {
    try {
      if (!crypto) throw new NoEncryptionKeyError()
      key = await crypto.decrypt(row.key)
    } catch {
      readable = false
    }
  }
  const { provider, model, address, revision } = row
  return { provider, model, address, key, readable, revision }
}

/** The columns a save writes; without a new key the stored one stays, with who set it. */
export async function modelColumns(
  crypto: TokenCrypto | undefined,
  write: AssistantModelWrite,
): Promise<Record<string, unknown>> {
  if (write.key && !crypto) throw new NoEncryptionKeyError()
  return {
    provider: write.provider,
    model: write.model,
    address: write.address,
    revision: write.revision,
    ...(write.key !== undefined && {
      key: write.key ? await crypto!.encrypt(write.key) : null,
      keySetBy: write.setBy,
      keySetAt: write.now,
    }),
  }
}

/** Each organization's own model for the Assistant, and whether it is off there. */
export class AssistantSettingsAdapter implements AssistantSettingsStore {
  constructor(
    private db: AnyTable,
    private t: { assistantSettings: AnyTable; member: AnyTable; user: AnyTable },
    private crypto?: TokenCrypto,
  ) {}

  async get(organizationId: string): Promise<AssistantOrgSettings> {
    const { assistantSettings: s, user: u } = this.t
    const rows = await this.db
      .select({ off: s.off, ...modelFields(s, u) })
      .from(s)
      .leftJoin(u, eq(u.id, s.keySetBy))
      .where(eq(s.organizationId, organizationId))
      .limit(1)
    return { off: rows[0]?.off ?? false, model: toModelRow(rows[0]) }
  }

  async forUse(
    organizationId: string,
  ): Promise<{ off: boolean; model: AssistantModelSecrets | null }> {
    const s = this.t.assistantSettings
    const rows = await this.db
      .select({
        off: s.off,
        provider: s.provider,
        model: s.model,
        address: s.address,
        key: s.key,
        revision: s.revision,
      })
      .from(s)
      .where(eq(s.organizationId, organizationId))
      .limit(1)
    return { off: rows[0]?.off ?? false, model: await openModel(this.crypto, rows[0]) }
  }

  async saveModel(organizationId: string, write: AssistantModelWrite): Promise<boolean> {
    const s = this.t.assistantSettings
    const columns = await modelColumns(this.crypto, write)
    if (await this.updated(organizationId, columns, this.opened(write.opened))) return true
    return write.opened === null && this.inserted(organizationId, columns, s)
  }

  async removeModel(organizationId: string, opened: string): Promise<boolean> {
    const empty = {
      provider: null,
      model: null,
      address: null,
      key: null,
      keySetBy: null,
      keySetAt: null,
    }
    return this.updated(organizationId, empty, this.opened(opened))
  }

  async setOff(organizationId: string, off: boolean): Promise<void> {
    const s = this.t.assistantSettings
    await this.db
      .insert(s)
      .values({ organizationId, off, revision: 'none' })
      .onConflictDoUpdate({ target: s.organizationId, set: { off } })
  }

  async ownerName(organizationId: string): Promise<string | null> {
    const { member: m, user: u } = this.t
    const rows = await this.db
      .select({ name: u.name })
      .from(m)
      .innerJoin(u, eq(u.id, m.userId))
      .where(and(eq(m.organizationId, organizationId), eq(m.role, 'owner'), ne(u.name, '')))
      .orderBy(asc(m.createdAt), asc(u.id))
      .limit(1)
    return rows[0]?.name ?? null
  }

  /** "The model is still the one the edit was opened on", or there is still none. */
  private opened(revision: string | null): SQL {
    const s = this.t.assistantSettings
    return revision === null ? isNull(s.provider) : eq(s.revision, revision)
  }

  private async updated(
    organizationId: string,
    columns: Record<string, unknown>,
    only: SQL,
  ): Promise<boolean> {
    const s = this.t.assistantSettings
    const rows = await this.db
      .update(s)
      .set(columns)
      .where(and(eq(s.organizationId, organizationId), only))
      .returning({ organizationId: s.organizationId })
    return rows.length > 0
  }

  /** A first row; false when another save made one meanwhile. */
  private async inserted(
    organizationId: string,
    columns: Record<string, unknown>,
    s: AnyTable,
  ): Promise<boolean> {
    const rows = await this.db
      .insert(s)
      .values({ organizationId, off: false, ...columns })
      .onConflictDoNothing({ target: s.organizationId })
      .returning({ organizationId: s.organizationId })
    return rows.length > 0
  }
}
