import type { InterfaceReading } from './types.js'

export interface Delta { seconds: number; rx_delta: number; tx_delta: number }
/** Turns ever-growing byte counters into "bytes since last time". */
export class RateTracker {
  private last = new Map<string, { rx: bigint; tx: bigint; at: number; bits?: number }>()
  /** `atMs` must come from a monotonic clock so a clock correction cannot distort a rate. */
  update(deviceId: string, i: InterfaceReading, atMs: number, maxGapS: number): Delta | undefined {
    if (i.rx_bytes === undefined || i.tx_bytes === undefined) return undefined
    const key = `${deviceId}\0${i.name}`, rx = BigInt(i.rx_bytes), tx = BigInt(i.tx_bytes), prev = this.last.get(key)
    this.last.set(key, { rx, tx, at: atMs, bits: i.counter_bits })
    if (!prev || prev.bits !== i.counter_bits) return undefined
    const seconds = (atMs - prev.at) / 1000
    // A counter that went down means a reboot or reset: that interval is unknowable, so report nothing.
    if (seconds < 1 || seconds > maxGapS || rx < prev.rx || tx < prev.tx) return undefined
    const d = { seconds: Math.round(seconds * 1000) / 1000, rx_delta: Number(rx - prev.rx), tx_delta: Number(tx - prev.tx) }
    // Reject physically impossible jumps (some drivers glitch after a link change).
    const limit = (i.speed_bps ?? 100e9) * 1.25 * seconds / 8
    return d.rx_delta > limit || d.tx_delta > limit ? undefined : d
  }
}
