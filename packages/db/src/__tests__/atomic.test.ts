import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { atomically } from '../adapters/atomic.js'

// Two processes on one SQLite file: the web server and the background jobs.
describe('a unit that reads before it writes, on SQLite', () => {
  let folder: string
  let mine: Database.Database
  let other: Database.Database

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'atomic-'))
    const open = () => new Database(join(folder, 'app.db'), { timeout: 0 })
    mine = open()
    mine.pragma('journal_mode = WAL')
    mine.exec('create table note (text text)')
    other = open()
  })

  afterEach(() => {
    mine.close()
    other.close()
    rmSync(folder, { recursive: true })
  })

  it('still writes when another process writes in between', async () => {
    const db = drizzle(mine)
    const theirs = () => other.exec("insert into note values ('theirs')")
    let refused: unknown
    const between = {
      run() {
        try {
          theirs()
        } catch (error) {
          refused = error
        }
      },
    }
    await atomically(db, (tx) => [
      { run: () => tx.all(sql`select * from note`) },
      between,
      { run: () => tx.run(sql`insert into note values ('mine')`) },
    ])
    // The other one waits its turn (here, for no time at all), and then writes too.
    expect(refused).toMatchObject({ code: 'SQLITE_BUSY' })
    theirs()
    expect(mine.prepare('select text from note').pluck().all()).toEqual(['mine', 'theirs'])
  })
})
