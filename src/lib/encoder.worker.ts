/// <reference lib="webworker" />
import { encodeAnimation } from 'wasm-webp'

// Holds the rendered frames once, then encodes as many size/quality tries as the main thread asks for.
let frames: Uint8Array[] = []
let hasAlpha = true

export type WorkerIn =
  | { type: 'load'; frames: ArrayBuffer[]; hasAlpha: boolean }
  | { type: 'encode'; id: number; order: number[]; duration: number; quality: number; size: number }

export type WorkerOut =
  | { type: 'loaded' }
  | { type: 'encoded'; id: number; bytes: ArrayBuffer }
  | { type: 'error'; id?: number; message: string }

const post = (msg: WorkerOut, transfer: Transferable[] = []) => self.postMessage(msg, { transfer })

self.onmessage = async (e: MessageEvent<WorkerIn>) => {
  const msg = e.data
  if (msg.type === 'load') {
    frames = msg.frames.map((b) => new Uint8Array(b))
    hasAlpha = msg.hasAlpha
    return post({ type: 'loaded' })
  }
  try {
    const out = await encodeAnimation(
      msg.size,
      msg.size,
      hasAlpha,
      msg.order.map((i) => ({ data: frames[i], duration: msg.duration, config: { lossless: 0, quality: msg.quality } })),
    )
    if (!out) throw new Error('Encoder returned nothing')
    const copy = out.slice().buffer as ArrayBuffer
    post({ type: 'encoded', id: msg.id, bytes: copy }, [copy])
  } catch (err) {
    post({ type: 'error', id: msg.id, message: String((err as Error)?.message ?? err) })
  }
}
