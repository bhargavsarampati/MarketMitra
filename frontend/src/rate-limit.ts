// Shared by generation, photo analysis and revisions. Never replay a write.
export class GroqCooldown {
  private until = 0
  private listeners = new Set<() => void>()
  private now: () => number

  constructor(now: () => number = Date.now) {
    this.now = now
  }

  remaining = () => Math.max(0, Math.ceil((this.until - this.now()) / 1000))

  block(seconds: unknown) {
    const value = Number(seconds)
    const wait = Number.isFinite(value) && value > 0 ? Math.ceil(value) : 60
    this.until = Math.max(this.until, this.now() + wait * 1000)
    for (const listener of this.listeners) listener()
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
}

export const groqCooldown = new GroqCooldown()

export function usesGroq(route: string, body?: unknown) {
  if (route === 'generate')
    return !!body && typeof body === 'object' && 'mode' in body && body.mode === 'ai'
  return ['analyze', 'extend', 'regenerate', 'refine', 'check-groq'].includes(route)
}

export function retrySeconds(value: unknown, header: string | null, now = Date.now()) {
  const seconds = Number(value)
  let wait = Number.isFinite(seconds) && seconds > 0 ? seconds : 0
  if (header) {
    const number = Number(header)
    if (Number.isFinite(number)) wait = Math.max(wait, number)
    else {
      const date = Date.parse(header)
      if (Number.isFinite(date) && date > now) wait = Math.max(wait, (date - now) / 1000)
    }
  }
  return Math.ceil(wait > 0 ? wait : 60)
}
