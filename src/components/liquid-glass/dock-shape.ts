// A constant 0.5 is the Pointer Events fallback, not measured force.
// In that case a growing contact patch and a deliberate hold add lift.
export function dockContact(e: PointerEvent) {
  const area = (event: PointerEvent) => Math.sqrt(event.width * event.height)
  const start = area(e)
  let growth = 0
  let force: number | null = null
  const update = (event: PointerEvent) => {
    if (event.pointerType === 'mouse') return
    if (event.pressure > 0 && (force !== null || Math.abs(event.pressure - .5) > .001)) {
      force = Math.min(1, event.pressure)
    }
    if (start > 1) growth = Math.max(0, Math.min(.46, (area(event) - start) / start))
  }
  update(e)
  const since = performance.now()
  return {
    update,
    sample(now: number) {
      if (force !== null) return force
      const t = Math.max(0, Math.min(1, (now - since - 65) / 330))
      return Math.min(1, .22 + .36 * t * t * (3 - 2 * t) + growth)
    },
  }
}

// The finger owns position. Only the glass outline has inertia. Use CSS px/s
// so a 120 Hz drag has the same shape as a 60 Hz one.
export function dockPull(previous: number, velocity: number, dt: number) {
  const target = Math.tanh(velocity / 690)
  const reversing = previous * target < 0
  const tau = reversing ? .016 : Math.abs(target) > Math.abs(previous) ? .032 : .062
  const next = target + (previous - target) * Math.exp(-dt / tau)
  return Math.abs(next) < .003 ? 0 : next
}

// A 69pt slot in the reference has a 77×54 inset selection, a 91×74
// lifted capsule and a roughly 100×68 lens crossing the gap. Keep the
// caps round and the middle flat, including on the six-item dock.
export function dockShape(w: number, h: number, lift: number, pull: number, fromCenter = 0,
  pressure = .58, leftLag = 0, rightLag = 0) {
  const p = Math.max(0, Math.min(1.08, lift))
  const depth = (pressure - .58) * p
  const across = Math.sin(Math.PI * fromCenter / w) ** 2
  const amount = (Math.abs(pull) * .72 + across * .54 * (1 - .5 * Math.abs(pull))) * Math.min(p, 1)
  const width = Math.max(w + 8, Math.min(w + 22, h * 1.7))
  const height = Math.min(h + 12, width * .85)
  const extra = Math.max(-.5, Math.min(1, leftLag + rightLag)) * p
  const hx = (w + 8 + (width - w - 8) * p + 11 * amount + 6 * extra + 11 * depth) / 2
  const hy = (h - 8 + (height - h + 8) * p - 5 * amount - 3 * extra + 9 * depth) / 2
  const cap = Math.min(hx, hy)
  const left = cap * (1 - .13 * Math.max(0, leftLag) * p)
  const right = cap * (1 - .13 * Math.max(0, rightLag) * p)
  return { hx, hy, left, right }
}
