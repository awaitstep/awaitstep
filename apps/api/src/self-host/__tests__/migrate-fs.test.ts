import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { carryOverSqliteOwners } from '../migrate-fs.js'

function database(withOldColumn: boolean) {
  const db = new Database(':memory:')
  db.exec(
    `CREATE TABLE user (id text PRIMARY KEY${withOldColumn ? ', instanceOwner integer DEFAULT false NOT NULL' : ''});
     CREATE TABLE instance_owners (user_id text PRIMARY KEY, created_at text NOT NULL);`,
  )
  return db
}

describe('carryOverSqliteOwners', () => {
  it('moves owners from an earlier build’s user column, then drops the column', () => {
    const db = database(true)
    db.exec(`INSERT INTO user VALUES ('u-ama', 1), ('u-kofi', 0);
             INSERT INTO instance_owners VALUES ('u-ama', '2026-01-01T00:00:00.000Z');`)
    db.exec(`INSERT INTO user VALUES ('u-esi', 1)`)
    carryOverSqliteOwners(db)
    expect(db.prepare('SELECT user_id FROM instance_owners ORDER BY user_id').all()).toEqual([
      { user_id: 'u-ama' },
      { user_id: 'u-esi' },
    ])
    const columns = db.prepare(`SELECT name FROM pragma_table_info('user')`).all()
    expect(columns).toEqual([{ name: 'id' }])
  })

  it('leaves a database without the old column alone', () => {
    const db = database(false)
    db.exec(`INSERT INTO user VALUES ('u-ama')`)
    carryOverSqliteOwners(db)
    expect(db.prepare('SELECT * FROM instance_owners').all()).toEqual([])
  })
})
