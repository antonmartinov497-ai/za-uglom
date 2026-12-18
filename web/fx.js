import { ui, pixel, rub, num } from './lib.js'

let audio
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches

export function sound(event) {
  if (!ui.sound || !window.AudioContext) return
  try {
    audio ??= new AudioContext()
    if (audio.state === 'suspended') audio.resume().catch(() => {})
    const notes = {
      sell: [523,784,1047], skip:[330,262], purchase:[262,392,523], expand:[392,494,587,784,988,1175],
      cat:[644,870,760], simulate:[523,659,784,1047], error:[164,138], tick:[660]
    }[event] || [523,659]
    notes.forEach((hz,i) => {
      const t = audio.currentTime + i * (event === 'cat' ? .09 : .068)
      const wave = audio.createOscillator(), gain = audio.createGain()
      wave.type = event === 'cat' ? 'triangle' : 'sine'
      wave.frequency.setValueAtTime(hz,t)
      if (event === 'cat') wave.frequency.linearRampToValueAtTime(hz*.86,t+.11)
      gain.gain.setValueAtTime(.0001,t)
      gain.gain.exponentialRampToValueAtTime(.065,t+.012)
      gain.gain.exponentialRampToValueAtTime(.0001,t+.23)
      wave.connect(gain).connect(audio.destination)
      wave.start(t)
      wave.stop(t+.24)
    })
  } catch { /* sound is optional */ }
}

function walk(actor, distance, duration) {
  const count = Math.max(2,Math.ceil(Math.abs(distance) / 18))
  const frames = Array.from({length:count+1},(_,i) => ({
    transform:'translate('+Math.round(distance*(1-i/count))+'px, '+(i%2 && i<count?'-3':'0')+'px)'
  }))
  return actor.animate(frames,{duration,easing:'linear'})
}

export function celebrate(action, run, previous) {
  const street = document.querySelector('.street')
  if (!street || reduced()) return
  const queue = street.querySelector('.queue')
  if (['sell','skip','bargain'].includes(action.type)) {
    const next = [...queue.querySelectorAll('.guest')]
    const width = street.clientWidth
    const old = previous.querySelector('.guest-0')
    old.querySelector('.bubble')?.remove()
    old.classList.add('leaving')
    queue.append(old)
    const exit = old.animate([
      {transform:'translate(0,0)',opacity:1},
      {transform:'translate(-4cqw,1cqw)',opacity:1},
      {transform:'translate(-10cqw,3cqw)',opacity:1},
      {transform:'translate(-17cqw,5cqw)',opacity:0}
    ],{duration:480,easing:'ease-in',fill:'forwards'})
    exit.onfinish = () => old.remove()
    next.forEach((guest,i) => {
      const ahead = previous.querySelector('.guest-'+(i+1))
      const position = ahead ? parseFloat(ahead.dataset.x) : width
      walk(guest, position - guest.offsetLeft, 420+i*30)
    })
    street.querySelector('.bubble')?.animate([{opacity:0},{opacity:0,offset:.7},{opacity:1}],{duration:560})
    if (action.type !== 'skip') {
      const reward = document.createElement('span')
      reward.className = 'float-reward'
      reward.textContent = '+' + rub(run.revenue)
      street.append(reward)
      reward.animate([{opacity:0,transform:'translateY(12px)'},{opacity:1,offset:.17},{opacity:1,offset:.7},
        {opacity:0,transform:'translateY(-46px)'}],{duration:1170,easing:'ease-out'}).onfinish = () => reward.remove()
    }
  }
  if (action.type === 'purchase' || run.automated) {
    const van = document.createElement('div')
    van.className = 'delivery'
    const units = action.type === 'purchase' ? action.items.reduce((n,i) => n+i.qty,0) : run.restocks.units
    van.innerHTML = pixel(6,125) + '<strong>+' + num(units) + ' шт.</strong>'
    street.append(van)
    van.animate([
      {transform:'translateX(114cqw)'},{transform:'translateX(62cqw)',offset:.28},
      {transform:'translateX(58cqw)',offset:.55},{transform:'translateX(-22cqw)'}
    ],{duration:1700,easing:'ease-in-out'}).onfinish = () => van.remove()
  }
  if (action.type === 'expand') {
    for (let i=0;i<42;i++) {
      const fleck = document.createElement('i')
      fleck.className = 'confetti'
      fleck.style.cssText = 'left:'+(i*37%100)+'%;background:'+['#ffbf2c','#fc7545','#6bc99b','#faf6dd'][i%4]
      street.append(fleck)
      fleck.animate([{transform:'translateY(-15px)'},{transform:'translateY(64cqw) rotate(610deg)'}],
        {duration:1000+450*(i%3),delay:i*19}).onfinish = () => fleck.remove()
    }
  }
}
