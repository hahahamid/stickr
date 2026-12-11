export const SIZE = 512

export type Shape = 'square' | 'rounded' | 'circle'
export type Crop = { x: number; y: number; zoom: number } // centre, as 0..1 of the source
export type Caption = { text: string; pos: 'top' | 'bottom' }
export type Look = { crop: Crop; caption: Caption; shape: Shape }

export const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi)

/** Source rectangle (a square) the crop selects. */
export function cropRect(w: number, h: number, crop: Crop) {
  const side = Math.min(w, h) / crop.zoom
  const cx = clamp(crop.x * w, side / 2, w - side / 2)
  const cy = clamp(crop.y * h, side / 2, h - side / 2)
  return { sx: cx - side / 2, sy: cy - side / 2, side }
}

/** Keeps the crop centre inside the frame so dragging never shows empty edges. */
export function clampCrop(w: number, h: number, crop: Crop): Crop {
  const zoom = clamp(crop.zoom, 1, 4)
  const side = Math.min(w, h) / zoom
  return {
    zoom,
    x: clamp(crop.x, side / 2 / w, 1 - side / 2 / w),
    y: clamp(crop.y, side / 2 / h, 1 - side / 2 / h),
  }
}

function shapePath(ctx: CanvasRenderingContext2D, shape: Shape, x: number, y: number, s: number) {
  ctx.beginPath()
  if (shape === 'circle') ctx.arc(x + s / 2, y + s / 2, s / 2, 0, Math.PI * 2)
  else if (shape === 'rounded') ctx.roundRect(x, y, s, s, s * 0.2)
  else ctx.rect(x, y, s, s)
}

export const CAPTION_FONT = '"Unbounded"'

function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const words = text.split(/\s+/).filter(Boolean)
  const lines: string[] = []
  let line = ''
  for (const w of words) {
    const next = line ? `${line} ${w}` : w
    if (ctx.measureText(next).width <= maxW || !line) line = next
    else {
      lines.push(line)
      line = w
    }
  }
  if (line) lines.push(line)
  return lines
}

function drawCaption(ctx: CanvasRenderingContext2D, cap: Caption, size: number, inset: number) {
  const text = cap.text.trim().toUpperCase()
  if (!text) return
  const maxW = size - inset * 2 - size * 0.1
  let fs = size * 0.13
  let lines: string[] = []
  for (; fs >= size * 0.055; fs -= size * 0.008) {
    ctx.font = `800 ${fs}px ${CAPTION_FONT}, system-ui, sans-serif`
    lines = wrap(ctx, text, maxW)
    if (lines.length <= 2 && lines.every((l) => ctx.measureText(l).width <= maxW)) break
  }
  lines = lines.slice(0, 2)
  const lh = fs * 1.08
  const margin = inset + size * 0.07
  const top = cap.pos === 'top' ? margin : size - margin - lh * lines.length
  ctx.textAlign = 'center'
  ctx.textBaseline = 'top'
  ctx.lineJoin = 'round'
  ctx.lineWidth = fs * 0.22
  ctx.strokeStyle = '#141019'
  ctx.fillStyle = '#ffffff'
  lines.forEach((l, i) => {
    const y = top + i * lh
    ctx.strokeText(l, size / 2, y)
    ctx.fillText(l, size / 2, y)
  })
}

/** Draws one sticker frame. Preview and export both use this, so what you see is what you send. */
export function renderFrame(
  ctx: CanvasRenderingContext2D,
  src: CanvasImageSource,
  w: number,
  h: number,
  look: Look,
  size = SIZE,
) {
  ctx.clearRect(0, 0, size, size)
  const { sx, sy, side } = cropRect(w, h, look.crop)
  const border = look.shape === 'square' ? 0 : size * 0.028
  const inset = look.shape === 'square' ? 0 : size * 0.012

  ctx.save()
  if (border) {
    // White die-cut edge, like a real sticker.
    shapePath(ctx, look.shape, inset, inset, size - inset * 2)
    ctx.fillStyle = '#ffffff'
    ctx.fill()
  }
  const inner = inset + border
  const s = size - inner * 2
  shapePath(ctx, look.shape, inner, inner, s)
  ctx.clip()
  ctx.drawImage(src, sx, sy, side, side, inner, inner, s, s)
  ctx.restore()

  drawCaption(ctx, look.caption, size, inner)
}
