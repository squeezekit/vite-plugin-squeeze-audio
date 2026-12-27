// Writes a page to hear the difference between originals and new files:
// `node playground/listen.mjs song.wav voice.mp3 …`. The page is `playground/dist/listen.html`.
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { findFfmpeg } from '@squeezekit/core/ffmpeg'
import { analyze } from '../src/analyze.ts'
import { planJob } from '../src/context.ts'
import { FORMATS, encode } from '../src/encode.ts'
import { resolveOptions } from '../src/options.ts'

/** Longer sounds are cut, or the page gets too large. */
const SECONDS = 15
const root = import.meta.dirname
const dist = path.join(root, 'dist')
await mkdir(dist, { recursive: true })
const dir = await mkdtemp(path.join(dist, 'listen-'))
const ffmpeg = await findFfmpeg({ root })
if (!ffmpeg) throw new Error('ffmpeg is missing')
const settings = { kind: undefined, ...resolveOptions({ mono: 'effects' }, {}) }

const sounds = await Promise.all(
  process.argv.slice(2).map(async (argument, i) => {
    // `name=file` gives a sound another name.
    const [, name = path.parse(argument).name, file] = /^(?:([^=]+)=)?(.+)$/.exec(argument)
    const original = path.join(dir, `${i}.wav`)
    await ffmpeg.run([
      '-i',
      `file:${path.resolve(file)}`,
      '-t',
      String(SECONDS),
      '-c:a',
      'pcm_s16le',
      original,
    ])
    const analysis = await analyze(ffmpeg, original)
    const versions = [{ title: 'Original', type: 'audio/wav', data: await readFile(original), about: '' }]
    for (const [format, title] of [
      ['opus', 'Opus'],
      ['aac', 'AAC'],
    ]) {
      const { job, kind } = planJob(analysis, settings, format)
      const layout = analysis.channels === 1 || job.mono ? 'mono' : 'stereo'
      const about = `${kind}, ${layout}, ${Math.round(job.bitrate)} kbit/s`
      versions.push({ title, type: FORMATS[format].type, data: await encode(ffmpeg, original, job), about })
    }
    return { name, versions }
  }),
)
await rm(dir, { recursive: true })

const data = sounds.map(({ name, versions }) => ({
  name,
  versions: versions.map(({ data: bytes, ...rest }) => ({
    ...rest,
    size: bytes.length,
    data: bytes.toString('base64'),
  })),
}))
const page = await readFile(path.join(root, 'listen.html'), 'utf8')
const target = path.join(dist, 'listen.html')
// In a script, `</script>` would end it. Base64 has no `<`, and names could have one.
await writeFile(
  target,
  page.replace('[/* sounds */]', () => JSON.stringify(data).replaceAll('<', '\\u003c')),
)
for (const { name, versions } of data) {
  console.log(name, versions.map(({ title, size, about }) => `${title} ${size} ${about}`).join(' | '))
}
console.log(target)
