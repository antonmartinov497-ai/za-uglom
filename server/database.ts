import { readFileSync } from 'node:fs'
import { randomInt } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import type { Command, Game, Result, Shop, Stock } from '../shared/model.ts'
import { execute, startGame, type Sink } from './engine.ts'
import { ensure, invariant } from './errors.ts'
import { createSink, sha } from './ledger.ts'

export function transaction<T>(db: DatabaseSync, mode: 'write' | 'read', fn: () => T): T {
  db.exec(mode === 'write' ? 'BEGIN IMMEDIATE' : 'BEGIN')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK')
    throw error
  }
}

function persist(db: DatabaseSync, game: Game) {
  db.prepare(`INSERT INTO game VALUES (1,?,?,?)
    ON CONFLICT(id) DO UPDATE SET revision=excluded.revision, stage=excluded.stage`)
    .run(game.revision, game.stage, game.seed)
  const saveShop = db.prepare(`INSERT INTO shops VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET day=excluded.day, slot=excluded.slot,
      capacity=excluded.capacity, learning_days=excluded.learning_days, basket=excluded.basket,
      cash=excluded.cash, revenue=excluded.revenue, purchases=excluded.purchases,
      investments=excluded.investments, withdrawn=excluded.withdrawn, checks=excluded.checks,
      missed=excluded.missed, automated=excluded.automated, seq=excluded.seq, head=excluded.head`)
  const saveStock = db.prepare(`INSERT INTO stock VALUES (?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(store,sku) DO UPDATE SET qty=excluded.qty, price=excluded.price,
      enabled=excluded.enabled, floor=excluded.floor, target=excluded.target,
      trend=excluded.trend, today=excluded.today, previous=excluded.previous`)
  for (const s of game.shops) {
    saveShop.run(s.id, s.day, s.slot, s.capacity, s.learningDays, JSON.stringify(s.basket),
      s.cash, s.revenue, s.purchases, s.investments, s.withdrawn, s.checks, s.missed, s.automated, s.seq, s.head)
    Object.values(s.stock).forEach((r, position) => {
      saveStock.run(s.id, r.sku, position, r.qty, r.price, +r.rule.enabled,
        r.rule.floor, r.rule.target, r.trend, r.today, r.previous)
    })
  }
}

export function loadGame(db: DatabaseSync): Game {
  const state = db.prepare('SELECT * FROM game WHERE id=1').get()
  invariant(state, 'Missing game')
  const shops = db.prepare('SELECT *, learning_days AS learningDays FROM shops ORDER BY id').all()
    .map(r => {
      const { learning_days: _, ...fields } = r
      return { ...fields, basket: JSON.parse(String(r.basket)), stock: {} } as unknown as Shop
    })
  const inventory = db.prepare('SELECT * FROM stock ORDER BY store, position')
  for (const r of inventory.iterate()) {
    const row: Stock = {
      sku: String(r.sku), qty: Number(r.qty), price: Number(r.price),
      rule: { enabled: !!r.enabled, floor: Number(r.floor), target: Number(r.target) },
      trend: Number(r.trend), today: Number(r.today), previous: Number(r.previous)
    }
    shops[Number(r.store) - 1]!.stock[row.sku] = row
  }
  return { revision: Number(state.revision), seed: Number(state.seed), stage: state.stage as Game['stage'], shops }
}

export function open(file: string, readOnly = false, seed = randomInt(0x7fffffff)) {
  const db = new DatabaseSync(file, { readOnly })
  try {
    db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA recursive_triggers=ON')
    if (!readOnly) {
      db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL')
      transaction(db, 'write', () => {
        const version = db.prepare('PRAGMA user_version').get()!.user_version
        if (version === 0) {
          db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'))
          persist(db, startGame(seed, createSink(db)))
        } else {
          invariant(version === 1, 'Unknown database version')
        }
      })
    }
    return db
  } catch (err) {
    db.close()
    throw err
  }
}

export class Writer {
  readonly db: DatabaseSync
  private readonly sink: Sink

  constructor(db: DatabaseSync) {
    this.db = db
    this.sink = createSink(db)
  }

  apply(key: string, command: Command): Result {
    const db = this.db
    const fingerprint = sha(command)
    return transaction(db, 'write', () => {
      // Check idempotency before the revision. A retry of a successful request
      // necessarily carries an old revision and must still return its receipt.
      const prior = db.prepare('SELECT * FROM commands WHERE key=?').get(key)
      if (prior) {
        ensure(prior.fingerprint === fingerprint, 'KEY_REUSED', 'Этот ключ уже относится к другой операции.')
        return JSON.parse(String(prior.result)) as Result
      }
      const game = loadGame(db)
      ensure(game.revision === command.revision, 'STALE', 'Состояние уже изменилось. Проверьте обновлённые данные.')
      const run = execute(game, command.store, command.action, this.sink)
      game.revision++
      persist(db, game)
      const result = { revision: game.revision, run }
      db.prepare('INSERT INTO commands VALUES (?,?,?)').run(key, fingerprint, JSON.stringify(result))
      return result
    })
  }
}
