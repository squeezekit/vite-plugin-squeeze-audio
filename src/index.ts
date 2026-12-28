import { readFile } from 'node:fs/promises'
import {
  fail,
  originOf,
  publicFiles,
  resolveReplaced,
  stopPrefetching,
  transformReplaced,
  withPublicDir,
  type AssetReplacer,
} from '@squeezekit/core'
import { COMPONENT, changeComponent, changeHtml, compilerLoader } from '@squeezekit/core/markup'
import { parseSync, type Plugin, type ResolvedConfig, type Rolldown } from 'vite'
import { SOUND_FILE, createContext, type Context } from './context.ts'
import { audioChanger } from './markup.ts'
import { NAME, resolveOptions, type AudioOptions } from './options.ts'
import { spritePlugin } from './sprite-plugin.ts'

export type {
  AudioFormat,
  AudioOptions,
  BitrateOptions,
  LoopMode,
  MonoMode,
  SoundEdits,
  SoundKind,
  SoundSettings,
} from './options.ts'

const SOUND_ID = /\.(?:wav|aiff?|flac|mp3|m4a|aac|ogg|oga|opus|weba)(?:$|\?)/i
/** Files in the cache, by the short name that is the same on every computer. */
const SHORT_ID = /^\.\/[\da-f]{16}\/[^/]+$/
/** What the plugin looks for in markup. */
const TYPES = { pattern: SOUND_FILE, name: 'sound' }
const ELEMENTS = ['audio']

/**
 * Makes sounds and music smaller at build time. Works with the URLs you already use: `<audio>`
 * and `<source>` elements, imports, `import.meta.glob`, `new URL(…, import.meta.url)` and files
 * in `public/`. `import effects from './effects?sprite'` puts all sounds of a folder into one
 * file, also in dev. Nothing else changes there.
 *
 * @example
 * import { defineConfig } from 'vite'
 * import squeezeAudio from '@squeezekit/vite-plugin-squeeze-audio'
 *
 * export default defineConfig({
 *   plugins: [squeezeAudio()],
 * })
 */
export function squeezeAudio(options: AudioOptions = {}): Plugin[] {
  const resolved = resolveOptions(options)
  let config: ResolvedConfig
  let context: Context
  let compiler: (name: string) => Promise<unknown>
  /** Sounds in HTML files, so that `vite build --watch` notices when they change. */
  const inHtml = new Set<string>()

  const isServer = (hook: Rolldown.PluginContext): boolean => hook.environment.config.consumer === 'server'

  const replacer = (hook: Rolldown.PluginContext): AssetReplacer => ({
    pattern: SOUND_FILE,
    config,
    inlines: (file) => context.inlines(file),
    async replace(file) {
      const sound = await context.squeeze(file)
      if (sound) hook.addWatchFile(file)
      return sound
    },
    fail: (error, id, line) => fail(context.report, resolved.onError, error, id, line),
  })

  const sprites = spritePlugin(
    () => context,
    (final) => {
      config = withPublicDir(final)
      context = createContext(resolved, config)
      compiler = compilerLoader(final.root)
    },
  )
  // The code of the project does not work without its sprites.
  if (resolved.disabled) return [sprites]

  const sounds: Plugin = {
    name: NAME,
    apply: 'build',
    enforce: 'pre',
    buildStart() {
      // In watch mode, the sounds can change between two builds.
      if (this.meta.watchMode) context = createContext(resolved, config)
    },
    resolveId: {
      filter: { id: [SOUND_ID, SHORT_ID] },
      handler(id, importer, hookOptions) {
        const cached = context.cache.locate(id)
        if (cached) return cached.replaceAll('\\', '/') + (/\?.*$/.exec(id)?.[0] ?? '')
        if (!SOUND_ID.test(id)) return undefined
        return resolveReplaced(this, [id, importer, hookOptions], replacer(this))
      },
    },
    transform: {
      filter: {
        id: { exclude: /[?&](?:raw|url)\b/ },
        code: /new\s+URL[\s\S]*\.(?:wav|aiff?|flac|mp3|m4a|aac|ogg|oga|opus|weba)\b/i,
      },
      handler(code, id) {
        return transformReplaced(this, code, id, replacer(this))
      },
    },
    transformIndexHtml: {
      order: 'pre',
      handler: (html, { filename }) =>
        changeHtml({
          code: html,
          id: filename,
          elements: ELEMENTS,
          types: TYPES,
          config,
          change: audioChanger(context, filename, html, (file) => inHtml.add(file)),
        }),
    },
    buildEnd() {
      // Vite gives us no way to do this while it reads the HTML.
      for (const file of inHtml) this.addWatchFile(file)
    },
  }

  const components: Plugin = {
    name: `${NAME}:components`,
    apply: 'build',
    enforce: 'pre',
    transform: {
      order: 'pre',
      filter: { id: { include: COMPONENT, exclude: /\/node_modules\// }, code: /<audio\b/ },
      async handler(code, id) {
        const file = id.split('?')[0]!
        const output = await changeComponent({
          code,
          id: file,
          elements: ELEMENTS,
          types: TYPES,
          config,
          change: audioChanger(context, file, code, (sound) => this.addWatchFile(sound)),
          parse: parseSync,
          compiler,
          resolveId: async (url) => {
            const target = (await this.resolve(url, id))?.id.split('?')[0]
            // The other part of this plugin already gave the import a new file. A path to a new
            // file in the code comes from another instance.
            return target && target !== url ? (originOf(target) ?? target) : target
          },
          shorten: (sound) => context.cache.shortName(sound),
        })
        return (
          output && { code: output.toString(), map: output.generateMap({ hires: 'boundary', source: id }) }
        )
      },
    },
  }

  const output: Plugin = {
    name: `${NAME}:output`,
    apply: 'build',
    enforce: 'post',
    async generateBundle(_, bundle) {
      if (isServer(this)) return
      stopPrefetching(bundle, config, context.cache.dir)
      if (!this.environment.config.build.copyPublicDir) return
      const files = await publicFiles(config, SOUND_FILE)
      await Promise.all(
        files.map(async ({ file, name }) => {
          const sound = await context.squeezePublic(file)
          // A file with the same name replaces the copy of the original.
          if (sound) this.emitFile({ type: 'asset', fileName: name, source: await readFile(sound) })
        }),
      )
    },
    closeBundle() {
      context.report.print()
    },
  }

  return [sprites, sounds, components, output]
}

export default squeezeAudio
