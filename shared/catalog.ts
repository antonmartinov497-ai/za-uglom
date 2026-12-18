// The only monetary unit in the game and API is one whole rouble.
export const ranges = ['Бакалея', 'Напитки', 'Фрукты', 'Молочное', 'Выпечка'] as const
export type Stage = 1 | 2 | 3
export const stages = { 1: 'Ларёк', 2: 'Магазин', 3: 'Сеть' } as const

export interface Product {
  sku: string
  name: string
  category: typeof ranges[number]
  buy: number
  recommended: number
  start: number
  popularity: number
  stage: Stage
}

export const products: Product[] = [
  { sku: 'bread', name: 'Батон', category: 'Выпечка', buy: 26, recommended: 45, start: 18, popularity: 15, stage: 1 },
  { sku: 'milk', name: 'Молоко', category: 'Молочное', buy: 54, recommended: 85, start: 12, popularity: 14, stage: 1 },
  { sku: 'apple', name: 'Яблоко', category: 'Фрукты', buy: 15, recommended: 30, start: 20, popularity: 12, stage: 1 },
  { sku: 'cheese', name: 'Сыр', category: 'Молочное', buy: 112, recommended: 175, start: 7, popularity: 7, stage: 1 },
  { sku: 'juice', name: 'Сок', category: 'Напитки', buy: 63, recommended: 105, start: 9, popularity: 9, stage: 1 },
  { sku: 'choco', name: 'Шоколад', category: 'Бакалея', buy: 48, recommended: 90, start: 5, popularity: 8, stage: 1 },
  { sku: 'coffee', name: 'Кофе', category: 'Бакалея', buy: 170, recommended: 280, start: 0, popularity: 7, stage: 2 },
  { sku: 'croissant', name: 'Круассан', category: 'Выпечка', buy: 45, recommended: 80, start: 0, popularity: 10, stage: 2 },
  { sku: 'grapes', name: 'Виноград', category: 'Фрукты', buy: 95, recommended: 155, start: 0, popularity: 8, stage: 2 },
  { sku: 'honey', name: 'Мёд', category: 'Бакалея', buy: 155, recommended: 250, start: 0, popularity: 7, stage: 3 },
  { sku: 'lemonade', name: 'Лимонад', category: 'Напитки', buy: 45, recommended: 85, start: 0, popularity: 11, stage: 3 },
  { sku: 'cake', name: 'Пирожное', category: 'Выпечка', buy: 87, recommended: 155, start: 0, popularity: 9, stage: 3 }
]

export const catalog = Object.fromEntries(products.map(p => [p.sku, p])) as Record<string, Product>
export const capital = 5000
export const limits = { days: 180, qty: 1000, stock: 100000, rule: 500, money: 1_000_000_000, page: 30 }
export const upgrades = {
  1: { checks: 10, fee: 3500, funding: 0, reserve: 1000 },
  2: { checks: 45, fee: 6500, funding: 4500, reserve: 1000 }
} as const

export const branches = [
  { name: 'У парка', address: 'Липовая, 7' },
  { name: 'На набережной', address: 'Речная, 12' }
] as const
export const visits = { 1: 24, 2: 36, 3: 48 } as const
export const guests = [
  'Аня', 'Михаил', 'Вера Петровна', 'Саша', 'Максим', 'Лена', 'Борис', 'Полина'
] as const

export function clock(slot: number, capacity: number) {
  const minute = 8 * 60 + Math.floor(720 * slot / capacity)
  return [Math.floor(minute / 60), minute % 60].map(n => String(n).padStart(2, '0')).join(':')
}
export const kinds = {
  opening: 'Старт', purchase: 'Поставка', auto: 'Автозаказ', blocked: 'Отказ поставщика',
  sale: 'Продажа', miss: 'Без покупки', withdraw: 'Снятие', price: 'Цена', rule: 'Правило',
  close: 'Закрытие дня', reset: 'Сброс спроса', upgrade: 'Расширение',
  send: 'Перевод в филиал', receive: 'Перевод из филиала',
  ship: 'Отгрузка', accept: 'Приём товара'
} as const
export type Kind = keyof typeof kinds
