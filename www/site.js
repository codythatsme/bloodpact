const icons = {
  arrow: '<path d="M3 12h17m-7-7 7 7-7 7"/>',
  external: '<path d="M6 18 18 6M7 6h11v11"/>',
  play: '<path fill="currentColor" stroke="none" d="M6 3v18l15-9z"/>',
  replay: '<path d="M4 11a8.4 8.4 0 1 1 1 5m-1-5V5m0 6h6"/>',
  pause: '<path stroke-width="4" d="M8 5v14m8-14v14"/>',
  bell: '<path d="M4 17h16l-2-3V9a6 6 0 0 0-12 0v5zm6 3q2 2 4 0"/>',
  torch: '<path fill="currentColor" stroke="none" d="M7 3h10v3H7zm0 4h10l-2 4v9q-3 2-6 0v-9z"/>',
  camera: '<path d="M3 8h4l2-3h6l2 3h4v11H3z"/><circle cx="12" cy="13" r="3.2"/>',
  page: '<rect x="4" y="4" width="16" height="9" rx="2"/><path d="M5 17h14M5 21h14"/>',
  reload: '<path d="M19 9a8 8 0 1 0 .1 6M19 4v5h-5"/>',
  back: '<path d="m15 3-9 9 9 9"/>',
  forward: '<path d="m9 3 9 9-9 9"/>',
  share: '<path d="M7 9H4v12h16V9h-3m-5 5V2M8 6l4-4 4 4"/>',
  book: '<path d="M12 6Q6 3 2 5v14q5-2 10 1 5-3 10-1V5q-4-2-10 1v14"/>',
  tabs: '<rect x="8" y="3" width="13" height="13" rx="2"/><path d="M5 8H3v13h13v-2"/>',
  check: '<path d="m4 12 5 5 11-11"/>',
  copy: '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M15 5V3H3v12h2"/>',
  close: '<path d="m5 5 14 14M19 5 5 19"/>',
  face: '<path stroke-width="1.45" d="M3 8V6q0-3 3-3h2m8 0h2q3 0 3 3v2m0 8v2q0 3-3 3h-2M8 21H6q-3 0-3-3v-2m5-7v2m8-2v2m-4-2v4h-1m-2.5 2q3.5 3 7 0"/>',
  github: '<path stroke="none" fill="currentColor" d="M12 .9a11.4 11.4 0 0 0-3.6 22.2c.6.1.8-.3.8-.6v-2.1c-3.2.7-3.9-1.3-3.9-1.3-.5-1.3-1.3-1.7-1.3-1.7-1.1-.8.1-.8.1-.8 1.1.1 1.8 1.2 1.8 1.2 1 1.8 2.7 1.3 3.4 1 .1-.7.4-1.2.7-1.5-2.5-.3-5.2-1.3-5.2-5.7 0-1.2.5-2.3 1.2-3.1-.1-.3-.5-1.5.1-3.1 0 0 1-.4 3.2 1.2a11.4 11.4 0 0 1 5.8 0c2.2-1.6 3.1-1.2 3.1-1.2.7 1.6.3 2.8.2 3.1a4.7 4.7 0 0 1 1.2 3.1c0 4.4-2.7 5.4-5.3 5.7.5.4.8 1.1.8 2.1v3.1c0 .3.2.7.8.6A11.4 11.4 0 0 0 12 .9Z"/>'
}
function drawIcons(root) {
  for (const icon of root.querySelectorAll('[data-icon]')) {
    icon.innerHTML = `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${icons[icon.dataset.icon]}</svg>`
  }
}

const copy = document.querySelector('.install-line button')
let resetCopy
if (copy) copy.hidden = false
copy?.addEventListener('click', async () => {
  clearTimeout(resetCopy)
  try {
    await navigator.clipboard.writeText(copy.previousElementSibling.textContent)
    copy.innerHTML = '<i data-icon="check"></i>Copied'
  } catch {
    const range = document.createRange()
    range.selectNodeContents(copy.previousElementSibling)
    const selection = window.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
    copy.textContent = 'Selected'
  }
  resetCopy = setTimeout(() => {
    copy.innerHTML = '<i data-icon="copy"></i>Copy'
    drawIcons(copy)
  }, 2400)
  drawIcons(copy)
})

// Each state stays local. No requests, biometrics or credentials leave this demo.
const dialog = document.querySelector('dialog')
const phone = dialog.querySelector('.iphone')
const result = dialog.querySelector('#result')
const steps = dialog.querySelectorAll('.steps button')
const roster = result.querySelector('.roster')
const computers = roster.querySelectorAll('[data-characters]')
let computer = 0

function showStep(step, moveFocus = false) {
  const machine = computers[computer]
  const name = machine.querySelector('b').textContent
  const outcomes = {
    approved: ['face', 'Approved', 'Face ID confirmed. Bloodpact sent the password to Docker on your Mac.', 'Add a computer', 0],
    denied: ['close', 'Denied', 'The agent stopped. No password was sent.', 'Add a computer', 0],
    joined: ['check', name + ' joined', 'Each computer needs its own approval to use a login.', 'Add a build server', computer + 1],
    refused: ['close', 'Join denied', name + ' didn’t join. You’ll need a new invitation to try again.', 'Invite again', computer],
  }
  const outcome = outcomes[step]
  const enrolling = ['machines', 'join', 'joined', 'refused'].includes(step)
  const active = enrolling ? 'machines' : outcome ? 'approval' : step
  dialog.querySelector('#demo-title').textContent = enrolling ? 'Add a computer' : 'Try a request'
  for (const button of steps) {
    button.setAttribute('aria-pressed', button.dataset.step === active)
  }
  if (step === 'machines') {
    for (const label of dialog.querySelectorAll('[data-machine]')) label.textContent = name
    for (const code of dialog.querySelectorAll('[data-check]')) code.textContent = machine.dataset.characters
  }
  dialog.querySelector('#request').hidden = step !== 'request'
  dialog.querySelector('#machines').hidden = step !== 'machines'
  dialog.querySelector('.comparison').hidden = step !== 'join'
  phone.hidden = step === 'request' || step === 'machines'
  phone.classList.toggle('locked', step === 'notification')
  phone.querySelector('#notification').hidden = step !== 'notification'
  phone.querySelector('.safari').hidden = step === 'notification'
  phone.querySelector('#approval').hidden = step !== 'approval'
  phone.querySelector('#join').hidden = step !== 'join'
  result.hidden = !outcome
  if (outcome) {
    const [icon, title, description, action, index] = outcome
    result.querySelector('i').dataset.icon = icon
    result.querySelector('h3').textContent = title
    result.querySelector('p').textContent = description
    roster.hidden = step !== 'joined'
    computers.forEach((item, i) => { item.hidden = i > computer })
    const next = result.querySelector('[data-step=machines]')
    next.hidden = index >= computers.length
    next.dataset.computer = index
    next.textContent = action
    drawIcons(result)
  }
  if (moveFocus) {
    const target = outcome ? result : dialog.querySelector('#' + step)
    target.querySelector('button:not([hidden])').focus({ preventScroll: true })
  }
}

drawIcons(document)
for (const button of document.querySelectorAll('[data-try]')) {
  button.hidden = false
  button.addEventListener('click', () => {
    computer = 0
    showStep(button.dataset.try)
    dialog.showModal()
  })
}
dialog.addEventListener('click', event => {
  const target = event.target.closest('[data-step]')
  if (target) {
    if (target.dataset.step === 'machines') computer = Number(target.dataset.computer || 0)
    showStep(target.dataset.step, !target.closest('.steps'))
  }
  if (event.target === dialog || event.target.closest('.close')) dialog.close()
})

const video = document.querySelector('video')
if (video) {
  const control = document.querySelector('.replay')
  control.hidden = false
  function playbackState(state, label, icon) {
    video.parentElement.className = 'art ' + state
    control.title = label
    control.setAttribute('aria-label', label)
    control.firstElementChild.dataset.icon = icon
    drawIcons(control)
  }
  video.addEventListener('play', () => playbackState('playing', 'Pause handoff', 'pause'))
  video.addEventListener('pause', () => {
    if (!video.ended) playbackState('playing', 'Resume handoff', 'play')
  })
  video.addEventListener('ended', () => playbackState('finished', 'Replay handoff', 'replay'))
  function play() {
    video.play().catch(() => playbackState('', 'Play handoff', 'play'))
  }
  control.addEventListener('click', () => video.paused ? play() : video.pause())
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    playbackState('', 'Play handoff', 'play')
  } else {
    play()
  }
}
