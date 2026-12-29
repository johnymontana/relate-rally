import { inject } from '@vercel/analytics'

// Count visits to the hosted game only (proposed ADR 0061). The portable file,
// development, local previews and browsers that send a privacy signal load
// nothing. Vercel serves the script from this origin and sets no cookie.
export function countable({ production, packed, protocol, privacy }) {
  return production && !packed && protocol === 'https:' && !privacy
}

// The game has a single page. Never report a query or fragment.
export function trimmed(event) {
  try {
    const { origin, pathname } = new URL(event.url)
    return { ...event, url: origin + pathname }
  } catch {
    return null
  }
}

export function setupAnalytics() {
  const ready = countable({
    production: import.meta.env?.PROD === true,
    packed: !!globalThis.rallyFiles,
    protocol: location.protocol,
    privacy: navigator.globalPrivacyControl === true || navigator.doNotTrack === '1',
  })
  if (ready) inject({ mode: 'production', beforeSend: trimmed })
  return ready
}
