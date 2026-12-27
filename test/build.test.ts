import { readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { build as viteBuild } from 'vite'
import squeezeAudio from '../src/index.ts'
import { convert, decode, fixture, page, project, type Output } from './helpers.ts'
import { join, music, silence, tone, voice, wav } from './sounds.ts'

let song: Buffer
let mp3: Buffer
let small: Buffer

const MODERN = { build: { target: ['chrome120', 'firefox121', 'safari18', 'ios18'] } }

beforeAll(async () => {
  song = wav([music(3), music(3, 1.2)])
  mp3 = await convert(song, 'mp3', '-b:a', '320k', '-metadata', 'title=Song')
  small = await convert(song, 'mp3', '-b:a', '48k', '-write_id3v2', '0', '-id3v2_version', '0')
})

const sizes = async ({ dir, files }: Output): Promise<Record<string, number>> =>
  Object.fromEntries(
    await Promise.all(
      files
        .filter((name) => /\.\w+$/.test(name))
        .map(async (name) => [name, (await readFile(path.join(dir, name))).length] as const),
    ),
  )

/** The names of sounds in the output, without the part that Vite adds. */
const sounds = ({ files }: Output): string[] =>
  files
    .filter((name) => /\.(?:wav|mp3|webm|m4a|ogg|flac)$/.test(name))
    .map((name) => name.replace(/^assets\/|-[\w-]{8}(?=\.)/g, ''))
    .toSorted()

describe('scripts', () => {
  const files = {
    'index.html': page(),
    'main.js': `import a from './a.wav'\nimport b from './b.wav?url'\nconsole.log(a, b, new URL('./c.wav', import.meta.url).href, import.meta.glob('./more/*.wav', { eager: true, query: '?url' }))`,
  }

  it('get one file that all browsers play', async () => {
    const all = {
      ...files,
      'a.wav': song,
      'b.wav': wav([music(2)]),
      'c.wav': wav([music(1)]),
      'more/d.wav': wav([music(1, 2)]),
    }
    const { build } = await fixture(all)
    expect(sounds(await build())).toEqual(['a.m4a', 'b.m4a', 'c.m4a', 'd.m4a'])
    expect(sounds(await build(MODERN))).toEqual(['a.webm', 'b.webm', 'c.webm', 'd.webm'])
  })

  it('keep a file that would not get much smaller, and small ones', async () => {
    const { build, messages } = await fixture(
      {
        'index.html': page(),
        'main.js': `import a from './a.mp3'\nimport b from './b.wav'\nconsole.log(a, b)`,
        'a.mp3': small,
        'b.wav': wav([tone(0.02)]),
      },
      { report: 'verbose' },
    )
    const output = await build()
    expect(sounds(output)).toEqual(['a.mp3'])
    expect(await output.text(/\.js$/)).toContain('data:audio/wav')
    expect(messages.join()).toContain('skipped a.mp3: a new file would not be much smaller')
  })

  it('also change small sounds when there is more to do', async () => {
    const { build } = await fixture(
      {
        'index.html': page(),
        'main.js': `import a from './a.wav'\nconsole.log(a)`,
        'a.wav': wav([tone(0.02)]),
      },
      { loudness: -16 },
    )
    expect(sounds(await build())).toEqual(['a.m4a'])
  })

  it('get the settings for their sounds', async () => {
    const quiet = join(silence(0.5), tone(1, 0.02), silence(0.5))
    const { build, messages } = await fixture(
      {
        'index.html': page(),
        'main.js': `import a from './fx/a.wav'\nimport b from './b.wav'\nconsole.log(a, b)`,
        'fx/a.wav': wav([quiet, quiet]),
        'b.wav': wav([voice(6), voice(6)]),
      },
      { report: 'verbose', sounds: { 'fx/*': { trim: true, loudness: -20 } } },
    )
    const output = await build()
    const { channels, rate } = await decode(await output.read(/a-.*m4a$/), 'm4a')
    expect(channels[0]!.length / rate).toBeCloseTo(1.055, 2)
    const text = messages.join('\n')
    expect(text).toMatch(
      /fx\/a\.wav {2}.* music in AAC, two channels became one, without silence, \+\d+\.\d dB/,
    )
    expect(text).toMatch(/b\.wav {2}.* speech in AAC, two channels became one/)
  })
})

describe('HTML', () => {
  const html = (body: string): string => page().replace('<body>', `<body>${body}`)

  it('gets Opus, and AAC for older browsers', async () => {
    const { build } = await fixture({
      'index.html': html('<audio controls src="./a.wav" loop>No sound</audio>'),
      'main.js': '',
      'a.wav': song,
    })
    const output = await build()
    expect(await output.text('index.html')).toMatch(
      /<audio controls loop><source src="\/assets\/a-[\w-]{8}\.webm" type="audio\/webm; codecs=opus" \/><source src="\/assets\/a-[\w-]{8}\.m4a" type="audio\/mp4" \/>No sound<\/audio>/,
    )
    expect(sounds(output)).toEqual(['a.m4a', 'a.webm'])
    const modern = await build(MODERN)
    expect(await modern.text('index.html')).toMatch(
      /<audio controls src="\/assets\/a-[\w-]{8}\.webm" loop>No sound<\/audio>/,
    )
    expect(sounds(modern)).toEqual(['a.webm'])
  })

  it('keeps the original for older browsers when AAC would not help', async () => {
    const middle = await convert(song, 'mp3', '-b:a', '160k')
    const { build } = await fixture(
      {
        'index.html': html('<audio src="a.mp3"></audio>'),
        'main.js': '',
        'a.mp3': middle,
      },
      { bitrate: { music: 90 } },
    )
    expect(await (await build()).text('index.html')).toMatch(
      /<audio><source src="\/assets\/a-[\w-]{8}\.webm" type="audio\/webm; codecs=opus" \/><source src="\/assets\/a-[\w-]{8}\.mp3" type="audio\/mpeg" \/><\/audio>/,
    )
  })

  it('works with sources, and starts with the best one', async () => {
    const { build } = await fixture(
      {
        'index.html': html(
          '<audio><source src="a.mp3" type="audio/mpeg"><source src="/b.wav" type="audio/wav"></audio>',
        ),
        'main.js': '',
        'a.mp3': small,
        'public/b.wav': song,
      },
      { public: false },
    )
    expect(await (await build(MODERN)).text('index.html')).toMatch(
      /<audio><source src="\/assets\/b-[\w-]{8}\.webm" type="audio\/webm; codecs=opus" \/><source src="\/assets\/a-[\w-]{8}\.mp3" type="audio\/mpeg"><\/audio>/,
    )
  })

  it.each([
    ['<audio src="https://example.com/a.mp3"></audio>', 'remote URL'],
    ['<audio src="a.mp3?x=1"></audio>', 'has a query that another plugin may handle'],
    [
      '<audio><source src="a.mp3" type="audio/ogg; codecs=opus"><source src="a.mp3"></audio>',
      'its first source is Opus already',
    ],
    ['<audio><source src="a.mp3" media="(min-width: 1px)"></audio>', 'its sources have conditions'],
    ['<audio src="a.mp3" vite-ignore></audio>', undefined],
    ['<audio id="x"></audio>', undefined],
  ])('leaves %s alone', async (markup, reason) => {
    const files = { 'index.html': html(markup), 'main.js': '', 'a.mp3': mp3 }
    const { build, messages } = await fixture(files, { report: 'verbose' })
    const { build: plain } = await fixture(files, [])
    expect(await (await build()).text('index.html')).toBe(await (await plain()).text('index.html'))
    if (reason) expect(messages.join('\n')).toContain(`: ${reason}`)
  })
})

describe('public/', () => {
  const files = async () => ({
    'index.html': page(),
    'main.js': `new Audio('/a.mp3'); new Audio('/b.wav')`,
    'public/a.mp3': mp3,
    'public/b.wav': song,
  })

  it('only loses tags by default', async () => {
    const { build, messages } = await fixture(await files())
    const output = await build()
    const clean = await output.read('a.mp3')
    expect(clean.length).toBeLessThan(mp3.length)
    expect(clean[0]).toBe(0xff)
    expect(await decode(clean, 'mp3')).toEqual(await decode(mp3, 'mp3'))
    expect((await output.read('b.wav')).equals(song)).toBe(true)
    expect(messages.join()).toContain('1 sound in public/ with 529.2 kB stay')
  })

  it('gets AAC when it is asked to, and nothing with false', async () => {
    const { build } = await fixture(await files(), { public: 'encode' })
    const output = await build()
    for (const name of ['a.mp3', 'b.wav'])
      expect((await output.read(name)).toString('latin1', 4, 8)).toBe('ftyp')
    const { build: plain } = await fixture(await files(), { public: false })
    expect((await (await plain()).read('a.mp3')).equals(mp3)).toBe(true)
  })
})

describe('without ffmpeg', () => {
  const files = async () => ({
    'index.html': page().replace('<body>', '<body><audio src="a.mp3"></audio>'),
    'main.js': `import b from './b.wav'\nconsole.log(b)`,
    'a.mp3': mp3,
    'b.wav': song,
  })

  it('still builds, and says how to install it', async () => {
    const { PATH } = process.env
    process.env['PATH'] = '/nothing'
    try {
      const { build, messages } = await fixture(await files())
      const output = await build()
      expect(sounds(output)).toEqual(['a.mp3', 'b.wav'])
      expect((await output.read(/a-.*mp3$/)).length).toBeLessThan(mp3.length)
      expect(messages.join('\n')).toMatch(
        /ffmpeg is missing, so 2 sounds could not get smaller\. Install it with: \w+/,
      )
    } finally {
      process.env['PATH'] = PATH
    }
  })

  it('uses the cache of another computer', async () => {
    const first = await fixture(await files())
    const expected = await sizes(await first.build())
    const { PATH } = process.env
    process.env['PATH'] = '/nothing'
    try {
      const { build, messages } = await fixture(await files(), {
        cacheDir: path.join(first.root, 'node_modules/.cache/squeezekit/audio'),
      })
      expect(await sizes(await build())).toEqual(expected)
      expect(messages.join('\n')).toContain('0 created')
      expect(messages.join('\n')).not.toContain('missing')
    } finally {
      process.env['PATH'] = PATH
    }
  })

  it('stops when the chosen program does not work', async () => {
    const { build } = await fixture(await files(), { ffmpeg: './none/ffmpeg' })
    await expect(build()).rejects.toThrow('"ffmpeg" is "./none/ffmpeg", but that does not work')
  })
})

it('can be used twice', async () => {
  const files = {
    'index.html': page().replace('<body>', '<body><audio src="a.wav"></audio>'),
    'main.js': `import a from './a.wav'\nconsole.log(a)`,
    'a.wav': song,
  }
  const [once, twice] = await Promise.all([fixture(files), fixture(files, [{}, {}])])
  expect(await sizes(await twice.build())).toEqual(await sizes(await once.build()))
})

it('explains a broken file, or keeps it', async () => {
  const files = {
    'index.html': page(),
    'main.js': `import a from './a.wav'\nconsole.log(a)`,
    'a.wav': Buffer.alloc(9000, 'x'),
  }
  await expect((await fixture(files)).build()).rejects.toThrow('Cannot change the sound a.wav: ')
  const { build, messages } = await fixture(files, { onError: 'warn' })
  expect(sounds(await build())).toEqual(['a.wav'])
  expect(messages.join()).toContain('Cannot change the sound a.wav: ')
})

it('works in server builds and libraries', async () => {
  const files = {
    'main.js': `import a from './a.wav'\nexport default a`,
    'a.wav': song,
    'index.html': page(),
  }
  const { build } = await fixture(files)
  const client = await build()
  const name = client.files.find((file) => file.endsWith('.m4a'))!
  const server = await build({ build: { ssr: 'main.js', outDir: 'server' } })
  expect(await server.text(/^main\.m?js$/)).toContain(name)
  expect(sounds(server)).toEqual([])
  const library = await build({ build: { lib: { entry: 'main.js', formats: ['es'] }, outDir: 'lib' } })
  expect(await library.text(/\.m?js$/)).toContain('data:audio/')
})

it('follows changes in watch mode', async () => {
  const root = await project({
    'package.json': '{}',
    'index.html': page().replace('<body>', '<body><audio src="a.wav"></audio>'),
    'main.js': '',
    'a.wav': song,
  })
  const outDir = path.join(root, 'dist')
  const watcher = (await viteBuild({
    root,
    configFile: false,
    logLevel: 'silent',
    plugins: [squeezeAudio({ formats: ['aac'] })],
    build: { outDir, watch: {} },
  })) as unknown as {
    on(event: 'event', listener: (event: { code: string }) => void): void
    close(): Promise<void>
  }
  /** The names of the sound after each build that changed something. */
  const names: string[] = []
  await new Promise<void>((resolve, reject) => {
    const check = async (): Promise<void> => {
      const name = (await readdir(path.join(outDir, 'assets'))).find((file) => file.endsWith('.m4a'))
      // The file system can report the new files of this test late, and Vite then builds twice.
      if (!name || names.includes(name)) return
      names.push(name)
      if (names.length === 1) await writeFile(path.join(root, 'a.wav'), wav([music(1)]))
      else resolve()
    }
    watcher.on('event', ({ code }) => {
      if (code === 'ERROR') reject(new Error('the build failed'))
      if (code === 'END') check().catch(reject)
    })
  })
  await watcher.close()
  expect(names).toHaveLength(2)
})
