import { useEffect, useMemo, useState } from 'react'
import { SIZE_LIMIT, type Sticker } from '../lib/sticker'

const kb = (b: number) => `${Math.round(b / 1000)} KB`

const isIOS = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

export function Result({ sticker, onTweak, onNew }: { sticker: Sticker; onTweak: () => void; onNew: () => void }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    const u = URL.createObjectURL(sticker.blob)
    setUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [sticker])
  const [toast, setToast] = useState<string | null>(null)

  const file = useMemo(() => new File([sticker.blob], `stickr-${Date.now().toString(36)}.webp`, { type: 'image/webp' }), [sticker])
  const canShare = typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })
  const canCopy =
    typeof ClipboardItem !== 'undefined' &&
    typeof (ClipboardItem as unknown as { supports?: (t: string) => boolean }).supports === 'function' &&
    (ClipboardItem as unknown as { supports: (t: string) => boolean }).supports('image/webp')

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 2600)
    return () => clearTimeout(t)
  }, [toast])

  const share = async () => {
    try {
      await navigator.share({ files: [file] })
    } catch (e) {
      if ((e as DOMException)?.name !== 'AbortError') setToast('Sharing didn’t open. Use Save instead.')
    }
  }

  const copy = async () => {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/webp': sticker.blob })])
      setToast('Copied! Paste it into a WhatsApp chat.')
    } catch {
      setToast('Your browser won’t copy stickers. Use Save instead.')
    }
  }

  const fill = Math.min(100, (sticker.bytes / 500_000) * 100)
  const time = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

  return (
    <div className="result">
      <div className="chat" aria-label="Preview of the sticker in a chat">
        <div className="chat-bar">
          <span className="chat-avatar" aria-hidden>🫶</span>
          <span className="chat-name">the group chat</span>
        </div>
        <div className="chat-body">
          <div className="bubble bubble-in">who’s coming tonight??</div>
          <figure className="sent">
            {url && <img src={url} alt="Your animated sticker" width={176} height={176} />}
            <figcaption>{time} ✓✓</figcaption>
          </figure>
        </div>
      </div>

      <div className="meter">
        <div className="meter-head">
          <span>{kb(sticker.bytes)} <span className="muted">of 500 KB</span></span>
          <span className={sticker.fits ? 'ok' : 'warn'}>{sticker.fits ? 'Sticker-ready ✓' : 'Too big'}</span>
        </div>
        <div className={`bar ${sticker.fits ? '' : 'bar-warn'}`}>
          <span style={{ width: `${fill}%` }} />
        </div>
        <p className="hint">
          {sticker.fits
            ? `${sticker.fps} fps · 512×512 animated WebP`
            : `Over ${kb(SIZE_LIMIT)}, so WhatsApp may send it as a GIF. Try a shorter clip or drop the boomerang.`}
        </p>
      </div>

      <div className="send">
        {canShare && (
          <button type="button" className="btn btn-mint btn-big" onClick={share}>Send to WhatsApp</button>
        )}
        <div className="send-row">
          <a className="btn btn-ink" href={url} download={file.name}>Save sticker</a>
          {canCopy && <button type="button" className="btn btn-ghost" onClick={copy}>Copy</button>}
        </div>
        <p className="hint center">
          {canShare
            ? `Tap Send, choose WhatsApp, pick the chat.${isIOS() ? ' Long-press it there → Add to Favorites to keep it.' : ''}`
            : 'Save it, then share the file into a WhatsApp chat from your phone.'}
        </p>
      </div>

      <div className="actions">
        <button type="button" className="btn btn-ghost" onClick={onTweak}>← Tweak it</button>
        <button type="button" className="btn btn-tang" onClick={onNew}>New sticker</button>
      </div>

      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  )
}
