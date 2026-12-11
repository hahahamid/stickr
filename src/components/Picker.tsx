import { useEffect, useRef, useState } from 'react'
import { fetchLink, loadMedia, MediaError, type Media } from '../lib/media'

const looksLikeUrl = (s: string) => /^https?:\/\/\S+$/i.test(s.trim())

export function Picker({ onMedia }: { onMedia: (m: Media) => void }) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [link, setLink] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)

  const run = async (label: string, job: () => Promise<Blob>) => {
    setBusy(label)
    setError(null)
    try {
      onMedia(await loadMedia(await job()))
    } catch (e) {
      setError(e instanceof MediaError ? e.message : 'That didn’t work. Try another clip?')
      setBusy(null)
    }
  }

  const fromFile = (file?: File | null) => {
    if (file) void run('Opening your clip…', async () => file)
  }

  const fromLink = (value: string) => {
    const url = value.trim()
    if (!looksLikeUrl(url)) return setError('That doesn’t look like a link. It should start with https://')
    const where = /(^|\.)(x|twitter)\.com/.test(new URL(url).hostname) ? 'X' : 'the link'
    void run(`Grabbing it from ${where}…`, () => fetchLink(url))
  }

  const pasteAndGo = async () => {
    if (link.trim()) return fromLink(link)
    try {
      const text = (await navigator.clipboard.readText()).trim()
      setLink(text)
      if (text) fromLink(text)
    } catch {
      setError('Couldn’t read your clipboard. Long-press the box and paste instead.')
    }
  }

  // Paste a link anywhere on the page to start.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return
      const file = e.clipboardData?.files?.[0]
      if (file) return fromFile(file)
      const text = e.clipboardData?.getData('text') ?? ''
      if (looksLikeUrl(text)) {
        setLink(text.trim())
        fromLink(text)
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  })

  if (busy) {
    return (
      <div className="busy">
        <div className="spinner" aria-hidden>
          <span />
          <span />
          <span />
        </div>
        <p>{busy}</p>
      </div>
    )
  }

  return (
    <div className="picker">
      <button
        type="button"
        className={`drop ${dragging ? 'drop-on' : ''}`}
        onClick={() => fileRef.current?.click()}
        onDragOver={(e) => (e.preventDefault(), setDragging(true))}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragging(false)
          fromFile(e.dataTransfer.files?.[0])
        }}
      >
        <span className="drop-art" aria-hidden>
          <span className="film" />
          <span className="arrow">→</span>
          <span className="blob" />
        </span>
        <span className="drop-cta">Pick a video or GIF</span>
        <span className="drop-sub">or drop it here · any length, we’ll trim it</span>
      </button>
      <input
        ref={fileRef}
        type="file"
        accept="video/*,image/gif"
        hidden
        onChange={(e) => {
          fromFile(e.target.files?.[0])
          e.target.value = ''
        }}
      />

      <div className="or"><span>or paste a link</span></div>

      <form
        className="linkrow"
        onSubmit={(e) => {
          e.preventDefault()
          void pasteAndGo()
        }}
      >
        <label className="sr" htmlFor="link">Link to a post or video</label>
        <input
          id="link"
          className="field"
          type="url"
          inputMode="url"
          autoComplete="off"
          placeholder="https://x.com/…/status/…"
          value={link}
          onChange={(e) => setLink(e.target.value)}
        />
        <button className="btn btn-ink" type="submit">{link.trim() ? 'Go' : 'Paste'}</button>
      </form>
      <p className="hint">Works with X (Twitter), Giphy, Tenor and direct video links.</p>

      {error && <p className="error" role="alert">{error}</p>}
    </div>
  )
}
