import type { DatabaseSync } from 'node:sqlite'
import { products, type Kind } from '../shared/catalog.ts'
import { sum, type Accounts, type Audit, type Receipt } from '../shared/model.ts'
import { loadGame } from './database.ts'
import { genesis, storeOf } from './engine.ts'
import { ensure, invariant } from './errors.ts'
import { digest, joinedColumns, receipts } from './ledger.ts'

// This is intentionally NOT the trading reducer. Reconstruct the economic
// facts from receipt lines and independently compare them with the projection.
function replay(e: Receipt, stock: Audit['stock'], b: Accounts) {
  const total = sum(e.items)
  let direction = 0
  let effect = 0
  switch (e.kind) {
    case 'opening':
      invariant(e.seq === 1 && e.delta >= 0, 'Стартовый взнос')
      direction = 1
      effect = e.delta
      break
    case 'sale':
      direction = -1
      effect = total
      b.checks++
      b.revenue += total
      break
    case 'purchase':
    case 'auto':
      direction = 1
      effect = -total
      b.purchases += total
      if (e.kind === 'auto') b.automated++
      break
    case 'miss':
      b.missed++
      break
    case 'withdraw':
      effect = -e.owner
      b.withdrawn += e.owner
      break
    case 'upgrade':
      invariant(e.delta < 0, 'Стоимость открытия')
      effect = e.delta
      b.investments -= effect
      break
    case 'send':
    case 'receive':
      invariant(e.kind === 'send' ? e.delta < 0 : e.delta > 0, 'Направление перевода')
      effect = e.delta
      break
    case 'ship':
      direction = -1
      break
    case 'accept':
      direction = 1
      break
    case 'blocked':
    case 'price':
    case 'rule':
    case 'reset':
    case 'close':
      break
    default: {
      const bad: never = e.kind
      throw new Error(`Неизвестный тип ${bad}`)
    }
  }

  if (e.details.stage) {
    for (const p of products) if (p.stage <= e.details.stage) stock[p.sku] ??= 0
  }
  invariant(b.cash === e.before && effect === e.delta && b.cash + effect === e.after, 'Движение кассы')
  invariant(e.kind === 'withdraw' || e.owner === 0, 'Деньги владельца')
  b.cash += effect
  for (const i of e.items) {
    invariant(stock[i.sku] === i.before && i.delta === direction * i.qty &&
      i.before + direction * i.qty === i.after, `Остаток ${i.sku}`)
    stock[i.sku] = i.after
  }
}

const paired: Partial<Record<Kind, Kind>> = { send: 'receive', receive: 'send', ship: 'accept', accept: 'ship' }

export function audit(db: DatabaseSync, store: number, at = 0): Audit {
  const shop = storeOf(loadGame(db), store)
  const seq = at || shop.seq
  ensure(seq <= shop.seq, 'NOT_FOUND', 'Операции с таким номером нет.', 404)
  const stock: Audit['stock'] = {}
  const balances: Accounts = { cash: 0, withdrawn: 0, revenue: 0, purchases: 0, investments: 0, checks: 0, missed: 0, automated: 0 }
  let head = genesis
  let verified = 0
  let error: string | null = null
  let check = 1
  const partner = db.prepare(`SELECT ${joinedColumns} FROM operations o LEFT JOIN items i USING(store,seq)
    WHERE o.store=? AND o.seq=? ORDER BY i.position`)
  const rows = db.prepare(`SELECT ${joinedColumns} FROM operations o LEFT JOIN items i USING(store,seq)
    WHERE o.store=? AND o.seq<=? ORDER BY o.seq, i.position`).iterate(store, seq)
  try {
    for (const e of receipts(rows)) {
      check = verified + 1
      invariant(e.seq === check && e.parent === head, 'Разрыв последовательности')
      invariant(e.hash === digest(e, head), 'Контрольная сумма')
      const target = paired[e.kind]
      if (target) {
        const [from, a, to, b] = e.details.pair!.split('-').map(Number)
        const opposite = store === from ? [to!, b!] : [from!, a!]
        const other = Array.from(receipts(partner.iterate(...opposite)))[0]
        invariant(other && other.kind === target && other.details.pair === e.details.pair &&
          other.details.other === store && other.store === e.details.other && other.delta === -e.delta &&
          other.items.length === e.items.length && other.items.every((i, j) =>
            i.sku === e.items[j]!.sku && i.delta === -e.items[j]!.delta), 'Парная операция филиала')
      }
      replay(e, stock, balances)
      head = e.hash
      verified++
    }
    invariant(verified === seq, 'Журнал оборван')
    if (seq === shop.seq) {
      invariant(shop.head === head, 'Последняя контрольная сумма')
      for (const k of Object.keys(balances) as (keyof Accounts)[]) {
        invariant(balances[k] === shop[k], `Итог ${k}`)
      }
      invariant(Object.keys(stock).length === Object.keys(shop.stock).length, 'Ассортимент')
      for (const row of Object.values(shop.stock)) {
        invariant(stock[row.sku] === row.qty, `Склад ${row.sku}`)
      }
    }
  } catch (e) {
    error = `№${check} · ${e instanceof Error ? e.message : 'Ошибка сверки'}`
  }
  return { ok: !error, verified, seq, head, error, balances, stock }
}
