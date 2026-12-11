import { useRef } from 'react'
import { clamp } from '../lib/render'

type Props = {
  duration: number
  start: number
  length: number
  max: number
  thumbs: string[]
  onChange: (start: number, length: number) => void
}

type Drag = { mode: 'move' | 'l' | 'r'; x0: number; start0: number; len0: number; width: number }

const fmt = (s: number) => `${s.toFixed(1)}s`

export function TrimBar({ duration, start, length, max, thumbs, onChange }: Props) {
  const trackRef = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  const min = Math.min(0.3, duration)

  const begin = (mode: Drag['mode']) => (e: React.PointerEvent) => {
    e.stopPropagation()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    drag.current = { mode, x0: e.clientX, start0: start, len0: length, width: trackRef.current!.clientWidth }
  }

  // Moves the window or one edge by dt seconds from (s0, l0), within duration and the [min, max] length.
  const shift = (mode: Drag['mode'], s0: number, l0: number, dt: number) => {
    const end0 = s0 + l0
    if (mode === 'move') return onChange(clamp(s0 + dt, 0, duration - l0), l0)
    if (mode === 'r') return onChange(s0, clamp(l0 + dt, min, Math.min(max, duration - s0)))
    const s = clamp(s0 + dt, Math.max(0, end0 - max), end0 - min)
    onChange(s, end0 - s)
  }

  const move = (e: React.PointerEvent) => {
    const d = drag.current
    if (d) shift(d.mode, d.start0, d.len0, ((e.clientX - d.x0) / d.width) * duration)
  }

  const end = () => (drag.current = null)

  // Tap on the strip: jump the window there.
  const jump = (e: React.PointerEvent) => {
    const rect = trackRef.current!.getBoundingClientRect()
    const t = ((e.clientX - rect.left) / rect.width) * duration
    onChange(clamp(t - length / 2, 0, duration - length), length)
  }

  const nudge = (e: React.KeyboardEvent, mode: Drag['mode']) => {
    const dir = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!dir) return
    e.preventDefault()
    e.stopPropagation() // handles sit inside the window; don't move both
    shift(mode, start, length, dir * (e.shiftKey ? 0.5 : 0.1))
  }

  const left = (start / duration) * 100
  const width = (length / duration) * 100

  return (
    <div className="trim">
      <div ref={trackRef} className="trim-track" onPointerDown={jump}>
        <div className="trim-thumbs" aria-hidden>
          {thumbs.map((src, i) => (
            <img key={i} src={src} alt="" draggable={false} />
          ))}
        </div>
        <div className="trim-shade" style={{ left: 0, width: `${left}%` }} />
        <div className="trim-shade" style={{ left: `${left + width}%`, right: 0 }} />
        <div
          className="trim-win"
          style={{ left: `${left}%`, width: `${width}%` }}
          onPointerDown={begin('move')}
          onPointerMove={move}
          onPointerUp={end}
          onPointerCancel={end}
          role="slider"
          tabIndex={0}
          aria-label="Clip position"
          aria-valuemin={0}
          aria-valuemax={duration}
          aria-valuenow={start}
          onKeyDown={(e) => nudge(e, 'move')}
        >
          <span
            className="trim-handle trim-l"
            onPointerDown={begin('l')}
            onPointerMove={move}
            onPointerUp={end}
            onPointerCancel={end}
            role="slider"
            tabIndex={0}
            aria-label="Clip start"
            aria-valuenow={start}
            onKeyDown={(e) => nudge(e, 'l')}
          />
          <span
            className="trim-handle trim-r"
            onPointerDown={begin('r')}
            onPointerMove={move}
            onPointerUp={end}
            onPointerCancel={end}
            role="slider"
            tabIndex={0}
            aria-label="Clip end"
            aria-valuenow={start + length}
            onKeyDown={(e) => nudge(e, 'r')}
          />
        </div>
      </div>
      <div className="trim-meta">
        <span>{fmt(start)} → {fmt(start + length)}</span>
        <span className="muted">of {fmt(duration)}</span>
      </div>
    </div>
  )
}
