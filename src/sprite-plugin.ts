import { existsSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import path from 'node:path'
import { normalizePath, type Plugin, type ResolvedConfig, type ViteDevServer } from 'vite'
import { HELPER, HELPER_CODE } from './browser.ts'
import { SOUND_FILE, type Context } from './context.ts'
import { NAME } from './options.ts'
import { soundsIn, type Sprite } from './sprite.ts'

const QUERY = '?sprite'
const PLUGIN = `${NAME}:sprites`

const isFolder = (file: string): Promise<boolean> =>
  stat(file).then(
    (entry) => entry.isDirectory(),
    () => false,
  )

/** The code of `import effects from './effects?sprite'`. */
export function codeOf({ sounds, created, loops }: Sprite, shortName: string, isServer: boolean): string {
  const from = JSON.stringify(HELPER)
  if (created) {
    const { format, places } = created
    // Other plugins must not take this for a video, so it does not end with the extension.
    return [
      `import url from ${JSON.stringify(`${HELPER}/${shortName}/url`)}`,
      `import { createSprite } from ${from}`,
      `export default /* @__PURE__ */ createSprite(url, ${JSON.stringify(format)}, ${JSON.stringify(places)})`,
    ].join('\n')
  }
  // Servers play no sounds, and cannot decode them.
  if (isServer || sounds.length === 0) {
    return `import { createSprite } from ${from}\nexport default /* @__PURE__ */ createSprite(undefined, '', [])`
  }
  const list = sounds.map(({ name }, i) => `[${JSON.stringify(name)}, url${i}, ${loops.has(name) ? 1 : 0}]`)
  return [
    `import { joinSounds } from ${from}`,
    ...sounds.map(({ file }, i) => `import url${i} from ${JSON.stringify(`${normalizePath(file)}?url`)}`),
    `export default await joinSounds([${list.join(', ')}])`,
  ].join('\n')
}

/**
 * Makes `import effects from './effects?sprite'` work, in a build and in dev. A spare plugin only does
 * something when there is no other one, because that one has the options of the user.
 */
export function spritePlugin(
  context: () => Context,
  configResolved: (config: ResolvedConfig) => void,
  isSpare = false,
): Plugin {
  let config: ResolvedConfig
  let server: ViteDevServer | undefined
  /** The folders that this plugin has to load, and not another one. */
  const folders = new Set<string>()
  /** Aliases are already replaced. In dev, browsers ask for paths that start at the root. */
  const find = async (url: string, importer: string | undefined): Promise<string | undefined> => {
    const paths = /^\.\.?(?:\/|$)/.test(url)
      ? importer
        ? [path.resolve(path.dirname(importer.split('?')[0]!), url)]
        : []
      : path.isAbsolute(url)
        ? [path.join(config.root, url), url.replace(/^\/@fs(?=\/)/, '')]
        : []
    for (const file of paths) if (await isFolder(file)) return file
    return undefined
  }
  const plugin: Plugin = {
    name: isSpare ? `${PLUGIN}-only` : PLUGIN,
    enforce: 'pre',
    configResolved(final) {
      config = final
      configResolved(final)
      // The cache can be somewhere where Vite does not look for files.
      if (final.command === 'serve') final.server.fs.allow.push(normalizePath(context().cache.dir))
    },
    configureServer(created) {
      server = created
    },
    resolveId: {
      filter: { id: [/\?sprite$/, new RegExp(`^${HELPER}(?:$|/)`)] },
      async handler(id, importer) {
        if (id === HELPER) return { id: `\0${HELPER}`, moduleSideEffects: false }
        if (id.startsWith(HELPER)) {
          const file = path.join(context().cache.dir, id.slice(HELPER.length, -'/url'.length))
          if (!existsSync(file)) return undefined
          // A library has to bring the file along in its code, as Vite does it with all others.
          return `${normalizePath(file)}?url${config.build.lib ? '' : '&no-inline'}`
        }
        const folder = await find(id.slice(0, -QUERY.length), importer)
        if (!folder) return undefined
        // Another plugin can use the same query for other files, and somebody can use this one twice.
        const files = await soundsIn(folder, /$/)
        const sounds = files.filter(({ file }) => SOUND_FILE.test(file))
        if (sounds.length === 0 && files.length > 0) return undefined
        const last = config.plugins.findLast(({ name }) => name === PLUGIN)
        if (isSpare && last) return undefined
        const isLast = isSpare || last === plugin
        if (!isLast && !sounds.some(({ file }) => context().accepts(file))) return undefined
        const own = `${normalizePath(folder)}${QUERY}`
        folders.add(own)
        return { id: own, moduleSideEffects: false }
      },
    },
    load: {
      filter: { id: [/\?sprite$/, new RegExp(`^\0${HELPER}$`)] },
      async handler(id) {
        const map = { mappings: '' }
        if (id === `\0${HELPER}`) return { code: HELPER_CODE, map }
        const folder = path.normalize(id.slice(0, -QUERY.length))
        if (!folders.has(id) || !(await isFolder(folder))) return undefined
        const files = await soundsIn(folder, SOUND_FILE)
        for (const { file } of files) this.addWatchFile(file)
        // In dev, Vite would try to import a folder. It already watches those inside of the root.
        if (server) server.watcher.add(folder)
        else
          for (const one of new Set([folder, ...files.map(({ file }) => path.dirname(file))]))
            this.addWatchFile(one)
        const { sprite, cache, report } = context()
        const result = await sprite(folder)
        if (server) report.warnAboutFfmpeg()
        const isServer = this.environment.config.consumer === 'server'
        const shortName = result.created ? cache.shortName(result.created.file)! : ''
        return { code: codeOf(result, shortName, isServer), map, moduleSideEffects: false }
      },
    },
    /** Vite knows which files the sprite has, but not that a new one belongs to it. */
    hotUpdate({ file, modules }) {
      if (!SOUND_FILE.test(file)) return undefined
      const graph = this.environment.moduleGraph
      const found = new Set(modules)
      for (
        let dir = path.posix.dirname(file);
        dir !== path.posix.dirname(dir);
        dir = path.posix.dirname(dir)
      ) {
        for (const module of graph.getModulesByFile(dir) ?? []) {
          if (module.id?.endsWith(QUERY)) found.add(module)
        }
      }
      return found.size > modules.length ? [...found] : undefined
    },
  }
  return plugin
}
