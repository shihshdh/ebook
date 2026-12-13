import { createHash } from 'node:crypto'
import { writeFile } from 'node:fs/promises'

const base = 'https://8pr.itch.io/mrrd'
const digest = '938cad9fd4fdfa35e223bc8cf65f3ac75917f096e910829700339a33a32ac2a6'
const cookies = new Map()
let stage = 'purchase page'

async function request(url, page) {
  if (!url.startsWith(base + '/')) throw Error()
  const headers = { cookie: [...cookies.values()].join('; ') }
  const options = { headers, redirect: 'error', signal: AbortSignal.timeout(30000) }
  if (page) {
    const token = page.html.match(/<(?:input|meta)\b(?=[^>]*name="csrf_token")[^>]*(?:value|content)="([^"]+)"/i)?.[1]
    if (!token) throw Error()
    headers.origin = new URL(base).origin
    headers.referer = page.url
    headers['X-Requested-With'] = 'XMLHttpRequest'
    options.method = 'POST'
    options.body = new URLSearchParams({ csrf_token: token })
  }
  const response = await fetch(url, options)
  if (!response.ok) {
    stage += ' HTTP ' + response.status
    throw Error()
  }
  for (const cookie of response.headers.getSetCookie()) {
    cookies.set(cookie.split('=')[0], cookie.split(';')[0])
  }
  return page ? (await response.json()).url : { url, html: await response.text() }
}

async function main() {
  const purchase = await request(base + '/purchase')
  if (!purchase.html.includes('direct_download_btn')) throw Error()
  stage = 'free download button'
  const link = await request(base + '/download_url', purchase)
  stage = 'free downloads page'
  const downloads = await request(link)
  const row = downloads.html.split('<div class="upload">').find(item =>
    item.includes('>Mythic-Rarity Raid Drops.epub</strong>'))
  const id = row?.match(/<a\b(?=[^>]*\bdownload_btn\b)[^>]*data-upload_id="(\d+)"/)?.[1]
  if (!id) throw Error()
  stage = 'EPUB button'
  const params = new URLSearchParams({ source: 'game_download' })
  const key = downloads.html.match(/"key"\s*:\s*"([\w-]+)"/)?.[1]
  if (key) params.set('key', key)
  if (/"show_download_lightbox"\s*:\s*true/.test(downloads.html)) {
    params.set('after_download_lightbox', '1')
    params.set('as_props', '1')
  }
  const file = await request(base + '/file/' + id + '?' + params, downloads)
  stage = 'EPUB transfer'
  if (new URL(file).protocol !== 'https:') throw Error()
  const response = await fetch(file, { signal: AbortSignal.timeout(60000) })
  if (!response.ok) throw Error()
  const bytes = Buffer.from(await response.arrayBuffer())
  stage = 'SHA-256 verification'
  if (createHash('sha256').update(bytes).digest('hex') !== digest) throw Error()
  stage = 'writing verified EPUB'
  await writeFile(process.argv[2], bytes)
  console.log('Verified Mythic-Rarity Raid Drops.epub', bytes.length, digest)
}

if (!process.argv[2]) {
  console.error('Usage: node get-epub.mjs output.epub')
  process.exitCode = 1
} else {
  main().catch(() => {
    // Avoid exposing temporary URLs or session data in CI logs.
    console.error('itch.io download failed at ' + stage)
    process.exitCode = 1
  })
}
