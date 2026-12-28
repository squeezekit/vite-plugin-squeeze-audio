import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import react from '@vitejs/plugin-react'
import vue from '@vitejs/plugin-vue'
import type { InlineConfig, PluginOption } from 'vite'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import type { AudioOptions } from '../src/index.ts'
import { decode, fixture, page, type Files, type Fixture } from './helpers.ts'
import { join, music, silence, wav } from './sounds.ts'

const MODERN: InlineConfig = { build: { target: ['chrome120', 'firefox121', 'safari18', 'ios18'] } }
const OPUS = '/assets/a-HASH.webm'
const AAC = '/assets/a-HASH.m4a'

let song: Buffer
beforeAll(() => {
  song = wav([music(2), music(2, 1.2)])
})

interface Framework {
  plugin: () => PluginOption
  /** The component file, and a script that turns it into HTML. */
  files: (body: string, script?: string) => Files
}

const frameworks: Record<'react' | 'vue' | 'svelte', Framework> = {
  react: {
    plugin: () => react(),
    files: (body, script = '') => ({
      'App.jsx': `${script}\nexport default function App({ url = 'x.mp3', list = [] }) { return <main>${body}</main> }`,
      'server.js': `import { createElement } from 'react'\nimport { renderToStaticMarkup } from 'react-dom/server'\nimport App from './App.jsx'\nexport default () => renderToStaticMarkup(createElement(App))`,
      'main.js': `import App from './App.jsx'\nconsole.log(App)`,
    }),
  },
  vue: {
    plugin: () => vue(),
    files: (body, script = '') => ({
      'App.vue': `<script setup>\n${script}\nconst url = 'x.mp3'\n</script>\n<template><main>${body}</main></template>\n<style scoped>main { color: red }</style>`,
      'server.js': `import { createSSRApp } from 'vue'\nimport { renderToString } from 'vue/server-renderer'\nimport App from './App.vue'\nexport default () => renderToString(createSSRApp(App))`,
      'main.js': `import App from './App.vue'\nconsole.log(App)`,
    }),
  },
  svelte: {
    plugin: () => svelte({ configFile: false }),
    files: (body, script = '') => ({
      'App.svelte': `<script>\n${script}\nlet url = 'x.mp3'\n</script>\n<main>${body}</main>`,
      'server.js': `import { render } from 'svelte/server'\nimport App from './App.svelte'\nexport default () => render(App).body`,
      'main.js': `import App from './App.svelte'\nconsole.log(App)`,
    }),
  },
}

interface Rendered extends Fixture {
  /** What the server sends, without hashes and comments. */
  html: string
}

/** Builds for the browser and for the server, checks that both use the same files, and renders. */
async function render(
  name: keyof typeof frameworks,
  body: string,
  {
    script,
    config,
    options,
    files: more,
  }: { script?: string; config?: InlineConfig; options?: AudioOptions; files?: Files } = {},
): Promise<Rendered> {
  const { plugin, files } = frameworks[name]
  const result = await fixture(
    {
      'index.html': page(),
      'package.json': '{"type":"module"}',
      'a.wav': song,
      ...more,
      ...files(body, script),
    },
    { report: 'verbose', ...options },
    [plugin()],
  )
  const client = await result.build(config)
  const server = await result.build({
    ...config,
    build: { ...config?.build, ssr: 'server.js', outDir: 'server' },
  })
  const { default: run } = (await import(pathToFileURL(path.join(server.dir, 'server.js')).href)) as {
    default: () => string | Promise<string>
  }
  const html = await run()
  for (const [, file] of html.matchAll(/"\/(assets\/[^"]+)"/g)) expect(client.files).toContain(file)
  return {
    ...result,
    html: html
      .replace(/<!--.*?-->/g, '')
      .replace(/ data-v-\w+(?:="")?/g, '')
      .replace(/-[\w-]{8}(?=\.\w+")/g, '-HASH')
      .replaceAll('/>', '>')
      .replaceAll('=""', ''),
  }
}

const both = `<source src="${OPUS}" type="audio/webm; codecs=opus"><source src="${AAC}" type="audio/mp4">`

describe.each(['react', 'vue', 'svelte'] as const)('%s', (name) => {
  it('gets sources for a URL', async () => {
    const [body, script] =
      name === 'vue'
        ? ['<audio controls src="./a.wav"></audio>', '']
        : name === 'react'
          ? ['<audio controls src={a} />', `import a from './a.wav'`]
          : ['<audio controls src={a}></audio>', `import a from './a.wav'`]
    const { html } = await render(name, body, { script })
    expect(html).toBe(`<main><audio controls>${both}</audio></main>`)
  })

  it('gets one file when all browsers play it', async () => {
    const [body, script] =
      name === 'vue'
        ? ['<audio src="./a.wav" />', '']
        : ['<audio src={a}></audio>', `import a from './a.wav'`]
    const { html } = await render(name, body, { script, config: MODERN })
    expect(html).toBe(
      name === 'vue'
        ? `<main><audio><source src="${OPUS}" type="audio/webm; codecs=opus"></audio></main>`
        : `<main><audio src="${OPUS}"></audio></main>`,
    )
  })

  it('works with sources', async () => {
    const [body, script] =
      name === 'vue'
        ? ['<audio><source src="./a.wav" type="audio/wav"></audio>', '']
        : ['<audio><source src={a} type="audio/wav" /></audio>', `import a from './a.wav'`]
    const { html } = await render(name, body, { script })
    expect(html).toBe(`<main><audio>${both}</audio></main>`)
  })

  it.each([
    ['loop', true],
    // Code can turn it on, so nothing is cut off.
    [name === 'vue' ? ':loop="url === 1"' : 'loop={url === 1}', true],
    [name === 'vue' ? ':loop="false"' : 'loop={false}', false],
    ['controls', false],
  ])('keeps silence only for an element with a loop: %s', async (attribute, keeps) => {
    const body = `<audio ${attribute} src=${name === 'vue' ? '"./b.wav"' : '{b}'}></audio>`
    const { build } = await render(name, body, {
      script: name === 'vue' ? '' : `import b from './b.wav'`,
      files: { 'b.wav': wav([join(silence(0.3), music(1), silence(0.4))]) },
      options: { trim: true },
    })
    // A script only knows the file, so the import itself can still have a short one.
    const { dir, files } = await build(MODERN)
    const lengths = await Promise.all(
      files
        .filter((file) => file.endsWith('.webm'))
        .map(
          async (file) => (await decode(await readFile(path.join(dir, file)), 'webm')).channels[0]!.length,
        ),
    )
    expect(Math.max(...lengths) / 48_000).toBeCloseTo(keeps ? 1.7 : 1.055, 1)
  })

  it('leaves URLs alone that are only known at runtime', async () => {
    const { html, messages } = await render(
      name,
      name === 'vue' ? '<audio :src="url"></audio>' : '<audio src={url}></audio>',
    )
    expect(html).toBe('<main><audio src="x.mp3"></audio></main>')
    expect(messages.join('\n')).toContain('its URL is only known at runtime')
  })
})

it('does not lose the attributes of a spread in React', async () => {
  const script = `import a from './a.wav'\nconst props = { src: 'y.mp3', loop: true }`
  const after = await render('react', '<audio src={a} {...props} />', { script })
  expect(after.html).toBe('<main><audio src="y.mp3" loop></audio></main>')
  expect(after.messages.join('\n')).toContain('other attributes can replace its URL')
  const before = await render('react', '<audio {...props} src={a} />', { script })
  // The spread has a `src` as well, so the element cannot do without its own.
  expect(before.html).toBe(`<main><audio src="${AAC}" loop></audio></main>`)
})

it('does nothing when code decides about the sources', async () => {
  const { html, messages } = await render(
    'react',
    '<audio>{[a].map((src) => <source key={src} src={src} />)}</audio>',
    {
      script: `import a from './a.wav'`,
    },
  )
  // The import itself still gets a file that all browsers play.
  expect(html).toBe(`<main><audio><source src="${AAC}"></audio></main>`)
  expect(messages.join('\n')).not.toContain('Cannot')
})

it('uses one file for elements and scripts when it can', async () => {
  const { html } = await render('react', '<><audio src={a} /><a href={a}>x</a></>', {
    script: `import a from './a.wav'`,
    config: MODERN,
  })
  expect(html).toBe(`<main><audio src="${OPUS}"></audio><a href="${OPUS}">x</a></main>`)
})

it('works with Nuxt, which copies public/ itself and loads all files of a page early', async () => {
  const { files, plugin } = frameworks.vue
  // Nuxt gives Vite no path for `public/`, and reads the files of a page from the manifest.
  const nuxt = { name: 'nuxt:test' }
  const site = await fixture(
    { ...files('<audio src="/a.wav" controls></audio>'), 'nuxt.config.ts': '', 'public/a.wav': song },
    {},
    [plugin(), nuxt],
  )
  const output = await site.build({
    publicDir: false,
    build: { manifest: true, copyPublicDir: false, rolldownOptions: { input: 'main.js' } },
  })
  expect(output.files.filter((file) => /\.(?:webm|m4a)$/.test(file))).toHaveLength(2)
  const manifest = JSON.parse(await output.text('.vite/manifest.json')) as Record<string, { assets?: [] }>
  expect(manifest['main.js']!.assets ?? []).toEqual([])
})
