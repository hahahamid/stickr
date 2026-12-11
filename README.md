# stickr

**Clip it. Stick it. Send it.** Turn any video, GIF or X post into an animated WhatsApp sticker, right in your phone's browser.

**Try it: [stickr-app.vercel.app](https://stickr-app.vercel.app)**

![stickr: pick a clip, tweak it, send it](.github/screens.png)

## Features

- **Any source:** upload a video or GIF from your camera roll, or paste an X (Twitter), Giphy, Tenor or direct video link. Pasting a link anywhere on the page works too.
- **Live editor:** drag to frame, pinch or scroll to zoom, and trim with a filmstrip. What you see is exactly what gets exported.
- **Make it yours:** bold outlined captions (top or bottom), 0.5× / 1× / 2× speed, loop or boomerang, and rounded, circle or square shapes with a white die-cut edge.
- **Always sticker-sized:** exports a 512×512 animated WebP and automatically lowers quality and frame rate until it fits WhatsApp's ~500 KB sticker limit. A live meter shows the size.
- **Send it:** share straight to WhatsApp via the share sheet, save the file, or copy it (where the browser supports it).
- **Private:** frames are encoded on your device with libwebp compiled to WebAssembly. Your clips are never uploaded.

## Quick start

Needs Node 22.18+.

```bash
npm install
npm run dev        # http://localhost:5173
```

### Try it on your phone

Sharing and clipboard need HTTPS, so there's a phone mode with a self-signed certificate:

```bash
npm run phone      # serves https://<your-LAN-IP>:5173
```

Open the printed `https://` address on a phone on the same Wi-Fi and accept the certificate warning.

## How it works

```
pick ─► media.ts ─► Editor (live canvas preview) ─► sticker.ts ─► encoder.worker.ts ─► Result
         │                      │                       │                │
   video / GIF decode    render.ts draws every    grabs frames at   wasm libwebp builds an
   (gifuct-js for GIFs)  frame: crop, shape,      15 fps            animated WebP; retries
                         caption                                     smaller until < 500 KB
```

| Path | What it does |
|---|---|
| `src/lib/media.ts` | Loads videos and GIFs, and seeks frames |
| `src/lib/render.ts` | One renderer for the preview and the export: crop, shape, caption |
| `src/lib/sticker.ts` | Captures frames and walks a quality/fps ladder to hit the size limit |
| `src/lib/encoder.worker.ts` | Animated WebP encoding off the main thread |
| `api/fetch.ts` | Link relay: a Vercel function in production, Vite middleware in dev |

### The link relay

X, Giphy and Tenor don't send CORS headers, so `/api/fetch` fetches the media server-side and streams it back. For X it uses X's public embed (syndication) endpoint, with a fallback. Nothing is stored or logged.

Because the relay fetches URLs that users paste, it's locked down against SSRF:

- https only, no credentials in URLs, port 443 only
- every resolved IP must be public (private, loopback, link-local and metadata ranges are blocked), checked at connect time so DNS rebinding can't slip past
- each redirect is re-validated, up to 5 hops
- 15 s timeout, 30 MB cap, and only video/GIF content types are accepted
- cross-site browser requests are refused, so other sites can't hotlink it

On macOS it also trusts certificates from the System keychain, so it works behind corporate TLS proxies.

Instagram, TikTok and YouTube block this kind of fetching. Save the video to your phone and upload it instead.

## Deploy

Import the repo on [Vercel](https://vercel.com/new). The Vite preset is detected automatically, and `api/fetch.ts` deploys as a serverless function. No environment variables are needed.

## Scripts

| Command | |
|---|---|
| `npm run dev` | Dev server with the relay |
| `npm run phone` | Dev server over HTTPS on your LAN |
| `npm test` | Relay unit tests (`node --test`) |
| `npm run build` | Type-check and production build |
| `npm run preview` | Serve the production build (relay included) |

## Stack

React 19 · TypeScript · Vite · [wasm-webp](https://github.com/nieyuyao/webp-wasm) (libwebp) · [gifuct-js](https://github.com/matt-way/gifuct-js) · Unbounded + DM Sans

## License

[MIT](LICENSE)
