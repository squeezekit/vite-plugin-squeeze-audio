import squeeze3D from '@squeezekit/vite-plugin-squeeze-3d'
import squeezeFonts from '@squeezekit/vite-plugin-squeeze-fonts'
import squeezeImages from '@squeezekit/vite-plugin-squeeze-images'
import { expect, it } from 'vite-plus/test'
import { fixture } from './helpers.ts'
import { music, wav } from './sounds.ts'

it('works together with the other SqueezeKit plugins', async () => {
  const drawing = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><rect width="300" height="200" fill="red"/></svg>`
  const { build, messages } = await fixture(
    {
      'index.html': `<!doctype html><html lang="en"><head><title>Test</title><script type="module" src="/main.js"></script></head><body><audio src="./a.wav"></audio><img src="./red.svg" alt=""></body></html>`,
      'main.js': `import a from './a.wav'\nconsole.log(a, new URL('./b.wav', import.meta.url).href)`,
      'red.svg': drawing,
      'a.wav': wav([music(2), music(2, 1.2)]),
      'b.wav': wav([music(1)]),
    },
    {},
    [squeezeImages(), squeezeFonts(), squeeze3D()],
  )
  const { files, text } = await build()
  expect(
    files
      .filter((name) => /\.(?:wav|webm|m4a)$/.test(name))
      .map((name) => name.replace(/-[\w-]{8}\./, '.'))
      .toSorted(),
  ).toEqual(['assets/a.m4a', 'assets/a.webm', 'assets/b.m4a'])
  expect(await text('index.html')).toMatch(/<audio><source /)
  expect(await text('index.html')).toMatch(/<img src="[^"]+" alt=""/)
  expect(messages.join('\n')).toMatch(/squeeze-audio\] 2 sounds,/)
})
