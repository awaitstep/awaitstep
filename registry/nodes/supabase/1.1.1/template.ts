import { createClient } from '@supabase/supabase-js'

export default async function (ctx) {
  function supabaseUrl(): string {
    const raw = String(ctx.config.supabaseUrl ?? '')
    let url: URL
    try {
      url = new URL(raw)
    } catch {
      throw new Error('Supabase URL must be a valid URL')
    }
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      !/^[a-z0-9-]+\.supabase\.co$/i.test(url.hostname)
    ) {
      throw new Error('Supabase URL must be an https://<project>.supabase.co URL')
    }
    return url.origin
  }

  const supabase = createClient(supabaseUrl(), ctx.env.SUPABASE_ANON_KEY)
  const action = ctx.config.action
  const table = ctx.config.table

  function parseJson(value: unknown): unknown {
    if (typeof value !== 'string') return value
    try {
      return JSON.parse(value)
    } catch {
      throw new Error(
        'Invalid JSON input: ' + (value.length > 100 ? value.slice(0, 100) + '...' : value),
      )
    }
  }

  // The API reads these as its own settings, not as a column, also after a table name and a dot.
  const API_NAMES = /(^|\.)(select|columns|on_conflict|limit|offset|order|and|or)$/
  // Any other operator compares with the text "null", so one like neq would match nearly every row.
  const NULL_OPS = ['is', 'not.is']

  /** Adds the filter to the query. One that can't be used stops the step: dropping it would reach every row. */
  function applyFilter(query: any, filter: unknown) {
    let parsed = filter
    if (typeof filter === 'string') {
      try {
        parsed = JSON.parse(filter)
      } catch {
        throw new Error('Invalid JSON in filter field')
      }
    }
    if (Array.isArray(parsed)) {
      throw new Error('Filter must be one condition with column, op and value, not a list')
    }
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('Filter is set but has no condition: it needs column, op and value')
    }
    const { column, op, value } = parsed as Record<string, unknown>
    const missing: string[] = []
    if (typeof column !== 'string' || !column.trim()) missing.push('column')
    if (typeof op !== 'string' || !op.trim()) missing.push('op')
    if (value === undefined) missing.push('value')
    if (missing.length > 0) {
      throw new Error(`Filter needs column, op and value. Missing or empty: ${missing.join(', ')}`)
    }
    const name = String(column).trim()
    const operator = String(op).trim()
    if (value === null && !NULL_OPS.includes(operator)) {
      throw new Error(`Filter has no value for "${name}". To match empty cells, use the op "is"`)
    }
    return query.filter(name.replace(API_NAMES, '$1"$2"'), operator, value)
  }

  // An empty field reads the whole table. An expression that gave nothing is not an empty field.
  const hasFilter = 'filter' in ctx.config && ctx.config.filter !== ''

  switch (action) {
    case 'Insert Row': {
      const data = parseJson(ctx.config.data) as Record<string, unknown>
      const { data: rows, error } = await supabase.from(table).insert(data).select()
      if (error) throw new Error(`Supabase error: ${error.message}`)
      return { rows, count: rows?.length ?? 0, data: { rows } }
    }

    case 'Select Rows': {
      const columns = ctx.config.columns ?? '*'
      let query = supabase
        .from(table)
        .select(columns)
        .limit(ctx.config.limit ?? 100)
      if (hasFilter) query = applyFilter(query, ctx.config.filter)
      const { data: rows, error } = await query
      if (error) throw new Error(`Supabase error: ${error.message}`)
      return { rows, count: rows?.length ?? 0, data: { rows } }
    }

    case 'Update Rows': {
      if (!hasFilter) {
        throw new Error('Update Rows requires a filter to prevent updating all rows')
      }
      const data = parseJson(ctx.config.data) as Record<string, unknown>
      let query = supabase.from(table).update(data)
      query = applyFilter(query, ctx.config.filter)
      const { data: rows, error } = await query.select()
      if (error) throw new Error(`Supabase error: ${error.message}`)
      return { rows, count: rows?.length ?? 0, data: { rows } }
    }

    case 'Delete Rows': {
      if (!hasFilter) {
        throw new Error('Delete Rows requires a filter to prevent deleting all rows')
      }
      let query = supabase.from(table).delete()
      query = applyFilter(query, ctx.config.filter)
      const { data: rows, error } = await query.select()
      if (error) throw new Error(`Supabase error: ${error.message}`)
      return { rows, count: rows?.length ?? 0, data: { rows } }
    }

    case 'Upsert Row': {
      const data = parseJson(ctx.config.data) as Record<string, unknown>
      const { data: rows, error } = await supabase.from(table).upsert(data).select()
      if (error) throw new Error(`Supabase error: ${error.message}`)
      return { rows, count: rows?.length ?? 0, data: { rows } }
    }

    case 'Count Rows': {
      let query = supabase.from(table).select('*', { count: 'exact', head: true })
      if (hasFilter) query = applyFilter(query, ctx.config.filter)
      const { count, error } = await query
      if (error) throw new Error(`Supabase error: ${error.message}`)
      return { rows: [], count: count ?? 0, data: { count } }
    }

    case 'RPC': {
      if (!ctx.config.functionName) throw new Error('Function Name is required for RPC')
      const args = (parseJson(ctx.config.args) ?? {}) as Record<string, unknown>
      const { data, error } = await supabase.rpc(String(ctx.config.functionName), args)
      if (error) throw new Error(`Supabase error: ${error.message}`)
      return {
        rows: Array.isArray(data) ? data : [],
        count: Array.isArray(data) ? data.length : 0,
        data: { result: data },
      }
    }

    default:
      throw new Error(`Unknown action: ${action}`)
  }
}
