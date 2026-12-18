import type { DatabaseSync } from 'node:sqlite'
import { limits } from '../shared/catalog.ts'
import type { Filter, Journal, Report, Snapshot, Totals } from '../shared/model.ts'
import { loadGame } from './database.ts'
import { ensure } from './errors.ts'
import { joinedColumns, normalize, receipts } from './ledger.ts'

const totalsSQL = `count(*) AS count,
  coalesce(sum(delta) FILTER (WHERE kind='sale'),0) AS revenue,
  coalesce(sum(-delta) FILTER (WHERE kind IN ('purchase','auto')),0) AS purchases,
  coalesce(sum(-delta) FILTER (WHERE kind='upgrade'),0) AS investments,
  coalesce(sum(delta) FILTER (WHERE kind='opening'),0) AS capital,
  coalesce(sum(delta) FILTER (WHERE kind IN ('send','receive')),0) AS transfers,
  coalesce(sum(owner),0) AS withdrawn, coalesce(sum(delta),0) AS net`

function conditions(filter: Filter, head: number) {
  const tests = ['o.store=?', 'o.seq<=?', 'o.day BETWEEN ? AND ?']
  const params: (number | string)[] = [filter.store, head, filter.from, filter.to]
  if (filter.kind) {
    tests.push('o.kind=?')
    params.push(filter.kind)
  }
  if (filter.sku) {
    tests.push(`EXISTS (SELECT 1 FROM items x WHERE x.store=o.store AND x.seq=o.seq AND x.sku=?)`)
    params.push(filter.sku)
  }
  const text = normalize(filter.term)
  if (text.startsWith('№') || text.startsWith('#')) {
    tests.push('o.seq=?')
    params.push(text.slice(1).trim())
  } else if (text) {
    tests.push('instr(o.search,?) > 0')
    params.push(text)
  }
  return { where: tests.join(' AND '), params }
}

export function snapshot(db: DatabaseSync): Snapshot {
  const game = loadGame(db)
  const recent: Snapshot['recent'] = {}
  const stmt = db.prepare(`SELECT ${joinedColumns} FROM operations o LEFT JOIN items i USING(store,seq)
    WHERE o.store=? AND o.seq>? ORDER BY o.seq DESC, i.position`)
  for (const shop of game.shops) {
    recent[shop.id] = Array.from(receipts(stmt.iterate(shop.id, shop.seq - 8)))
  }
  return { ...game, recent }
}

export function getReceipt(db: DatabaseSync, store: number, seq: number) {
  const rows = db.prepare(`SELECT ${joinedColumns} FROM operations o LEFT JOIN items i USING(store,seq)
    WHERE o.store=? AND o.seq=? ORDER BY i.position`).iterate(store, seq)
  const first = Array.from(receipts(rows))[0]
  ensure(first, 'NOT_FOUND', 'Нет такой операции.', 404)
  return first
}

export function journal(db: DatabaseSync, filter: Filter): Journal {
  const row = db.prepare('SELECT seq FROM shops WHERE id=?').get(filter.store)
  ensure(row, 'NOT_FOUND', 'Точка не открыта.', 404)
  const head = Math.min(filter.head || Number(row.seq), Number(row.seq))
  const { where, params } = conditions(filter, head)
  // Aggregate whole receipts, not joined lines. The cursor only narrows the page.
  const totals = db.prepare(`SELECT ${totalsSQL} FROM operations o WHERE ${where}`)
    .get(...params) as unknown as Totals
  let page = where
  if (filter.before) {
    page += ' AND o.seq<?'
    params.push(filter.before)
  }
  const rows = db.prepare(`WITH page AS (
      SELECT * FROM operations o WHERE ${page} ORDER BY o.seq DESC LIMIT ?
    ) SELECT ${joinedColumns} FROM page o LEFT JOIN items i USING(store,seq)
    ORDER BY o.seq DESC, i.position`).iterate(...params, limits.page + 1)
  const entries = Array.from(receipts(rows))
  const more = entries.length > limits.page
  if (more) entries.pop()
  return { entries, totals, more, head }
}

export function report(db: DatabaseSync, { store, from, to }: Filter): Report {
  const shop = db.prepare('SELECT day FROM shops WHERE id=?').get(store)
  ensure(shop, 'NOT_FOUND', 'Точка не открыта.', 404)
  const end = Math.min(Number(shop.day), to)
  ensure(from <= end, 'INVALID_RANGE', 'Этот день ещё не наступил.', 400)
  const range = 'store=? AND day BETWEEN ? AND ?'
  const totals = db.prepare(`SELECT ${totalsSQL} FROM operations WHERE ${range}`)
    .get(store, from, end) as unknown as Totals
  const previous = db.prepare('SELECT after FROM operations WHERE store=? AND day<? ORDER BY seq DESC LIMIT 1')
    .get(store, from)
  const latest = db.prepare('SELECT after FROM operations WHERE store=? AND day<=? ORDER BY seq DESC LIMIT 1')
    .get(store, end)
  const byDay = db.prepare(`SELECT day,
    coalesce(sum(delta) FILTER (WHERE kind='sale'),0) AS revenue,
    coalesce(sum(-delta) FILTER (WHERE kind IN ('purchase','auto','upgrade')),0) AS spent,
    count(*) FILTER (WHERE kind='sale') AS checks, count(*) FILTER (WHERE kind='miss') AS missed
    FROM operations WHERE ${range} GROUP BY day ORDER BY day DESC LIMIT 90`)
    .all(store, from, end) as unknown as Report['byDay']
  const bySku = db.prepare(`SELECT i.sku,
      coalesce(sum(i.qty) FILTER (WHERE o.kind='sale'),0) AS sold,
      coalesce(sum(i.qty*i.price) FILTER (WHERE o.kind='sale'),0) AS revenue,
      coalesce(sum(i.qty) FILTER (WHERE o.kind IN ('purchase','auto')),0) AS bought,
      coalesce(sum(i.qty*i.price) FILTER (WHERE o.kind IN ('purchase','auto')),0) AS spent
    FROM operations o JOIN items i USING(store,seq) WHERE o.store=? AND day BETWEEN ? AND ?
    AND o.kind IN ('sale','purchase','auto') GROUP BY i.sku ORDER BY revenue DESC, i.sku`)
    .all(store, from, end) as unknown as Report['bySku']
  return { from, to: end, totals, opening: Number(previous?.after ?? 0),
    closing: Number(latest?.after ?? 0), byDay, bySku }
}
