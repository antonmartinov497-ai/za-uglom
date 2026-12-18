import { createHash } from 'node:crypto'
import type { DatabaseSync, SQLOutputValue } from 'node:sqlite'
import { catalog, guests, kinds } from '../shared/catalog.ts'
import type { Entry, Line, Receipt } from '../shared/model.ts'
import type { Sink } from './engine.ts'

export type Row = Record<string, SQLOutputValue>
export function sha(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

// Use positional fields, independent of the order SQLite returns object keys.
export function digest(e: Entry, parent: string) {
  return sha([parent, e.store, e.seq, e.day, e.time, e.kind, e.before, e.delta, e.after, e.owner,
    e.items.map(i => [i.sku, i.qty, i.price, i.before, i.delta, i.after]), e.details])
}

export function normalize(text: string) {
  return text.toLowerCase().replaceAll('ё', 'е').trim()
}

export function createSink(db: DatabaseSync): Sink {
  const operation = db.prepare('INSERT INTO operations VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
  const item = db.prepare('INSERT INTO items VALUES (?,?,?,?,?,?,?,?,?)')
  return (e, parent) => {
    const hash = digest(e, parent)
    const search = normalize([e.seq, kinds[e.kind], e.details.reason, e.details.pair,
      e.details.guest === undefined ? '' : guests[e.details.guest],
      ...e.items.map(i => catalog[i.sku]!.name)].join(' '))
    operation.run(e.store, e.seq, e.day, e.time, e.kind, e.before, e.delta, e.after,
      e.owner, JSON.stringify(e.details), search, parent, hash)
    e.items.forEach((i, index) => {
      item.run(e.store, e.seq, index, i.sku, i.qty, i.price, i.before, i.delta, i.after)
    })
    return hash
  }
}

// Bulk hydrate a page in one pass. Consumers can also replay this ordered
// join as a stream without allocating an array proportional to the journal.
export const joinedColumns = `o.store, o.seq, o.day, o.time, o.kind, o.before, o.delta, o.after,
  o.owner, o.details, o.parent, o.hash, i.sku, i.qty, i.price,
  i.before AS ib, i.delta AS idelta, i.after AS ia`

export function* receipts(rows: Iterable<Row>): Generator<Receipt> {
  let current: Receipt | undefined
  for (const r of rows) {
    if (!current || current.seq !== r.seq || current.store !== r.store) {
      if (current) yield current
      current = {
        store: Number(r.store), seq: Number(r.seq), day: Number(r.day), time: String(r.time),
        kind: r.kind as Entry['kind'], before: Number(r.before), delta: Number(r.delta), after: Number(r.after),
        owner: Number(r.owner), details: JSON.parse(String(r.details)), parent: String(r.parent),
        hash: String(r.hash), items: []
      }
    }
    if (r.sku !== null) {
      const line: Line = {
        sku: String(r.sku), qty: Number(r.qty), price: Number(r.price), before: Number(r.ib),
        delta: Number(r.idelta), after: Number(r.ia)
      }
      current.items.push(line)
    }
  }
  if (current) yield current
}
