import { mkdir, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import vm from 'node:vm'
import squeezeImages from '@squeezekit/vite-plugin-squeeze-images'
import { build as viteBuild, createServer, type ViteDevServer } from 'vite'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import squeezeAudio, { type AudioFormat, type AudioOptions } from '../src/index.ts'
import { planPart } from '../src/parts.ts'
import { GAP, GRID, placeSounds, soundsIn } from '../src/sprite.ts'
import { squeezeSprites } from '../src/tools.ts'
import { TMP, convert, decode, fixture, page, project, type Files, type Output } from './helpers.ts'
import type { SoundSprite } from './types.ts'
import { LAYOUTS, RATE, chord, join, music, noise, ringing, silence, tone, voice, wav } from './sounds.ts'

const SHEET = /effects-[\w-]+\.(?:webm|m4a)$/
const SOUND = /\.(?:wav|mp3|webm|m4a|ogg)$/
const start = {
  'index.html': page(),
  'main.js': `import effects from './effects?sprite'\nglobalThis.effects = effects`,
}
/** Two tones after each other, so that only one place fits. */
const signal = (seconds: number, volume: number, frequency: number, rate = RATE): Buffer =>
  wav(
    [
      join(
        tone(seconds / 2, volume, frequency, rate),
        tone(seconds / 2, volume * 0.7, frequency * 1.37, rate),
        silence(0.02, rate),
      ),
    ],
    rate,
  )
const few: Files = {
  'effects/b.wav': signal(0.3, 0.4, 700),
  'effects/a.wav': signal(0.2, 0.4, 900),
  'effects/ui/click.wav': signal(0.06, 0.4, 1500),
}

const run = (code: string): SoundSprite => {
  const context = vm.createContext({ console, URL })
  vm.runInContext(code, context)
  // Plain objects of this realm.
  return JSON.parse(vm.runInContext('JSON.stringify(effects)', context) as string) as SoundSprite
}
const spriteOf = async (output: Output): Promise<SoundSprite> => run(await output.text(/index-.*\.js$/))

/** How well a sound fits to a place in the sprite, in decibels, and the best place next to it. */
function compare(original: Float32Array, sheet: Float32Array, at: number): { shift: number; snr: number } {
  let best = { shift: 0, snr: -Infinity }
  for (let shift = -40; shift <= 40; shift++) {
    let [energy, error] = [1e-9, 1e-9]
    for (let i = 0; i < original.length; i++) {
      energy += original[i]! ** 2
      error += (original[i]! - (sheet[at + shift + i] ?? 0)) ** 2
    }
    const snr = 10 * Math.log10(energy / error)
    if (snr > best.snr) best = { shift, snr }
  }
  return best
}

const loudest = (samples: Float32Array): number =>
  samples.reduce((max, one) => Math.max(max, Math.abs(one)), 0)

/** Runs something without ffmpeg. */
async function alone<T>(task: () => Promise<T>): Promise<T> {
  const { PATH } = process.env
  process.env['PATH'] = '/nothing'
  try {
    return await task()
  } finally {
    process.env['PATH'] = PATH
  }
}

describe('the places of sounds', () => {
  it('start with whole packets, and have silence between them', () => {
    const even = { frames: 1, even: true }
    const sounds = [{ length: 1 }, { length: 48_001 }, { length: 960, loop: even }, { length: 99_999 }]
    const { starts, end } = placeSounds(sounds)
    for (const [i, from] of starts.entries()) {
      expect(from % GRID).toBe(0)
      const before = i > 0 ? starts[i - 1]! + sounds[i - 1]!.length + GAP : 0
      expect(from).toBeGreaterThanOrEqual(before)
      expect(from - before).toBeLessThan(GRID * 10)
    }
    expect(end - starts.at(-1)!).toBeGreaterThanOrEqual(99_999 + GAP)
  })

  it.each<AudioFormat>(['opus', 'aac'])('leave room for the packets around them in %s', (format) => {
    const job = { format, rate: 48_000, mono: false, part: undefined, gain: 0, bitrate: 64 } as const
    const sounds = Array.from({ length: 200 }, (_, i) => ({
      length: 1 + ((i * 7919) % 5000),
      loop: i % 3 === 0 ? { frames: 1, even: i % 2 === 0 } : undefined,
    }))
    const { starts } = placeSounds(sounds)
    let used = 0
    for (const [i, from] of starts.entries()) {
      const plan = planPart(format, { ...sounds[i]!, job, start: from })
      expect(plan.first).toBeGreaterThanOrEqual(used)
      expect(Number.isInteger(plan.first)).toBe(true)
      used = plan.first + plan.count
    }
  })
})

it('finds the sounds of a folder by their names, and not by the order of the file system', async () => {
  const names = [
    'b.wav',
    'B.wav2',
    'ui/z.mp3',
    'ui/deep/a.flac',
    'a.wav',
    '._a.wav',
    '.git/x.wav',
    'notes.txt',
  ]
  // The same letter in two forms.
  const root = await project(Object.fromEntries([...names, 'cafe\u0301.ogg'].map((name) => [name, 'x'])))
  await mkdir(path.join(root, 'empty/more'), { recursive: true })
  await symlink('/nothing/there.wav', path.join(root, 'lost.wav'))
  await symlink(path.join(root, 'a.wav'), path.join(root, 'c.wav'))
  const sounds = await soundsIn(root, /\.(?:wav|mp3|flac|ogg)$/)
  expect(sounds.map(({ name }) => name)).toEqual(['a', 'b', 'c', 'caf\u00e9', 'ui/deep/a', 'ui/z'])
  expect(path.relative(root, sounds[4]!.file)).toBe(path.join('ui', 'deep', 'a.flac'))
})

describe('?sprite', () => {
  it('gives numbers for Howler, Phaser and Web Audio', async () => {
    const { build, messages } = await fixture({ ...start, ...few }, { report: 'verbose' })
    const output = await build()
    const { src, format, sprite, spritemap } = await spriteOf(output)
    expect(output.files.filter((name) => SOUND.test(name))).toEqual([src[0]!.slice(1)])
    expect(src).toEqual([expect.stringMatching(/^\/assets\/effects-[\w-]+\.m4a$/)])
    expect(format).toEqual(['m4a'])
    expect(sprite).toEqual({ a: [80, 220], b: [560, 320], 'ui/click': [1140, 80] })
    expect(spritemap).toEqual({
      a: { start: 0.08, end: 0.3, loop: false },
      b: { start: 0.56, end: 0.88, loop: false },
      'ui/click': { start: 1.14, end: 1.22, loop: false },
    })
    expect(messages.join('\n')).toMatch(
      /1 sprite, [\d.]+ kB -> [\d.]+ kB \(-\d+%\), 1 created, 0 from cache\n {2}effects {2}.*, 3 sounds in one file in AAC, [\d.]+ kB of memory when decoded$/,
    )
  })

  it.each([
    ['AAC', undefined, 24],
    ['Opus', ['chrome120', 'safari18'], 17],
  ])(
    'has each sound exactly where it says, in %s',
    async (_, target, least) => {
      const files: Record<string, Buffer> = {
        'mono.wav': signal(0.31, 0.4, 700),
        'quiet.wav': signal(0.3, 0.004, 500),
        'loud.wav': signal(0.3, 0.98, 300),
        'low.wav': signal(0.4, 0.4, 400, 11_025),
        'high.wav': signal(0.4, 0.4, 600, 96_000),
        'stereo.wav': wav([join(music(0.5), silence(0.02)), join(music(0.5, 1.2), silence(0.02))]),
        'tiny.wav': signal(0.01, 0.4, 3000),
        'zero.wav': wav([join(silence(0.1), tone(0.1), silence(0.1))]),
        'hum.wav': wav([chord(RATE + 37, [220, 277, 330])]),
        'beat.wav': wav([ringing(RATE)]),
        'old.mp3': await convert(signal(0.5, 0.4, 800), 'mp3', '-b:a', '256k'),
      }
      const { build } = await fixture({
        ...start,
        ...Object.fromEntries(Object.entries(files).map(([name, data]) => [`effects/${name}`, data])),
      })
      const output = await build(target && { build: { target } })
      const { format, spritemap } = await spriteOf(output)
      const sheet = await decode(await output.read(SHEET), format[0]!)
      expect(sheet.channels).toHaveLength(2)
      expect(sheet.rate).toBe(48_000)
      const names = Object.keys(files).map((name) => path.parse(name).name)
      expect(Object.keys(spritemap)).toEqual(names.toSorted())
      for (const [name, data] of Object.entries(files)) {
        const same = await convert(data, 'wav', '-ar', '48000')
        const { channels } = await decode(same, 'wav')
        const place = spritemap[path.parse(name).name]!
        const from = Math.round(place.start * 48_000)
        const to = Math.round(place.end * 48_000)
        expect(Math.abs(to - from - channels[0]!.length)).toBeLessThanOrEqual(48)
        for (const side of [0, 1]) {
          const { shift, snr } = compare(channels[side] ?? channels[0]!, sheet.channels[side]!, from)
          expect([name, shift, snr > least]).toEqual([name, 0, true])
          // An element can stop too late, and must not play the next sound then.
          const silent = sheet.channels[side]!.subarray(to + 3000, to + GAP - 100)
          expect([name, loudest(silent) < loudest(channels[0]!) / 100]).toEqual([name, true])
        }
      }
    },
    60_000,
  )

  it.each([
    ['AAC', undefined],
    ['Opus', ['chrome120', 'safari18']],
  ])('repeats loops without a gap in %s', async (_, target) => {
    const frames = 40_123
    const loop = chord(frames, [131, 330, 523, 1568, 4186], 48_000)
    const { build } = await fixture(
      {
        ...start,
        'effects/a.wav': signal(0.2, 0.9, 900),
        'effects/hum.wav': wav([loop], 48_000),
        'effects/rain.wav': wav([noise(0.9, 48_000)], 48_000),
        'effects/z.wav': signal(0.2, 0.9, 900),
      },
      { sounds: { '**/hum.wav': { loop: true } } },
    )
    const output = await build(target && { build: { target } })
    const { format, sprite, spritemap } = await spriteOf(output)
    // Nobody wants an effect to repeat forever because it sounds like a loop.
    expect(Object.entries(spritemap).map(([name, place]) => [name, place.loop])).toEqual([
      ['a', false],
      ['hum', true],
      ['rain', false],
      ['z', false],
    ])
    expect(sprite['hum']).toEqual([expect.any(Number), frames / 48, true])
    expect(sprite['rain']).toHaveLength(2)
    const [samples] = (await decode(await output.read(SHEET), format[0]!)).channels
    const at = Math.round(spritemap['hum']!.start * 48_000)
    const error = (from: number): number => {
      let sum = 0
      for (let i = from; i < from + 480; i++) {
        sum += (loop[(i + frames) % frames]! - samples![at + ((i + frames) % frames)]!) ** 2
      }
      return 10 * Math.log10(sum / 480 + 1e-12)
    }
    const middle = Array.from({ length: 70 }, (__, i) => error(4800 + i * 400)).toSorted((a, b) => a - b)
    expect(Math.max(error(-480), error(-240), error(0)) - middle[66]!).toBeLessThan(6)
    // Players that mix two samples need the right one after the end.
    for (const i of [0, 1, 2]) expect(samples![at + frames + i]).toBeCloseTo(loop[i]!, 1)
  })

  it('uses the settings of each sound', async () => {
    const files = {
      ...start,
      'effects/a.wav': signal(0.3, 0.1, 700),
      'effects/b.wav': signal(0.3, 0.1, 700),
      'effects/c.wav': wav([join(silence(0.5), tone(0.3), silence(0.5))]),
      'effects/d.wav': wav([voice(3)]),
    }
    const sounds = { '**/b.wav': { loudness: -14 }, '**/c.wav': { trim: true } }
    const { build } = await fixture(files, { sounds })
    const output = await build()
    const { sprite } = await spriteOf(output)
    const [samples] = (await decode(await output.read(SHEET), 'm4a')).channels
    const part = (name: string): Float32Array => {
      const [offset, duration] = sprite[name]!
      return samples!.slice(offset * 48, (offset + duration) * 48)
    }
    expect(loudest(part('b'))).toBeGreaterThan(loudest(part('a')) * 2)
    expect(sprite['c']![1]).toBe(355)
    const { build: smaller } = await fixture(files, { sounds: { ...sounds, '**/d.wav': { bitrate: 24 } } })
    const { length } = await (await smaller()).read(SHEET)
    expect(length).toBeLessThan((await output.read(SHEET)).length * 0.8)
  })

  it('has the same bytes in every folder, and one name for each content', async () => {
    const [one, two] = await Promise.all([
      fixture({ ...start, ...few }),
      fixture({ ...start, ...Object.fromEntries(Object.entries(few).toReversed()) }, { concurrency: 1 }),
    ])
    const [first, second] = [await one.build(), await two.build()]
    expect(await second.text(/index-.*js$/)).toBe(await first.text(/index-.*js$/))
    expect((await second.read(SHEET)).equals(await first.read(SHEET))).toBe(true)
    // The names of the sounds are not in the file, only their order.
    await rename(path.join(two.root, 'effects/a.wav'), path.join(two.root, 'effects/ab.wav'))
    const third = await two.build()
    expect((await third.read(SHEET)).equals(await first.read(SHEET))).toBe(true)
    expect(Object.keys((await spriteOf(third)).sprite)).toEqual(['ab', 'b', 'ui/click'])
    expect(two.messages.join('\n')).toContain('0 created, 1 from cache')
  })

  it('takes the best file when names only differ in the extension', async () => {
    const wave = signal(0.4, 0.4, 700)
    const { build, messages } = await fixture(
      {
        ...start,
        'effects/a.mp3': await convert(wave, 'mp3', '-b:a', '320k'),
        'effects/a.ogg': await convert(wave, 'ogg', '-c:a', 'libopus'),
        'effects/a.wav': wave,
        'effects/b.mp3': await convert(wave, 'mp3', '-b:a', '64k'),
        'effects/b.ogg': await convert(wave, 'ogg', '-c:a', 'libopus', '-b:a', '256k'),
      },
      { report: 'verbose' },
    )
    expect(Object.keys((await spriteOf(await build())).sprite)).toEqual(['a', 'b'])
    const text = messages.join('\n')
    for (const name of ['a.mp3', 'a.ogg', 'b.mp3']) {
      expect(text).toContain(`skipped effects/${name}: another file with the same name is in the sprite`)
    }
  })

  it('leaves out what the options exclude, and says when nothing is left', async () => {
    const { build, messages } = await fixture(
      { ...start, ...few },
      { exclude: '**/ui/**', report: 'verbose' },
    )
    expect(Object.keys((await spriteOf(await build())).sprite)).toEqual(['a', 'b'])
    expect(messages.join('\n')).toContain('skipped effects/ui/click.wav: "include" or "exclude" keep it out')

    const none = await fixture({ ...start, ...few }, { include: '**/music/**' })
    const output = await none.build()
    expect(await spriteOf(output)).toEqual({ src: [], format: [], sprite: {}, spritemap: {} })
    expect(none.messages.join('\n')).toContain(
      'The sound sprite effects is empty, because "include" and "exclude" allow none of its sounds.',
    )
  })

  it('is empty for an empty folder', async () => {
    const { build, messages } = await fixture({ ...start, 'effects/.gitkeep': '' })
    expect((await spriteOf(await build())).src).toEqual([])
    expect(messages.join('\n')).toContain(
      'The sound sprite effects is empty, because the folder has no sounds.',
    )
  })

  it('explains a sound that does not work, or leaves it out', async () => {
    const files = { ...start, ...few, 'effects/broken.wav': Buffer.alloc(9000, 'x') }
    const message = 'Cannot put the sound effects/broken.wav into a sprite: '
    await expect((await fixture(files)).build()).rejects.toThrow(message)
    const { build, messages } = await fixture(files, { onError: 'warn' })
    expect(Object.keys((await spriteOf(await build())).sprite)).toEqual(['a', 'b', 'ui/click'])
    expect(messages.join('\n')).toContain(message)

    const parts = [0, 1, 2, 3, 4, 5].map((phase) => music(0.5, phase))
    const surround = { ...start, 'effects/a.wav': wav(parts, RATE, LAYOUTS['5.1']) }
    expect(Object.keys((await spriteOf(await (await fixture(surround)).build())).sprite)).toEqual(['a'])
    const unclear = await fixture({ ...start, 'effects/a.wav': wav(parts) })
    await expect(unclear.build()).rejects.toThrow('it is not clear for which speakers')
  })

  it('warns about music', async () => {
    const { build, messages } = await fixture({ ...start, ...few, 'effects/theme.wav': wav([music(31)]) })
    expect(Object.keys((await spriteOf(await build())).sprite)).toContain('theme')
    expect(messages.join('\n')).toMatch(/effects\/theme\.wav takes 31 seconds, .* Import music alone/)
    expect(messages.join('\n')).not.toContain('a.wav takes')
  })

  it('works in server builds and libraries', async () => {
    const files = { ...start, ...few, 'entry.js': `export { default } from './effects?sprite'` }
    const { build } = await fixture(files)
    const { src } = await spriteOf(await build())
    const server = await build({ build: { ssr: 'entry.js', outDir: 'server' } })
    expect(await server.text(/^entry\.m?js$/)).toContain(src[0])
    expect(server.files.filter((name) => SOUND.test(name))).toEqual([])
    const library = await build({ build: { lib: { entry: 'entry.js', formats: ['es'] }, outDir: 'lib' } })
    expect(await library.text(/\.m?js$/)).toContain('data:audio/mp4;base64,')
  })

  it('finds folders with an alias and from the root', async () => {
    const { root, build } = await fixture({
      ...start,
      'main.js': `import a from '@/effects?sprite'\nimport b from '/src/effects?sprite'\nglobalThis.effects = [a, b]`,
      ...Object.fromEntries(Object.entries(few).map(([name, data]) => [`src/${name}`, data])),
    })
    const output = await build({ resolve: { alias: { '@': path.join(root, 'src') } } })
    const [a, b] = (await spriteOf(output)) as unknown as SoundSprite[]
    expect(Object.keys(a!.sprite)).toHaveLength(3)
    expect(b).toEqual(a)
  })

  it('lets other plugins use the same query', async () => {
    const other = {
      name: 'other',
      load: (id: string) => (path.basename(id) === 'icons?sprite' ? 'export default "icons"' : undefined),
      resolveId: (id: string, importer?: string) =>
        id === './icons?sprite' ? path.join(path.dirname(importer!), 'icons?sprite') : undefined,
    }
    const { build } = await fixture(
      {
        ...start,
        'main.js': `import icons from './icons?sprite'\nconsole.log(icons)`,
        'icons/a.svg': '<svg/>',
      },
      {},
      [],
    )
    const output = await build({ plugins: [other] })
    expect(await output.text(/index-.*js$/)).toMatch(/[`"']icons[`"']/)
  })

  it('works when the plugin is used twice, or is turned off, and next to others', async () => {
    const expected = await spriteOf(await (await fixture({ ...start, ...few })).build())
    const twice = await fixture({ ...start, ...few }, [{}, {}])
    expect(await spriteOf(await twice.build())).toEqual(expected)
    // The first one that may change a sound of the folder does it.
    const split = await fixture({ ...start, ...few }, [
      { include: '**/music/**' },
      { include: '**/effects/**' },
    ])
    expect(await spriteOf(await split.build())).toEqual(expected)
    const others = await fixture({ ...start, ...few }, {}, [squeezeImages()])
    expect(await spriteOf(await others.build())).toEqual(expected)

    process.env['SQUEEZEKIT_AUDIO_DISABLE'] = '1'
    try {
      const off = await fixture({ ...start, ...few })
      expect(await spriteOf(await off.build())).toEqual(expected)
    } finally {
      delete process.env['SQUEEZEKIT_AUDIO_DISABLE']
    }
  })

  it('works alone, and leaves sprites to the plugin with the options of the user', async () => {
    const files = {
      ...start,
      ...few,
      'main.js': `${start['main.js']}\nimport click from './effects/a.wav?no-inline'\nconsole.log(click)`,
    }
    const alone = await (await fixture(files, [], [squeezeSprites()])).build()
    const all = await (await fixture(files)).build()
    expect((await alone.read(/a-[\w-]+\.wav$/)).equals(few['effects/a.wav'] as Buffer)).toBe(true)
    expect(await alone.read(SHEET)).toEqual(await all.read(SHEET))
    for (const plugins of [[squeezeSprites()], []]) {
      const formats = { formats: ['opus'] as AudioFormat[] }
      const both = await fixture(files, plugins.length > 0 ? formats : [], plugins)
      const last = plugins.length > 0 ? [] : [squeezeAudio(formats), squeezeSprites()]
      expect((await spriteOf(await both.build({ plugins: last }))).format).toEqual(['webm'])
    }
  })
})

describe('without ffmpeg', () => {
  it('lets the browser put the sounds together', async () => {
    const { build, messages } = await fixture({ ...start, ...few })
    const output = await alone(() => build())
    expect(output.files.filter((name) => SOUND.test(name))).toHaveLength(3)
    expect(messages.join('\n')).toMatch(
      /ffmpeg is missing, so 3 sounds could not get smaller, and browsers have to create 1 sprite themselves\. Install it with: \w+/,
    )
    const code = await output.text(/index-.*js$/)
    expect(code).toContain('OfflineAudioContext')

    /** As much of a browser as this needs. Files have one sample for each byte. */
    class FakeContext {
      destination = {}
      readonly sound: { numberOfChannels: number; length: number; getChannelData: () => Float32Array }
      constructor(channels: number, length: number) {
        const data = new Float32Array(length)
        this.sound = { numberOfChannels: channels, length, getChannelData: () => data }
      }
      decodeAudioData = async (data: ArrayBuffer): Promise<unknown> => {
        if (data.byteLength === 0) throw new Error('empty')
        return new FakeContext(1, data.byteLength).sound
      }
      createBufferSource = (): unknown => ({ connect() {}, start: (at: number) => started.push(at) })
      startRendering = async (): Promise<unknown> => this.sound
    }
    const started: number[] = []
    const files: Blob[] = []
    const context = vm.createContext({
      console: { error: () => {} },
      OfflineAudioContext: FakeContext,
      Blob,
      URL: { createObjectURL: (file: Blob) => `blob:${files.push(file)}` },
      fetch: async (url: string) => ({
        arrayBuffer: async () => new ArrayBuffer(url.includes('/b-') ? 0 : 960),
      }),
    })
    await vm.runInContext(`(async () => { ${code} })()`, context)
    const effects = JSON.parse(vm.runInContext('JSON.stringify(effects)', context) as string) as SoundSprite
    // The broken one is missing, and the others still work.
    expect(effects).toEqual({
      src: ['blob:1'],
      format: ['wav'],
      sprite: { a: [0, 20], 'ui/click': [280, 20] },
      spritemap: {
        a: { start: 0, end: 0.02, loop: false },
        'ui/click': { start: 0.28, end: 0.3, loop: false },
      },
    })
    expect(started).toEqual([0, 0.28])
    const wave = Buffer.from(await files[0]!.arrayBuffer())
    expect(wave.length).toBe(44 + wave.readUInt32LE(40))
    expect((await decode(wave, 'wav')).rate).toBe(48_000)
  })

  it('gives servers an empty sprite, because they cannot decode sounds', async () => {
    const { build } = await fixture({ ...few, 'entry.js': `export { default } from './effects?sprite'` })
    const output = await alone(() => build({ build: { ssr: 'entry.js' } }))
    expect(await output.text(/^entry\.m?js$/)).not.toContain('OfflineAudioContext(')
  })

  it('uses the cache of another computer', async () => {
    const first = await fixture({ ...start, ...few })
    const expected = await spriteOf(await first.build())
    const cacheDir = path.join(first.root, 'node_modules/.cache/squeezekit/audio')
    const { build, messages } = await fixture({ ...start, ...few }, { cacheDir })
    expect(await spriteOf(await alone(() => build()))).toEqual(expected)
    expect(messages.join('\n')).not.toContain('missing')
  })
})

describe('in dev', () => {
  let server: ViteDevServer | undefined
  afterEach(async () => {
    await server?.close()
    server = undefined
  })

  const serve = async (root: string, options: AudioOptions = {}): Promise<ViteDevServer> => {
    server = await createServer({
      root,
      configFile: false,
      logLevel: 'silent',
      cacheDir: path.join(root, 'node_modules/.vite'),
      server: { port: 0, host: '127.0.0.1' },
      plugins: [squeezeAudio(options)],
    })
    return server.listen()
  }
  /** Runs the modules on the server, as a browser would do it. */
  const load = async (): Promise<SoundSprite> => {
    const { default: effects } = await server!.ssrLoadModule('/entry.js')
    return JSON.parse(JSON.stringify(effects)) as SoundSprite
  }
  const files = { 'package.json': '{}', ...few, 'entry.js': `export { default } from './effects?sprite'` }

  it('works, also with a cache in another place, and can be read in parts', async () => {
    const root = await project(files)
    await serve(root, { cacheDir: path.join(TMP, `cache-${path.basename(root)}`) })
    const { src, sprite } = await load()
    expect(Object.keys(sprite)).toEqual(['a', 'b', 'ui/click'])
    const { port } = server!.httpServer!.address() as { port: number }
    const url = new URL(src[0]!, `http://127.0.0.1:${port}`)
    const whole = await fetch(url)
    expect(whole.status).toBe(200)
    const data = Buffer.from(await whole.arrayBuffer())
    expect((await decode(data, 'm4a')).rate).toBe(48_000)
    // Elements ask for the part that they play.
    const part = await fetch(url, { headers: { range: 'bytes=0-9' } })
    expect([part.status, (await part.arrayBuffer()).byteLength]).toEqual([206, 10])
    // What a browser gets for the import.
    const code = await fetch(`http://127.0.0.1:${port}/effects?sprite`)
    expect(await code.text()).toContain('"ui/click"')
  })

  it.each([
    ['', 'effects'],
    [' outside of the root', '../shared/effects'],
  ])('follows sounds that change, come and go%s', async (_, folder) => {
    const all = Object.entries(files).map(([name, data]) => [
      name.replace(/^effects/, 'shared/effects'),
      data,
    ])
    const inside = folder === 'effects'
    const entry = `export { default } from '${inside ? './effects' : folder}?sprite'`
    const top = await project(inside ? files : { ...Object.fromEntries(all), 'app/entry.js': entry })
    const root = inside ? top : path.join(top, 'app')
    await serve(root)
    const before = await load()
    const changed = async (test: (next: SoundSprite) => boolean): Promise<SoundSprite> => {
      for (let i = 0; i < 100; i++) {
        const next = await load()
        if (test(next)) return next
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
      throw new Error('the sprite did not change')
    }
    const file = (name: string): string => path.join(root, folder, name)
    await writeFile(file('new.wav'), signal(0.1, 0.4, 800))
    const added = await changed(({ sprite }) => 'new' in sprite)
    expect(added.src).not.toEqual(before.src)
    await writeFile(file('new.wav'), signal(0.4, 0.4, 800))
    await changed(({ sprite }) => sprite['new']?.[1] === 420)
    await rm(file('new.wav'))
    expect(await changed(({ sprite }) => !('new' in sprite))).toEqual(before)
    await mkdir(file('more'))
    await writeFile(file('more/deep.wav'), signal(0.1, 0.4, 800))
    await changed(({ sprite }) => 'more/deep' in sprite)
  })
})

it('follows sounds in watch mode', async () => {
  // Only the folder inside has a sound, so nothing but the plugin knows about the one above it.
  const click = { 'effects/ui/click.wav': few['effects/ui/click.wav']! }
  const root = await project({ 'package.json': '{}', ...start, ...click })
  const outDir = path.join(root, 'dist')
  const watcher = (await viteBuild({
    root,
    configFile: false,
    logLevel: 'silent',
    plugins: [squeezeAudio()],
    build: { outDir, watch: {}, modulePreload: false },
  })) as unknown as {
    on(event: 'event', listener: (event: { code: string }) => void): void
    close(): Promise<void>
  }
  const names = async (): Promise<string> => {
    const file = (await readdir(path.join(outDir, 'assets'))).find((name) => name.endsWith('.js'))!
    return Object.keys(run(await readFile(path.join(outDir, 'assets', file), 'utf8')).sprite).join()
  }
  const steps = [
    ['ui/click', () => writeFile(path.join(root, 'effects/new.wav'), signal(0.1, 0.4, 800))],
    ['new,ui/click', () => rm(path.join(root, 'effects/ui/click.wav'))],
    ['new', undefined],
  ] as const
  let step = 0
  await new Promise<void>((resolve, reject) => {
    const check = async (): Promise<void> => {
      const [expected, next] = steps[step]!
      // The file system can report the new files of this test late, and Vite then builds twice.
      if ((await names()) !== expected) return
      step++
      if (next) await next()
      else resolve()
    }
    watcher.on('event', ({ code }) => {
      if (code === 'ERROR') reject(new Error('the build failed'))
      if (code === 'END') check().catch(reject)
    })
  })
  await watcher.close()
  expect(step).toBe(3)
})
