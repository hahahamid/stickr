import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkUrl, giphyId, isPublicIp, pickMp4, resolveMedia, tweetId } from '../api/fetch.ts'

test('isPublicIp blocks private, loopback, link-local and metadata ranges', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.5', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1']) {
    assert.equal(isPublicIp(ip), false, ip)
  }
  for (const ip of ['104.244.42.1', '151.101.1.1', '2606:4700::1111']) assert.equal(isPublicIp(ip), true, ip)
})

test('checkUrl allows only plain https', () => {
  assert.equal(checkUrl('https://x.com/a').hostname, 'x.com')
  for (const bad of ['http://x.com/a', 'file:///etc/passwd', 'https://u:p@x.com/', 'https://x.com:8080/', 'nope', 'https://169.254.169.254/latest', 'https://127.0.0.1/a.mp4', 'https://[::1]/a']) {
    assert.throws(() => checkUrl(bad), bad)
  }
})

test('tweetId reads status ids from X and fixer domains', () => {
  assert.equal(tweetId(new URL('https://x.com/someone/status/1790000000000000000?s=20')), '1790000000000000000')
  assert.equal(tweetId(new URL('https://fxtwitter.com/a/status/123456789')), '123456789')
  assert.equal(tweetId(new URL('https://x.com/someone')), null)
  assert.equal(tweetId(new URL('https://evil.com/a/status/123456789')), null)
})

test('giphyId handles page, media and embed links', () => {
  assert.equal(giphyId(new URL('https://giphy.com/gifs/cat-dance-abc123XYZ')), 'abc123XYZ')
  assert.equal(giphyId(new URL('https://media.giphy.com/media/abc123XYZ/giphy.gif')), 'abc123XYZ')
  assert.equal(giphyId(new URL('https://giphy.com/embed/abc123XYZ')), 'abc123XYZ')
})

test('pickMp4 takes the best rendition at or under 2.5 Mbps', () => {
  const url = pickMp4([
    { content_type: 'application/x-mpegURL', url: 'https://v/a.m3u8' },
    { content_type: 'video/mp4', bitrate: 256000, url: 'https://v/low.mp4' },
    { content_type: 'video/mp4', bitrate: 2176000, url: 'https://v/mid.mp4' },
    { content_type: 'video/mp4', bitrate: 10368000, url: 'https://v/high.mp4' },
  ])
  assert.equal(url, 'https://v/mid.mp4')
})

test('resolveMedia rejects blocked platforms and profile links with a helpful error', async () => {
  await assert.rejects(resolveMedia(new URL('https://www.instagram.com/reel/abc/')), /Instagram/)
  await assert.rejects(resolveMedia(new URL('https://x.com/someone')), /status/)
})
