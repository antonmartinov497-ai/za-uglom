import {
  ui, shop, cat, num, rub, icon, pixel, target, required, ready, checks, header, explain, moneyRow, simButton
} from './lib.js'

export function growth() {
  const g = ui.game, s = shop(), t = target()
  const labels = ['Своя точка у парка', 'Больше места на полках', 'Вторая точка у реки']
  const notes = [
    'Шесть товаров, свой ценник и правила пополнения. Пробивайте чеки и копите на расширение.',
    'Добавятся кофе, круассан и виноград. После открытия закупите первые партии. Поток вырастет со следующего дня.',
    'Откроется филиал на набережной. Мёд, лимонад и пирожное появятся в каталоге обеих точек. Можно переводить деньги и перемещать товар.'
  ]
  const scenes = ['kiosk','shop','river']
  const cards = cat().stages.map((name,i) => {
    const current = i+1 === g.stage, past = i+1 < g.stage
    return `<article class="stage-card card ${current?'current':''}">
      <div class="postcard"><img src="/art/${scenes[i]}.png" alt="${labels[i]}">
        <span>${icon(past?'CircleCheck':current?'MapPin':'LockKeyhole',15)} ${past?'Пройдено':current?'Вы здесь':'Этап '+(i+1)}</span>
      </div>
      <section><h2>${name}</h2><b>${cat().visits[i]} чел. в день · ${6+i*3} товаров</b>
      <p>${notes[i]}</p>
      ${i ? `<small>Открытие · ${checks(cat().upgrades[i-1].checks)} и ${rub(required(cat().upgrades[i-1]))} в кассе</small>` :
      '<small>Старт · 5 000 ₽ и 71 единица товара</small>'}</section>
    </article>`
  }).join('')
  const progress = (name,now,max,fn) => `<div class="step-progress">
    ${moneyRow(name, fn(now)+' / '+fn(max),now>=max?'good':'')}
    <progress max="${max}" value="${now}"></progress></div>`
  const next = t ? `<section class="card next-stage">
    <div><h2>${t.funding ? 'До открытия сети' : 'До открытия магазина'}</h2>
      ${progress('Пробито чеков',s.checks,t.checks,num)}
      ${progress('В кассе',s.cash,required(t),rub)}
      ${explain('Считаются все продажи с начала игры. Снятия владельца уменьшают доступную сумму.')}
    </div>
    <div>
      ${moneyRow('Открытие',rub(t.fee))}
      ${t.funding ? moneyRow('Перевод в филиал',rub(t.funding)) : ''}
      ${moneyRow('Резерв в кассе',rub(t.reserve))}
      ${moneyRow('Требуется',rub(required(t)),'strong')}
      <button class="btn green big" data-do="expand" ${ready()?'':'disabled'}>${icon(ready()?'Store':'LockKeyhole')} ${t.funding?'Открыть сеть':'Открыть магазин'}</button>
    </div>
  </section>` :
  `<section class="card network">
    <div class="network-total"><div>${pixel(0,55)}<div><small>Общая касса</small><h2>${rub(g.shops.reduce((n,x) => n+x.cash,0))}</h2></div></div>
    <button class="btn green" data-do="branch">${icon('ArrowLeftRight')} Переводы и точки</button></div>
    ${g.shops.map(b => `<div class="network-shop"><b>${b.name}</b><span>День ${num(b.day)} · ${b.time}</span>
      <span>${checks(b.checks)}</span><b>${rub(b.cash)}</b><button class="btn small" data-do="switch" data-id="${b.id}">К кассе ${icon('ArrowRight',16)}</button></div>`).join('')}
    ${explain('У каждой точки независимая смена, склад, история и спрос. Для общего результата переводы между точками взаимно погашаются.')}
  </section>`
  return header('Развитие',simButton()) + `<div class="stages">${cards}</div>${next}`
}
