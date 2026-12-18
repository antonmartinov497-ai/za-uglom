import { catalog, kinds, limits, products, type Kind } from '../shared/catalog.ts'
import type { Action, Command, Filter, Policy, Quantity } from '../shared/model.ts'
import { ensure, GameError } from './errors.ts'

function invalid(message: string): never {
  throw new GameError('INVALID_INPUT', message, 400)
}
function record(input: unknown, allowed?: string[]): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) invalid('Ожидается объект JSON.')
  if (allowed && Object.keys(input).some(k => !allowed.includes(k))) invalid('В запросе есть лишние поля.')
  return input as Record<string, unknown>
}
export function integer(value: unknown, min = 1, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    invalid(`Введите целое число от ${min} до ${max}.`)
  }
  return value
}
function sku(value: unknown) {
  if (typeof value !== 'string' || !Object.hasOwn(catalog, value)) invalid('Неизвестный товар.')
  return value
}
function list(input: unknown) {
  if (!Array.isArray(input) || !input.length || input.length > products.length) invalid('Выберите товары.')
  return input as unknown[]
}
function unique(ids: string[]) {
  if (new Set(ids).size !== ids.length) invalid('Товары не должны повторяться.')
}
function lines(input: unknown): Quantity[] {
  const items = list(input).map(v => {
    const row = record(v, ['sku', 'qty'])
    return { sku: sku(row.sku), qty: integer(row.qty, 1, limits.qty) }
  })
  unique(items.map(i => i.sku))
  return items
}
function policy(input: unknown): Policy {
  const data = record(input, ['skus', 'rule'])
  const skus = list(data.skus).map(sku)
  unique(skus)
  const r = record(data.rule, ['enabled', 'floor', 'target'])
  if (typeof r.enabled !== 'boolean') invalid('Укажите, включён ли автозаказ.')
  const floor = integer(r.floor, 0, limits.rule - 1)
  const target = integer(r.target, 1, limits.rule)
  if (target <= floor) invalid('Запас после поставки должен быть выше порога.')
  return { skus, rule: { enabled: r.enabled, floor, target } }
}

function action(input: unknown): Action {
  const a = record(input)
  const fields = (...names: string[]) => record(a, ['type', ...names])
  const type = a.type
  switch (type) {
    case 'purchase':
      fields('items')
      return { type, items: lines(a.items) }
    case 'skip':
    case 'sell':
      fields('basket')
      if (typeof a.basket !== 'string' || !/^\d+-\d+-\d+$/.test(a.basket)) invalid('Нужен номер заказа.')
      return { type, basket: a.basket }
    case 'withdraw':
      fields('amount')
      return { type, amount: integer(a.amount, 1, limits.money) }
    case 'rule':
      fields('policy')
      return { type, policy: policy(a.policy) }
    case 'price':
      fields('sku', 'price')
      return { type, sku: sku(a.sku), price: integer(a.price, 1, 2000) }
    case 'simulate':
      fields('days', 'policy')
      return { type, days: integer(a.days, 1, limits.days),
        ...(a.policy === undefined ? {} : { policy: policy(a.policy) }) }
    case 'expand':
    case 'reset':
      fields()
      return { type }
    case 'transfer':
      fields('to', 'amount')
      return { type, to: integer(a.to, 1, 2), amount: integer(a.amount, 1, limits.money) }
    case 'move':
      fields('to', 'items')
      return { type, to: integer(a.to, 1, 2), items: lines(a.items) }
    default:
      return invalid('Неизвестная команда.')
  }
}

export function parseCommand(input: unknown): Command {
  const c = record(input, ['revision', 'store', 'action'])
  return { revision: integer(c.revision, 0), store: integer(c.store, 1, 2), action: action(c.action) }
}

export function parseId(value: string | null, fallback: number, min = 1): number {
  if (value === null) return fallback
  if (!/^\d+$/.test(value)) invalid('Некорректный числовой параметр.')
  return integer(Number(value), min)
}
export function parseFilter(query: URLSearchParams): Filter {
  const from = parseId(query.get('from'), 1)
  const to = parseId(query.get('to'), Number.MAX_SAFE_INTEGER)
  ensure(from <= to, 'INVALID_RANGE', 'Начало периода должно быть не позже конца.', 400)
  const kind = query.get('kind') || ''
  const term = query.get('q')?.trim() || ''
  if (term.length > 100) invalid('Слишком длинный запрос.')
  if (kind && !Object.hasOwn(kinds, kind)) invalid('Неизвестный тип операции.')
  const product = query.get('sku')
  return {
    store: parseId(query.get('store'), 1), from, to, term, kind: kind as Kind | '',
    sku: product ? sku(product) : '', before: parseId(query.get('before'), 0, 0),
    head: parseId(query.get('head'), 0, 0)
  }
}
