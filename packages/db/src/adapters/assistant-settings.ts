import { aliasedTable, and, asc, eq, ne, sql } from 'drizzle-orm'
import type {
  AssistantInUse,
  AssistantModelRow,
  AssistantModelSecrets,
  AssistantModelWrite,
  AssistantOrgSettings,
  AssistantSettingsStore,
} from '../assistant-types.js'
import type { TokenCrypto } from '../crypto.js'
import { aliasedFrom } from './json-array.js'
import { NoEncryptionKeyError } from './notification-channels.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

/** What a page may show of a model: the key is only told to be there. */
export function modelFields(s: AnyTable) {
  return {
    provider: s.provider,
    models: s.models,
    address: s.address,
    hasKey: sql<unknown>`(${s.key} is not null)`,
    revision: s.revision,
  }
}

type ModelFieldsRow = Omit<AssistantModelRow, 'provider' | 'models' | 'hasKey'> & {
  provider: string | null
  models: string | null
  hasKey: unknown
}

export function toModelRow(row: ModelFieldsRow | undefined): AssistantModelRow | null {
  if (!row?.provider || !row.models) return null
  const { provider, models, address, revision } = row
  const hasKey = row.hasKey === true || row.hasKey === 1
  return { provider, models: JSON.parse(models) as string[], address, hasKey, revision }
}

export interface StoredModelRow {
  provider: string | null
  models: string | null
  address: string | null
  key: string | null
  revision: string
}

/** A stored model with its key opened. */
export async function openModel(
  crypto: TokenCrypto | undefined,
  row: StoredModelRow | undefined,
): Promise<AssistantModelSecrets | null> {
  if (!row?.provider || !row.models) return null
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
  const { provider, models, address, revision } = row
  return { provider, models: JSON.parse(models) as string[], address, key, readable, revision }
}

/** The columns a save writes; without a new key the stored one stays, with who set it. */
export async function modelColumns(
  crypto: TokenCrypto | undefined,
  write: AssistantModelWrite,
): Promise<Record<string, unknown>> {
  if (write.key && !crypto) throw new NoEncryptionKeyError()
  return {
    provider: write.provider,
    models: JSON.stringify(write.models),
    address: write.address,
    revision: write.revision,
    ...(write.key !== undefined && {
      key: write.key ? await crypto!.encrypt(write.key) : null,
      keySetBy: write.setBy,
      keySetAt: write.now,
    }),
  }
}

/** A model with its stored key, for `openModel`. */
function secretFields(m: AnyTable) {
  return {
    provider: m.provider,
    models: m.models,
    address: m.address,
    key: m.key,
    revision: m.revision,
  }
}

interface SettingsTables {
  organization: AnyTable
  assistantSettings: AnyTable
  assistantModels: AnyTable
  member: AnyTable
  user: AnyTable
}

/** Each organization's own models for the Assistant, and whether it is off there. */
export class AssistantSettingsAdapter implements AssistantSettingsStore {
  constructor(
    private db: AnyTable,
    private t: SettingsTables,
    private crypto?: TokenCrypto,
  ) {}

  async get(organizationId: string): Promise<AssistantOrgSettings> {
    const { organization: o, assistantSettings: s, assistantModels: m } = this.t
    const rows: (ModelFieldsRow & {
      off: boolean | null
      id: string | null
      modelOff: boolean | null
    })[] = await this.db
      .select({ off: s.off, id: m.id, modelOff: m.off, ...modelFields(m) })
      .from(o)
      .leftJoin(s, eq(s.organizationId, o.id))
      .leftJoin(m, eq(m.organizationId, o.id))
      .where(eq(o.id, organizationId))
      .orderBy(asc(m.createdAt), asc(m.id))
    return {
      off: rows[0]?.off ?? false,
      models: rows.flatMap((row) => {
        const model = toModelRow(row)
        return model && row.id !== null
          ? [{ id: row.id, off: row.modelOff ?? false, ...model }]
          : []
      }),
    }
  }

  async forUse(organizationId: string, modelId?: string): Promise<AssistantInUse> {
    const { organization: o, assistantSettings: s, assistantModels: m } = this.t
    const any = aliasedTable(m, 'aam')
    const rows = await this.db
      .select({
        off: s.off,
        id: m.id,
        connected: sql<unknown>`exists (select 1 from ${aliasedFrom(any)} where ${any.organizationId} = ${organizationId})`,
        ...secretFields(m),
      })
      .from(o)
      .leftJoin(s, eq(s.organizationId, o.id))
      .leftJoin(m, and(eq(m.organizationId, o.id), eq(m.off, false)))
      .where(eq(o.id, organizationId))
      .orderBy(
        ...(modelId ? [sql`case when ${m.id} = ${modelId} then 0 else 1 end`] : []),
        asc(m.createdAt),
        asc(m.id),
      )
      .limit(1)
    const model = await openModel(this.crypto, rows[0])
    const connected = rows[0]?.connected === true || rows[0]?.connected === 1
    return {
      off: rows[0]?.off ?? false,
      model: model && { id: rows[0].id, ...model },
      providersOff: connected && model === null,
    }
  }

  async forEdit(organizationId: string, id: string): Promise<AssistantModelSecrets | null> {
    const { assistantModels: m } = this.t
    const rows = await this.db
      .select(secretFields(m))
      .from(m)
      .where(and(eq(m.id, id), eq(m.organizationId, organizationId)))
    return openModel(this.crypto, rows[0])
  }

  async addModel(
    organizationId: string,
    id: string,
    write: AssistantModelWrite,
  ): Promise<'added' | 'connected' | 'off'> {
    const { assistantModels: m } = this.t
    const columns = await modelColumns(this.crypto, write)
    const rows = await this.db
      .insert(m)
      .values({ id, organizationId, createdAt: write.now, ...columns })
      .onConflictDoNothing()
      .returning({ id: m.id })
    if (rows.length > 0) return 'added'
    const there = await this.db
      .select({ off: m.off })
      .from(m)
      .where(
        and(
          eq(m.organizationId, organizationId),
          eq(m.provider, write.provider),
          sql`coalesce(${m.address}, '') = ${write.address ?? ''}`,
        ),
      )
    return there[0]?.off ? 'off' : 'connected'
  }

  async editModel(
    organizationId: string,
    id: string,
    write: AssistantModelWrite,
  ): Promise<boolean> {
    const { assistantModels: m } = this.t
    const other = aliasedTable(m, 'aom')
    const columns = await modelColumns(this.crypto, write)
    const rows = await this.db
      .update(m)
      .set(columns)
      .where(
        and(
          eq(m.id, id),
          eq(m.organizationId, organizationId),
          eq(m.provider, write.provider),
          eq(m.revision, write.opened ?? ''),
          sql`not exists (select 1 from ${aliasedFrom(other)} where ${other.organizationId} = ${organizationId} and ${other.provider} = ${write.provider} and coalesce(${other.address}, '') = ${write.address ?? ''} and ${other.id} <> ${id})`,
        ),
      )
      .returning({ id: m.id })
    return rows.length > 0
  }

  async removeModel(organizationId: string, id: string, opened: string): Promise<boolean> {
    const { assistantModels: m } = this.t
    const rows = await this.db
      .delete(m)
      .where(and(eq(m.id, id), eq(m.organizationId, organizationId), eq(m.revision, opened)))
      .returning({ id: m.id })
    return rows.length > 0
  }

  async setOff(organizationId: string, off: boolean): Promise<void> {
    const s = this.t.assistantSettings
    await this.db
      .insert(s)
      .values({ organizationId, off })
      .onConflictDoUpdate({ target: s.organizationId, set: { off } })
  }

  async setModelOff(
    organizationId: string,
    id: string,
    off: boolean,
  ): Promise<{ provider: string; address: string | null } | null> {
    const { assistantModels: m } = this.t
    const rows = await this.db
      .update(m)
      .set({ off })
      .where(and(eq(m.id, id), eq(m.organizationId, organizationId)))
      .returning({ provider: m.provider, address: m.address })
    return rows[0] ?? null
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
}
