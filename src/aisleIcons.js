// Own line icons per aisle (no emoji: those look different on every device)
const PATHS = {
  groente: '<path d="M12 7.5c-2-1.8-7-1.4-7 4.7C5 16.7 7.8 20.5 10 20.5c.9 0 1.2-.5 2-.5s1.1.5 2 .5c2.2 0 5-3.8 5-8.3 0-6.1-5-6.5-7-4.7zM12 7.5c0-2.2 1-3.8 3-4.5"/>',
  brood: '<path d="M5.5 11A3.6 3.6 0 0 1 7 4.2h10a3.6 3.6 0 0 1 1.5 6.8v7.5a1.3 1.3 0 0 1-1.3 1.3H6.8a1.3 1.3 0 0 1-1.3-1.3z"/>',
  vlees: '<path d="M13 4c4.5 0 8 3 8 7 0 5-5 9-10.5 9C6 20 3 17.8 3 14.8c0-2.6 2-3.6 4-4.6C9.5 8.9 9 4 13 4z"/><circle cx="14.8" cy="10" r="2.2"/>',
  vis: '<path d="M3 12c3-5.2 10-6 14-1l4-3v8l-4-3c-4 5-11 4.2-14-1z"/><path d="M7.8 11.3h.01"/>',
  zuivel: '<path d="M3 12.5 14.5 5c3.5.5 6.5 3.5 6.5 7.5V19H3zM3 12.5h18"/><circle cx="8" cy="15.8" r="1"/><circle cx="15" cy="16" r="1.2"/>',
  beleg: '<path d="M7 3h10v3.2H7zM8 6.2C6.2 7 5.5 8.2 5.5 10v9a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2v-9c0-1.8-.7-3-2.5-3.8M5.5 11.5h13M5.5 17h13"/>',
  voorraad: '<path d="M3 12h18a9 9 0 0 1-5 8H8a9 9 0 0 1-5-8zM9 8.5c-1.2-1.6 1.2-2.7 0-4.5M14.5 8.5c-1.2-1.6 1.2-2.7 0-4.5"/>',
  snacks: '<circle cx="12" cy="12" r="4.2"/><path d="M8.3 10 3.5 7.5v9L8.3 14M15.7 10l4.8-2.5v9L15.7 14"/>',
  dranken: '<path d="M10 2.5h4V7l2.2 3v9.7a1.8 1.8 0 0 1-1.8 1.8H9.6a1.8 1.8 0 0 1-1.8-1.8V10L10 7zM7.8 13h8.4"/>',
  diepvries: '<path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9M9.5 4.3 12 6.8l2.5-2.5M9.5 19.7l2.5-2.5 2.5 2.5"/>',
  verzorging: '<path d="M7 11h10v8.7a1.3 1.3 0 0 1-1.3 1.3H8.3A1.3 1.3 0 0 1 7 19.7zM10 11V8h4v3M12 8V4H7.5M10 15.5h4"/>',
  huishouden: '<path d="M12 3v9M8 12h8l2 9H6zM10 17v4M14 17v4"/>',
  dier: '<path d="M12 12c-3 0-5.3 3-5.3 5.3 0 3.2 3 2.4 5.3 2.4s5.3.8 5.3-2.4C17.3 15 15 12 12 12z"/><circle cx="5" cy="11.5" r="1.5"/><circle cx="9.3" cy="6.5" r="1.6"/><circle cx="14.7" cy="6.5" r="1.6"/><circle cx="19" cy="11.5" r="1.5"/>',
  overig: '<path d="M6 8h12l1 11.7a1.3 1.3 0 0 1-1.3 1.3H6.3A1.3 1.3 0 0 1 5 19.7zM9 10.5V6.5a3 3 0 0 1 6 0v4"/>'
}
export function aisleIcon(id) {
  return `<svg class="aisle-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[id] || PATHS.overig}</svg>`
}
