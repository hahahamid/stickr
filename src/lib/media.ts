import { decompressFrames, parseGIF } from 'gifuct-js'

export const MAX_UPLOAD_BYTES = 200 * 1024 * 1024

type GifFrame = { bitmap: ImageBitmap; t: number }

export type Media = {
  kind: 'video' | 'gif'
  url: string
  width: number
  height: number
  duration: number
  /** Playback element for the live preview (video only). */
  video?: HTMLVideoElement
  /** Separate element used for seeking (thumbnails, export) so it never fights the preview. */
  seeker?: HTMLVideoElement
  gif?: GifFrame[]
  dispose(): void
}

export class MediaError extends Error {}

function isGif(head: Uint8Array) {
  return head[0] === 0x47 && head[1] === 0x49 && head[2] === 0x46
}

export async function loadMedia(blob: Blob): Promise<Media> {
  if (blob.size > MAX_UPLOAD_BYTES) throw new MediaError('That file is over 200 MB. Trim it first.')
  const head = new Uint8Array(await blob.slice(0, 8).arrayBuffer())
  if (isGif(head)) return loadGif(blob)
  if (blob.type.startsWith('image/')) throw new MediaError('That’s a still image. Pick a video or a GIF.')
  return loadVideo(blob)
}

function makeVideo(url: string): HTMLVideoElement {
  const v = document.createElement('video')
  v.muted = true
  v.playsInline = true
  v.setAttribute('playsinline', '')
  v.setAttribute('muted', '')
  v.preload = 'auto'
  v.src = url
  // iOS only decodes frames reliably for videos that are in the document.
  let holder = document.getElementById('video-holder')
  if (!holder) {
    holder = document.createElement('div')
    holder.id = 'video-holder'
    holder.setAttribute('aria-hidden', 'true')
    holder.style.cssText = 'position:fixed;left:0;top:0;width:64px;height:64px;opacity:0.01;pointer-events:none;overflow:hidden;z-index:-1'
    document.body.appendChild(holder)
  }
  v.style.cssText = 'width:64px;height:64px'
  holder.appendChild(v)
  return v
}

function waitFor(v: HTMLVideoElement, event: string, ms = 20_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new MediaError('That video took too long to open.')), ms)
    v.addEventListener(event, () => (clearTimeout(timer), resolve()), { once: true })
    v.addEventListener('error', () => (clearTimeout(timer), reject(new MediaError('Couldn’t read that video. Try an MP4 or MOV.'))), { once: true })
  })
}

async function readyVideo(v: HTMLVideoElement) {
  if (v.readyState < 1) await waitFor(v, 'loadedmetadata')
  // iOS Safari won't decode a frame until playback has started once.
  try {
    await v.play()
    v.pause()
  } catch {
    /* autoplay of muted inline video is allowed; ignore odd refusals */
  }
  if (v.readyState < 2) await waitFor(v, 'loadeddata').catch(() => undefined)
}

async function loadVideo(blob: Blob): Promise<Media> {
  const url = URL.createObjectURL(blob)
  const video = makeVideo(url)
  const seeker = makeVideo(url)
  try {
    await Promise.all([readyVideo(video), readyVideo(seeker)])
  } catch (e) {
    URL.revokeObjectURL(url)
    throw e
  }
  let duration = video.duration
  if (!Number.isFinite(duration)) {
    // Some WebM files report Infinity until you seek past the end.
    seeker.currentTime = 1e7
    await waitFor(seeker, 'seeked').catch(() => undefined)
    duration = seeker.duration
  }
  if (!video.videoWidth || !Number.isFinite(duration) || duration <= 0) {
    URL.revokeObjectURL(url)
    throw new MediaError('Couldn’t read that video. Try an MP4 or MOV.')
  }
  return {
    kind: 'video',
    url,
    width: video.videoWidth,
    height: video.videoHeight,
    duration,
    video,
    seeker,
    dispose() {
      video.pause()
      video.remove()
      seeker.remove()
      URL.revokeObjectURL(url)
    },
  }
}

async function loadGif(blob: Blob): Promise<Media> {
  const gif = parseGIF(await blob.arrayBuffer())
  const raw = decompressFrames(gif, true).slice(0, 600)
  const W = gif.lsd.width
  const H = gif.lsd.height
  if (!raw.length || !W || !H) throw new MediaError('That GIF looks broken.')

  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  const patch = document.createElement('canvas')
  const pctx = patch.getContext('2d')!

  const frames: GifFrame[] = []
  let t = 0
  for (const f of raw) {
    const { width, height, top, left } = f.dims
    const before = f.disposalType === 3 ? ctx.getImageData(0, 0, W, H) : null
    patch.width = width
    patch.height = height
    pctx.putImageData(new ImageData(new Uint8ClampedArray(f.patch), width, height), 0, 0)
    ctx.drawImage(patch, left, top)
    frames.push({ bitmap: await createImageBitmap(canvas), t })
    t += Math.max(f.delay || 100, 20) / 1000
    if (f.disposalType === 2) ctx.clearRect(left, top, width, height)
    else if (before) ctx.putImageData(before, 0, 0)
  }
  const url = URL.createObjectURL(blob)
  return {
    kind: 'gif',
    url,
    width: W,
    height: H,
    duration: t,
    gif: frames,
    dispose() {
      frames.forEach((f) => f.bitmap.close())
      URL.revokeObjectURL(url)
    },
  }
}

export function gifFrameAt(frames: GifFrame[], t: number): ImageBitmap {
  let lo = 0
  let hi = frames.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (frames[mid].t <= t) lo = mid
    else hi = mid - 1
  }
  return frames[lo].bitmap
}

export function seekTo(v: HTMLVideoElement, t: number): Promise<void> {
  return new Promise((resolve) => {
    if (Math.abs(v.currentTime - t) < 0.001 && v.readyState >= 2) return resolve()
    const done = () => {
      clearTimeout(timer)
      v.removeEventListener('seeked', done)
      resolve()
    }
    const timer = setTimeout(done, 4000)
    v.addEventListener('seeked', done)
    v.currentTime = t
  })
}

/** A drawable frame at time t, seeking the dedicated seeker element for video. */
export async function frameAt(m: Media, t: number): Promise<CanvasImageSource> {
  if (m.kind === 'gif') return gifFrameAt(m.gif!, t)
  await seekTo(m.seeker!, Math.min(Math.max(t, 0), m.duration - 0.001))
  return m.seeker!
}

const LINK_TIMEOUT_MS = 40_000

export async function fetchLink(link: string): Promise<Blob> {
  // Never leave the user staring at a spinner: give up after 40 s.
  const signal = AbortSignal.timeout(LINK_TIMEOUT_MS)
  try {
    const res = await fetch(`/api/fetch?url=${encodeURIComponent(link)}`, { signal })
    if (!res.ok) {
      const body = await res.json().catch(() => null)
      throw new MediaError(body?.error ?? 'Couldn’t fetch that link.')
    }
    return await res.blob()
  } catch (e) {
    if (e instanceof MediaError) throw e
    throw new MediaError(
      signal.aborted ? 'That link took too long. Check your connection and try again.' : 'Couldn’t reach the server. Check your connection and try again.',
    )
  }
}
