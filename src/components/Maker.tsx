import type { Progress } from '../lib/sticker'

export function Maker({ progress }: { progress: Progress }) {
  // Frames are ~60% of the wait, encoding the rest.
  const pct = progress.stage === 'frames' ? progress.value * 60 : 60 + progress.value * 40
  return (
    <div className="maker">
      <div className="maker-art" aria-hidden>
        <span className="maker-sticker" />
      </div>
      <p className="maker-note">{progress.note}</p>
      <div className="bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
        <span style={{ width: `${pct}%` }} />
      </div>
      <p className="hint center">Everything happens on your device. Keep this tab open.</p>
    </div>
  )
}
