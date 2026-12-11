import { useCallback, useEffect, useState } from 'react'
import { Editor } from './components/Editor'
import { Maker } from './components/Maker'
import { Picker } from './components/Picker'
import { Result } from './components/Result'
import type { Media } from './lib/media'
import type { Look } from './lib/render'
import { makeSticker, maxWindow, type Progress, type Sticker, type Timing } from './lib/sticker'

type Stage = 'pick' | 'edit' | 'make' | 'done'

const freshLook = (): Look => ({ crop: { x: 0.5, y: 0.5, zoom: 1 }, caption: { text: '', pos: 'bottom' }, shape: 'rounded' })
const freshTiming = (m: Media): Timing => ({ start: 0, length: maxWindow(m.duration, 1, false), speed: 1, boomerang: false })

const STEPS: { key: Stage; label: string }[] = [
  { key: 'pick', label: 'Pick' },
  { key: 'edit', label: 'Tweak' },
  { key: 'done', label: 'Send' },
]

export default function App() {
  const [stage, setStage] = useState<Stage>('pick')
  const [media, setMedia] = useState<Media | null>(null)
  const [look, setLook] = useState<Look>(freshLook)
  const [timing, setTiming] = useState<Timing | null>(null)
  const [progress, setProgress] = useState<Progress | null>(null)
  const [sticker, setSticker] = useState<Sticker | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => () => media?.dispose(), [media])

  const onMedia = useCallback((m: Media) => {
    setMedia(m)
    setLook(freshLook())
    setTiming(freshTiming(m))
    setSticker(null)
    setError(null)
    setStage('edit')
  }, [])

  const onMake = async () => {
    if (!media || !timing) return
    setStage('make')
    setError(null)
    setProgress({ stage: 'frames', value: 0, note: 'Warming up…' })
    try {
      setSticker(await makeSticker(media, look, timing, setProgress))
      setStage('done')
    } catch (e) {
      console.error(e)
      setError('Something went wrong making that sticker. Try a shorter clip?')
      setStage('edit')
    }
  }

  const restart = () => {
    setMedia(null)
    setSticker(null)
    setStage('pick')
  }

  const activeStep = stage === 'make' ? 'edit' : stage

  return (
    <div className="page">
      <header className="top">
        <button className="logo" onClick={restart} aria-label="stickr, start over">
          <span className="logo-mark" aria-hidden>s</span>
          <span className="logo-word">stickr</span>
        </button>
        <span className="top-tag">for the group chat</span>
      </header>

      <main className="layout">
        <section className={`hero ${stage !== 'pick' ? 'hero-compact' : ''}`}>
          <h1>
            <span className="tilt tilt-a">Clip it.</span> <span className="tilt tilt-b">Stick it.</span>{' '}
            <span className="tilt tilt-c">Send it.</span>
          </h1>
          <p className="lede">
            Turn any video, GIF or X post into an animated WhatsApp sticker. Crop it, caption it, boomerang it. Ready in
            seconds.
          </p>
          <ul className="perks">
            <li><span className="dot dot-tang" />Free, no watermark</li>
            <li><span className="dot dot-grape" />No sign-up</li>
            <li><span className="dot dot-mint" />Made on your phone</li>
          </ul>
        </section>

        <section className="card" aria-live="polite">
          <ol className="steps">
            {STEPS.map((s, i) => {
              const order = STEPS.findIndex((x) => x.key === activeStep)
              const state = i < order ? 'done' : i === order ? 'now' : 'next'
              return (
                <li key={s.key} className={`step step-${state}`}>
                  <span className="step-num">{state === 'done' ? '✓' : i + 1}</span>
                  {s.label}
                </li>
              )
            })}
          </ol>

          {stage === 'pick' && <Picker onMedia={onMedia} />}
          {stage === 'edit' && media && timing && (
            <Editor
              media={media}
              look={look}
              setLook={setLook}
              timing={timing}
              setTiming={setTiming}
              error={error}
              onBack={restart}
              onMake={onMake}
            />
          )}
          {stage === 'make' && progress && <Maker progress={progress} />}
          {stage === 'done' && sticker && (
            <Result sticker={sticker} onTweak={() => setStage('edit')} onNew={restart} />
          )}
        </section>
      </main>

      <footer className="foot">
        <span>Your clips never leave your phone. Links pass through a tiny relay so the browser can read them; nothing is stored.</span>
      </footer>
    </div>
  )
}
