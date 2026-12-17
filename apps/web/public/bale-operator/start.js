import { start } from './panel.js'

function boot() {
const root = document.getElementById('operator')
const ticket = root.dataset.ticket
delete root.dataset.ticket
if (ticket) {
  const raw = atob(ticket.replaceAll('-', '+').replaceAll('_', '/'))
  start(root, new TextDecoder().decode(Uint8Array.from(raw, char => char.charCodeAt(0))))
}
}
boot()
