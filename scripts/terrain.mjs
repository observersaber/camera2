// Run with Node 22.18+ to refresh the offline terrain, no API key required.
import { mkdir, writeFile } from 'node:fs/promises'
import { bundledRegions, terrainOrigin } from '../src/elevation.ts'

const dir = new URL('../public/terrain/', import.meta.url)
await mkdir(dir, { recursive: true })
const tasks = []
for (const { zoom, x, y, width, height } of bundledRegions.flat()) {
  for (let i = x; i < x + width; ++i) {
    for (let j = y; j < y + height; ++j) tasks.push([zoom, i, j])
  }
}

const sources = new Set()
let bytes = 0
async function fetchTiles() {
  while (tasks.length) {
    const [zoom, x, y] = tasks.shift()
    const url = `${terrainOrigin}/${zoom}/${x}/${y}.png`
    const response = await fetch(url, { signal: AbortSignal.timeout(30000) })
    if (!response.ok) throw Error(`${response.status} ${url}`)
    const png = Buffer.from(await response.arrayBuffer())
    if (png.toString('ascii', 1, 4) !== 'PNG' ||
        png.readUInt32BE(16) !== 256 || png.readUInt32BE(20) !== 256) {
      throw Error(`Expected a 256px PNG from ${url}`)
    }
    await writeFile(new URL(`${zoom}-${x}-${y}.png`, dir), png)
    bytes += png.length
    for (const source of response.headers.get('x-amz-meta-x-imagery-sources')?.split(',') ?? []) {
      sources.add(source.trim().split('/')[0])
    }
  }
}
await Promise.all(Array.from({ length: 5 }, fetchTiles))
console.log(`${(bytes / 1e6).toFixed(2)} MB, sources: ${[...sources].sort().join(', ')}`)
