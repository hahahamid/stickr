// Vercel serverless function at /api/fetch (the Vite dev server mounts the same handler).
// Keep this file free of relative imports so Vercel can bundle it on its own.
//
// Link relay: turns an X / Giphy / Tenor / direct link into the media bytes,
// so the browser can read them (those hosts don't send CORS headers).
// Hardened against SSRF: https only, every resolved IP must be public
// (checked at connect time, so DNS rebinding can't slip past), redirects
// are re-validated hop by hop, and bodies are size- and time-capped.
import { execFileSync } from 'node:child_process'
import dns from 'node:dns'
import https from 'node:https'
import net from 'node:net'
import tls from 'node:tls'
import type { IncomingMessage, ServerResponse } from 'node:http'

const MAX_MEDIA_BYTES = 30 * 1024 * 1024
const MAX_PAGE_BYTES = 3 * 1024 * 1024
const TIMEOUT_MS = 15_000
const MAX_REDIRECTS = 5
const UA = 'Mozilla/5.0 (compatible; stickr-relay/1.0)'
const MEDIA_TYPES = /^(video\/[\w.+-]+|image\/gif|image\/webp|application\/octet-stream|binary\/octet-stream)$/

// Corporate TLS proxies (Zscaler etc.) re-sign traffic with a root CA that lives in the
// macOS System keychain. Node doesn't read it, so add those certs. Verification stays on.
let caBundle: string[] | undefined
function trustedCAs(): string[] | undefined {
  if (process.platform !== 'darwin') return undefined
  if (!caBundle) {
    let extra: string[] = []
    try {
      const pem = execFileSync('security', ['find-certificate', '-a', '-p', '/Library/Keychains/System.keychain']).toString()
      extra = pem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? []
    } catch {
      /* no keychain access: fall back to Node's bundled roots */
    }
    caBundle = [...tls.rootCertificates, ...extra]
  }
  return caBundle
}

class RelayError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export function isPublicIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number)
    if (a === 0 || a === 10 || a === 127) return false
    if (a === 100 && b >= 64 && b <= 127) return false // CGNAT
    if (a === 169 && b === 254) return false // link-local + cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return false
    if (a === 192 && (b === 0 || b === 168)) return false
    if (a === 198 && (b === 18 || b === 19)) return false
    if (a >= 224) return false // multicast + reserved
    return true
  }
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase()
    if (v === '::' || v === '::1') return false
    const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)
    if (mapped) return isPublicIp(mapped[1])
    if (/^f[cd]/.test(v)) return false // unique local
    if (/^fe[89ab]/.test(v)) return false // link-local
    if (v.startsWith('ff')) return false // multicast
    if (v.startsWith('64:ff9b') || v.startsWith('2002:')) return false // NAT64 / 6to4 can wrap private v4
    return true
  }
  return false
}

type LookupCb = (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void

function safeLookup(hostname: string, options: dns.LookupOptions, cb: LookupCb) {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return cb(err, '')
    const list = addresses as dns.LookupAddress[]
    if (list.length === 0 || list.some((a) => !isPublicIp(a.address))) {
      return cb(new RelayError(400, "That link points somewhere I can't fetch."), '')
    }
    if (options.all) return cb(null, list)
    cb(null, list[0].address, list[0].family)
  })
}

export function checkUrl(raw: string): URL {
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    throw new RelayError(400, "That doesn't look like a link.")
  }
  if (u.protocol !== 'https:') throw new RelayError(400, 'Only https links work.')
  if (u.username || u.password) throw new RelayError(400, "Links with logins in them aren't allowed.")
  if (u.port && u.port !== '443') throw new RelayError(400, "That link uses a port I can't fetch.")
  // Node skips the DNS lookup for raw IPs, so check those here.
  const host = u.hostname.replace(/^\[|\]$/g, '')
  if (net.isIP(host) && !isPublicIp(host)) throw new RelayError(400, "That link points somewhere I can't fetch.")
  return u
}

function get(url: URL, redirects = 0): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      { lookup: safeLookup as never, ca: trustedCAs(), headers: { 'user-agent': UA, accept: '*/*' }, timeout: TIMEOUT_MS },
      (res) => {
        const status = res.statusCode ?? 0
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume()
          if (redirects >= MAX_REDIRECTS) return reject(new RelayError(502, 'That link redirects too many times.'))
          try {
            resolve(get(checkUrl(new URL(res.headers.location, url).toString()), redirects + 1))
          } catch (e) {
            reject(e)
          }
          return
        }
        if (status !== 200) {
          res.resume()
          return reject(new RelayError(502, `The site answered ${status}. Is the post public?`))
        }
        resolve(res)
      },
    )
    req.on('timeout', () => req.destroy(new RelayError(504, 'The site took too long to answer.')))
    req.on('error', reject)
  })
}

function readBody(res: IncomingMessage, max: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    res.on('data', (c: Buffer) => {
      size += c.length
      if (size > max) {
        res.destroy()
        reject(new RelayError(413, 'That page is too big.'))
      } else chunks.push(c)
    })
    res.on('end', () => resolve(Buffer.concat(chunks)))
    res.on('error', reject)
  })
}

async function getJson(url: string): Promise<any> {
  const body = await readBody(await get(checkUrl(url)), MAX_PAGE_BYTES)
  return JSON.parse(body.toString('utf8'))
}

// ---------- link resolvers ----------

const X_HOSTS = new Set([
  'x.com', 'www.x.com', 'mobile.x.com', 'twitter.com', 'www.twitter.com', 'mobile.twitter.com',
  'fxtwitter.com', 'vxtwitter.com', 'fixupx.com', 'fixvx.com',
])

export function tweetId(u: URL): string | null {
  if (!X_HOSTS.has(u.hostname)) return null
  return u.pathname.match(/\/status(?:es)?\/(\d{5,25})/)?.[1] ?? null
}

// Same token X's own embed widget computes for the syndication endpoint.
export function syndicationToken(id: string): string {
  return ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, '')
}

type Variant = { content_type?: string; bitrate?: number; url: string }

export function pickMp4(variants: Variant[]): string | null {
  const mp4 = variants
    .filter((v) => v.url && ((v.content_type ?? '').includes('mp4') || v.url.includes('.mp4')))
    .sort((a, b) => (a.bitrate ?? 0) - (b.bitrate ?? 0))
  // A 512px sticker doesn't need 1080p: take the best rendition up to ~2.5 Mbps.
  const small = mp4.filter((v) => (v.bitrate ?? 0) <= 2_500_000)
  return (small.at(-1) ?? mp4[0])?.url ?? null
}

async function resolveTweet(id: string): Promise<string> {
  try {
    const data = await getJson(
      `https://cdn.syndication.twimg.com/tweet-result?id=${id}&lang=en&token=${syndicationToken(id)}`,
    )
    const media = [...(data?.mediaDetails ?? []), ...(data?.quoted_tweet?.mediaDetails ?? [])]
    for (const m of media) {
      const url = m?.video_info?.variants && pickMp4(m.video_info.variants)
      if (url) return url
    }
  } catch {
    /* fall through to the backup resolver */
  }
  try {
    const data = await getJson(`https://api.fxtwitter.com/status/${id}`)
    for (const v of data?.tweet?.media?.videos ?? []) {
      const url = (v?.variants && pickMp4(v.variants)) || v?.url
      if (url) return url
    }
  } catch {
    /* handled below */
  }
  throw new RelayError(404, "Couldn't find a video in that post. Is it public, with a video or GIF?")
}

export function giphyId(u: URL): string | null {
  if (!/(^|\.)giphy\.com$/.test(u.hostname)) return null
  const media = u.pathname.match(/\/(?:media|embed)\/(?:v1\.[^/]+\/)?([A-Za-z0-9]+)/)
  if (media) return media[1]
  return u.pathname.match(/\/(?:gifs|stickers|clips)\/(?:[\w-]*-)?([A-Za-z0-9]+)\/?$/)?.[1] ?? null
}

async function resolveTenor(u: URL): Promise<string> {
  if (/^media\d*\.tenor\.com$/.test(u.hostname)) return u.toString()
  const html = (await readBody(await get(u), MAX_PAGE_BYTES)).toString('utf8').replace(/\\u002F/gi, '/')
  const found =
    html.match(/https:\/\/media\d*\.tenor\.com\/[^"'\s<>\\]+?\.mp4/)?.[0] ??
    html.match(/https:\/\/media\d*\.tenor\.com\/[^"'\s<>\\]+?\.gif/)?.[0]
  if (!found) throw new RelayError(404, "Couldn't find the GIF on that Tenor page.")
  return found
}

export async function resolveMedia(u: URL): Promise<string> {
  const id = tweetId(u)
  if (id) return resolveTweet(id)
  if (X_HOSTS.has(u.hostname)) throw new RelayError(400, 'Paste a link to a single post (it has /status/ in it).')
  const gid = giphyId(u)
  if (gid) return `https://media.giphy.com/media/${gid}/giphy.mp4`
  if (/(^|\.)tenor\.com$/.test(u.hostname)) return resolveTenor(u)
  if (/(^|\.)(instagram\.com|tiktok\.com|youtube\.com|youtu\.be)$/.test(u.hostname)) {
    throw new RelayError(400, 'Instagram, TikTok and YouTube block this. Save the video to your phone and upload it.')
  }
  return u.toString() // direct file link
}

// ---------- HTTP handler ----------

export async function handleFetch(req: IncomingMessage, res: ServerResponse) {
  try {
    if (req.method !== 'GET') throw new RelayError(405, 'Method not allowed.')
    // Only serve our own page: browsers mark cross-site requests, so other sites can't hotlink the relay.
    const site = req.headers['sec-fetch-site']
    if (site && site !== 'same-origin' && site !== 'none') throw new RelayError(403, 'Not allowed.')
    const raw = new URL(req.url ?? '', 'http://local').searchParams.get('url')?.trim() ?? ''
    if (!raw || raw.length > 2048) throw new RelayError(400, 'Paste a link first.')
    const mediaUrl = await resolveMedia(checkUrl(raw))
    const upstream = await get(checkUrl(mediaUrl))

    const type = String(upstream.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase()
    if (!MEDIA_TYPES.test(type)) {
      upstream.resume()
      throw new RelayError(415, "That link isn't a video or GIF.")
    }
    if (Number(upstream.headers['content-length'] ?? 0) > MAX_MEDIA_BYTES) {
      upstream.resume()
      throw new RelayError(413, 'That video is over 30 MB. Trim it on your phone and upload it instead.')
    }

    res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' })
    let sent = 0
    upstream.on('data', (c: Buffer) => {
      sent += c.length
      if (sent > MAX_MEDIA_BYTES) {
        upstream.destroy()
        res.destroy()
      }
    })
    upstream.on('error', () => res.destroy())
    upstream.pipe(res)
  } catch (e) {
    const status = e instanceof RelayError ? e.status : 502
    const message = e instanceof RelayError ? e.message : "Couldn't fetch that link. Try again?"
    // Never log the user's URL: status + our own message only.
    console.warn(`[relay] ${status} ${message}`)
    if (!res.headersSent) {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      res.end(JSON.stringify({ error: message }))
    } else res.destroy()
  }
}

export default handleFetch
