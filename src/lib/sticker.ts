import { frameAt, type Media } from './media'
import { renderFrame, SIZE, type Look } from './render'
import type { WorkerIn, WorkerOut } from './encoder.worker'
import type { Clip } from './video'

/** WhatsApp only treats animated WebPs under ~500 KB as stickers. Stay a little under. */
export const SIZE_LIMIT = 490_000
export const MAX_OUTPUT_SECONDS = 4
const CAPTURE_FPS = 15

export type Timing = { start: number; length: number; speed: number; boomerang: boolean }

/** Longest source window that still fits the output limit after speed + boomerang. */
export function maxWindow(duration: number, speed: number, boomerang: boolean) {
  return Math.min(duration, (MAX_OUTPUT_SECONDS * speed) / (boomerang ? 2 : 1))
}

export type Progress = { stage: 'frames' | 'squeeze'; value: number; note: string }
export type Sticker = { blob: Blob; bytes: number; fps: number; quality: number; fits: boolean; video: Blob | null }

// Each rung trades a little smoothness or sharpness for size, best looking first.
const LADDER: [fps: number, quality: number][] = [
  [15, 75], [15, 58], [12, 50], [12, 40], [10, 35], [10, 25], [8, 20], [6, 15],
]

export async function makeSticker(media: Media, look: Look, timing: Timing, onProgress: (p: Progress) => void): Promise<Sticker> {
  const outSeconds = timing.length / timing.speed
  const n = Math.max(2, Math.round(outSeconds * CAPTURE_FPS))

  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = SIZE
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  await document.fonts.load(`800 40px "Unbounded"`).catch(() => undefined)

  // The MP4 is drawn square: video has no transparency, so a shaped cut-out would get black corners.
  let clip: Clip | null = await import('./video').then((m) => m.openClip(CAPTURE_FPS)).catch(() => null)
  const videoLook: Look = { ...look, shape: 'square' }
  const kept: ImageData[] = [] // boomerang plays these back in reverse
  const toClip = async (draw: (c: CanvasRenderingContext2D) => void) => {
    if (!clip) return
    try {
      draw(clip.ctx)
      await clip.add()
    } catch {
      void clip.cancel().catch(() => undefined)
      clip = null // the WebP still works without it
    }
  }

  const frames: ArrayBuffer[] = []
  for (let i = 0; i < n; i++) {
    const t = timing.start + (i / CAPTURE_FPS) * timing.speed
    const src = await frameAt(media, Math.min(t, timing.start + timing.length))
    renderFrame(ctx, src, media.width, media.height, look)
    frames.push(ctx.getImageData(0, 0, SIZE, SIZE).data.buffer as ArrayBuffer)
    await toClip((c) => {
      renderFrame(c, src, media.width, media.height, videoLook)
      if (timing.boomerang) kept.push(c.getImageData(0, 0, SIZE, SIZE))
    })
    onProgress({ stage: 'frames', value: (i + 1) / n, note: `Grabbing frames ${i + 1}/${n}` })
  }
  for (const img of kept.slice(1, -1).reverse()) await toClip((c) => c.putImageData(img, 0, 0))
  const video = clip ? await clip.finish().catch(() => null) : null

  const worker = new Worker(new URL('./encoder.worker.ts', import.meta.url), { type: 'module' })
  let nextId = 0
  const call = (msg: WorkerIn, transfer: Transferable[] = []) =>
    new Promise<WorkerOut>((resolve, reject) => {
      worker.onmessage = (e: MessageEvent<WorkerOut>) => resolve(e.data)
      worker.onerror = (e) => reject(new Error(e.message || 'Encoder crashed'))
      worker.postMessage(msg, transfer)
    })

  try {
    await call({ type: 'load', frames }, frames)
    let best: Sticker | null = null
    for (let step = 0; step < LADDER.length; step++) {
      const [fps, quality] = LADDER[step]
      const m = Math.max(2, Math.round(outSeconds * fps))
      const forward = Array.from({ length: m }, (_, j) => Math.min(n - 1, Math.round((j * CAPTURE_FPS) / fps)))
      const order = timing.boomerang ? [...forward, ...forward.slice(1, -1).reverse()] : forward
      onProgress({ stage: 'squeeze', value: step / LADDER.length, note: step === 0 ? 'Encoding sticker…' : `Squeezing under 500 KB (try ${step + 1})…` })

      const res = await call({ type: 'encode', id: nextId++, order, duration: Math.round(1000 / fps), quality, size: SIZE })
      if (res.type === 'error') throw new Error(res.message)
      if (res.type !== 'encoded') continue
      const blob = new Blob([res.bytes], { type: 'image/webp' })
      best = { blob, bytes: blob.size, fps, quality, fits: blob.size <= SIZE_LIMIT, video }
      if (best.fits) return best
      if (blob.size > SIZE_LIMIT * 1.8) step++ // way over: skip a rung
    }
    return best!
  } finally {
    worker.terminate()
  }
}
