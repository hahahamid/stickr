import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { frameAt, gifFrameAt, type Media } from '../lib/media'
import { clampCrop, cropRect, renderFrame, SIZE, type Look, type Shape } from '../lib/render'
import { maxWindow, MAX_OUTPUT_SECONDS, type Timing } from '../lib/sticker'
import { TrimBar } from './TrimBar'

type Props = {
  media: Media
  look: Look
  setLook: Dispatch<SetStateAction<Look>>
  timing: Timing
  setTiming: Dispatch<SetStateAction<Timing | null>>
  error: string | null
  onBack: () => void
  onMake: () => void
}

const SPEEDS = [0.5, 1, 2]
const SHAPES: { key: Shape; label: string }[] = [
  { key: 'rounded', label: 'Rounded' },
  { key: 'circle', label: 'Circle' },
  { key: 'square', label: 'Square' },
]

function Chips<T extends string | number | boolean>({ value, options, onChange, label }: {
  value: T
  options: { key: T; label: string }[]
  onChange: (v: T) => void
  label: string
}) {
  return (
    <div className="chips" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={String(o.key)}
          type="button"
          role="radio"
          aria-checked={o.key === value}
          className={`chip ${o.key === value ? 'chip-on' : ''}`}
          onClick={() => onChange(o.key)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Editor({ media, look, setLook, timing, setTiming, error, onBack, onMake }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const lookRef = useRef(look)
  const timingRef = useRef(timing)
  useLayoutEffect(() => {
    lookRef.current = look
    timingRef.current = timing
  })
  const [thumbs, setThumbs] = useState<string[]>([])

  const updateTiming = (patch: Partial<Timing>) =>
    setTiming((t) => {
      if (!t) return t
      const next = { ...t, ...patch }
      const max = maxWindow(media.duration, next.speed, next.boomerang)
      next.length = Math.min(next.length, max)
      if (patch.speed !== undefined || patch.boomerang !== undefined) {
        // Grow back to the new limit when it got roomier, so 2× gives you more clip by default.
        if (t.length >= maxWindow(media.duration, t.speed, t.boomerang) - 0.01) next.length = max
      }
      next.start = Math.min(next.start, Math.max(0, media.duration - next.length))
      return next
    })

  const setCrop = (fn: (c: Look['crop']) => Look['crop']) =>
    setLook((l) => ({ ...l, crop: clampCrop(media.width, media.height, fn(l.crop)) }))

  // Live preview: draws with the same renderer the export uses.
  useEffect(() => {
    const canvas = canvasRef.current!
    const ctx = canvas.getContext('2d')!
    const v = media.video
    const t0 = performance.now()
    let raf = 0
    if (v) {
      v.currentTime = timingRef.current.start
      void v.play().catch(() => undefined)
    }
    const tick = () => {
      const { start, length, speed } = timingRef.current
      if (v) {
        const end = start + length
        if (v.currentTime < start - 0.08 || v.currentTime >= end || v.ended) {
          v.currentTime = start
          if (v.paused) void v.play().catch(() => undefined)
        }
        if (v.readyState >= 2) renderFrame(ctx, v, media.width, media.height, lookRef.current)
      } else if (media.gif) {
        const t = start + ((((performance.now() - t0) / 1000) * speed) % Math.max(length, 0.05))
        renderFrame(ctx, gifFrameAt(media.gif, t), media.width, media.height, lookRef.current)
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      v?.pause()
    }
  }, [media])

  useEffect(() => {
    if (media.video) media.video.playbackRate = timing.speed
  }, [media, timing.speed])

  // Filmstrip thumbnails for the trim bar.
  useEffect(() => {
    let cancelled = false
    const count = 8
    const tw = 56
    const th = Math.round((tw * media.height) / media.width) || tw
    const c = document.createElement('canvas')
    c.width = tw
    c.height = th
    const ctx = c.getContext('2d')!
    ;(async () => {
      const out: string[] = []
      for (let i = 0; i < count && !cancelled; i++) {
        const src = await frameAt(media, ((i + 0.5) / count) * media.duration)
        ctx.drawImage(src, 0, 0, tw, th)
        out.push(c.toDataURL('image/jpeg', 0.6))
        if (!cancelled) setThumbs([...out])
      }
    })()
    return () => {
      cancelled = true
    }
  }, [media])

  // Drag to move, pinch or scroll to zoom.
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const onPointerDown = (e: React.PointerEvent) => {
    ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
  }
  const onPointerMove = (e: React.PointerEvent) => {
    const map = pointers.current
    const prev = map.get(e.pointerId)
    if (!prev) return
    const rect = canvasRef.current!.getBoundingClientRect()
    if (map.size === 1) {
      const dx = e.clientX - prev.x
      const dy = e.clientY - prev.y
      setCrop((c) => {
        const { side } = cropRect(media.width, media.height, c)
        const k = side / rect.width
        return { ...c, x: c.x - (dx * k) / media.width, y: c.y - (dy * k) / media.height }
      })
    } else if (map.size === 2) {
      const other = [...map.entries()].find(([id]) => id !== e.pointerId)![1]
      const before = Math.hypot(prev.x - other.x, prev.y - other.y)
      const after = Math.hypot(e.clientX - other.x, e.clientY - other.y)
      if (before > 0) setCrop((c) => ({ ...c, zoom: c.zoom * (after / before) }))
    }
    map.set(e.pointerId, { x: e.clientX, y: e.clientY })
  }
  const onPointerUp = (e: React.PointerEvent) => pointers.current.delete(e.pointerId)

  useEffect(() => {
    const canvas = canvasRef.current!
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      setCrop((c) => ({ ...c, zoom: c.zoom * Math.exp(-e.deltaY * 0.0015) }))
    }
    canvas.addEventListener('wheel', onWheel, { passive: false })
    return () => canvas.removeEventListener('wheel', onWheel)
  })

  const max = maxWindow(media.duration, timing.speed, timing.boomerang)
  const outSeconds = (timing.length / timing.speed) * (timing.boomerang ? 2 : 1)

  return (
    <div className="editor">
      <div className="stage">
        <div className="preview-wrap">
          <canvas
            ref={canvasRef}
            width={SIZE}
            height={SIZE}
            className="preview"
            aria-label="Sticker preview. Drag to move, pinch to zoom."
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
          />
          <span className="badge-len">{outSeconds.toFixed(1)}s</span>
        </div>
        <p className="hint center">Drag to move · pinch or scroll to zoom{timing.boomerang ? ' · boomerang shows in the final sticker' : ''}</p>
        <label className="zoom">
          <span>Zoom</span>
          <input
            type="range"
            min={1}
            max={4}
            step={0.01}
            value={look.crop.zoom}
            onChange={(e) => setCrop((c) => ({ ...c, zoom: Number(e.target.value) }))}
          />
        </label>
      </div>

      <div className="controls">
        <div className="group">
          <div className="group-head">
            <span>Trim</span>
            <span className="muted">max {MAX_OUTPUT_SECONDS}s sticker</span>
          </div>
          <TrimBar
            duration={media.duration}
            start={timing.start}
            length={timing.length}
            max={max}
            thumbs={thumbs}
            onChange={(start, length) => updateTiming({ start, length })}
          />
        </div>

        <div className="group">
          <div className="group-head"><span>Caption</span></div>
          <div className="caption-row">
            <input
              className="field"
              maxLength={60}
              placeholder="Say something…"
              value={look.caption.text}
              onChange={(e) => setLook((l) => ({ ...l, caption: { ...l.caption, text: e.target.value } }))}
            />
            <Chips
              label="Caption position"
              value={look.caption.pos}
              options={[{ key: 'top', label: 'Top' }, { key: 'bottom', label: 'Bottom' }]}
              onChange={(pos) => setLook((l) => ({ ...l, caption: { ...l.caption, pos } }))}
            />
          </div>
        </div>

        <div className="group two">
          <div>
            <div className="group-head"><span>Speed</span></div>
            <Chips
              label="Speed"
              value={timing.speed}
              options={SPEEDS.map((s) => ({ key: s, label: `${s}×` }))}
              onChange={(speed) => updateTiming({ speed })}
            />
          </div>
          <div>
            <div className="group-head"><span>Loop</span></div>
            <Chips
              label="Loop style"
              value={timing.boomerang}
              options={[{ key: false, label: 'Loop' }, { key: true, label: 'Boomerang' }]}
              onChange={(boomerang) => updateTiming({ boomerang })}
            />
          </div>
        </div>

        <div className="group">
          <div className="group-head"><span>Shape</span></div>
          <Chips label="Sticker shape" value={look.shape} options={SHAPES} onChange={(shape) => setLook((l) => ({ ...l, shape }))} />
        </div>

        {error && <p className="error" role="alert">{error}</p>}

        <div className="actions">
          <button type="button" className="btn btn-ghost" onClick={onBack}>← Back</button>
          <button type="button" className="btn btn-tang btn-big" onClick={onMake}>Make sticker →</button>
        </div>
      </div>
    </div>
  )
}
