import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { build, createLogger, type InlineConfig, type PluginOption } from 'vite'
import squeezeAudio, { type AudioOptions } from '../src/index.ts'
import { playedSeconds } from '../src/m4a.ts'

export const TMP = path.join(import.meta.dirname, '.tmp')

/** Runs ffmpeg for a file that a test needs, or reads what is in one that the plugin made. */
export function ffmpeg(args: string[]): Buffer {
  return execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', ...args], {
    maxBuffer: 1e9,
  })
}

/** Turns a sound into another format. `extra` comes before the output. */
export async function convert(sound: Buffer, extension: string, ...extra: string[]): Promise<Buffer> {
  await mkdir(TMP, { recursive: true })
  const [from, to] = [`${randomUUID()}.wav`, `${randomUUID()}.${extension}`].map((name) =>
    path.join(TMP, name),
  )
  await writeFile(from!, sound)
  ffmpeg(['-i', from!, ...extra, to!])
  return readFile(to!)
}

export interface Decoded {
  channels: Float32Array[]
  rate: number
}

/** Decodes a file like a browser does, with the start and the end that it says. */
export async function decode(sound: Buffer, extension: string): Promise<Decoded> {
  await mkdir(TMP, { recursive: true })
  const file = path.join(TMP, `${randomUUID()}.${extension}`)
  await writeFile(file, sound)
  const wave = ffmpeg(['-i', file, '-c:a', 'pcm_f32le', '-fflags', '+bitexact', '-f', 'wav', 'pipe:1'])
  const count = wave.readUInt16LE(wave.indexOf('fmt ') + 10)
  const data = new Float32Array(new Uint8Array(wave.subarray(wave.indexOf('data') + 8)).buffer)
  const rate = wave.readUInt32LE(wave.indexOf('fmt ') + 12)
  // ffmpeg 8 plays the silence at the end of an M4A file, but browsers stop where the file says.
  const end = extension === 'm4a' ? Math.round((playedSeconds(sound) ?? Infinity) * rate) : undefined
  return {
    rate,
    channels: Array.from({ length: count }, (_, channel) =>
      data.filter((_, i) => i % count === channel).slice(0, end),
    ),
  }
}

export type Files = Record<string, string | Uint8Array>

export async function project(files: Files): Promise<string> {
  const root = path.join(TMP, randomUUID().slice(0, 8))
  for (const [name, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, name)), { recursive: true })
    await writeFile(path.join(root, name), content)
  }
  return root
}

export interface Output {
  dir: string
  files: string[]
  read(match: string | RegExp): Promise<Buffer>
  text(match: string | RegExp): Promise<string>
}

export interface Fixture {
  root: string
  messages: string[]
  build(config?: InlineConfig): Promise<Output>
}

export async function fixture(
  files: Files,
  options: AudioOptions | AudioOptions[] = {},
  plugins: PluginOption[] = [],
): Promise<Fixture> {
  const root = await project({ 'package.json': '{}', ...files })
  const messages: string[] = []
  const logger = createLogger('info')
  logger.info = logger.warn = logger.warnOnce = logger.error = (message) => void messages.push(message)
  return {
    root,
    messages,
    async build(config = {}) {
      const dir = path.join(root, config.build?.outDir ?? 'dist')
      await build({
        root,
        configFile: false,
        cacheDir: path.join(root, 'node_modules/.vite'),
        customLogger: logger,
        logLevel: 'warn',
        ...config,
        plugins: [...plugins, ...[options].flat().map((one) => squeezeAudio(one)), config.plugins],
        build: { outDir: dir, emptyOutDir: true, modulePreload: false, ...config.build },
      })
      const names = (await readdir(dir, { recursive: true })).map((name) => name.replaceAll('\\', '/'))
      const read = async (match: string | RegExp): Promise<Buffer> => {
        const name = names.find((file) => (typeof match === 'string' ? file === match : match.test(file)))
        if (!name) throw new Error(`no output file matches ${match} in ${names.join(', ')}`)
        return readFile(path.join(dir, name))
      }
      return { dir, files: names, read, text: async (match) => (await read(match)).toString() }
    },
  }
}

export const page = (script = '/main.js'): string =>
  `<!doctype html><html lang="en"><head><title>Test</title><script type="module" src="${script}"></script></head><body></body></html>`
