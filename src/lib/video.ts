import { BufferTarget, CanvasSource, canEncodeVideo, Mp4OutputFormat, Output, QUALITY_HIGH } from 'mediabunny'
import { SIZE } from './render'

export type Clip = {
  ctx: CanvasRenderingContext2D
  /** Encodes whatever is on `ctx` as the next frame. */
  add: () => Promise<void>
  finish: () => Promise<Blob>
  cancel: () => Promise<void>
}

/**
 * Square H.264 MP4 writer. WhatsApp's own "Create sticker" accepts videos but treats
 * outside WebP files as photos, so the MP4 is what actually becomes an animated sticker.
 * Returns null when this browser cannot encode H.264.
 */
export async function openClip(fps: number): Promise<Clip | null> {
  if (typeof VideoEncoder === 'undefined') return null
  if (!(await canEncodeVideo('avc', { width: SIZE, height: SIZE }).catch(() => false))) return null

  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = SIZE
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  const target = new BufferTarget()
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target })
  const source = new CanvasSource(canvas, { codec: 'avc', bitrate: QUALITY_HIGH })
  output.addVideoTrack(source, { frameRate: fps })
  await output.start()

  let i = 0
  return {
    ctx,
    add: async () => {
      await source.add(i / fps, 1 / fps)
      i++
    },
    finish: async () => {
      await output.finalize()
      return new Blob([target.buffer!], { type: 'video/mp4' })
    },
    cancel: () => output.cancel(),
  }
}
