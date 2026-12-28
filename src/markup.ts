import type MagicString from 'magic-string'
import { find, type ChangeElement, type Dialect, type Tag } from '@squeezekit/core/markup'
import type { Context, Version } from './context.ts'

/** Uses files that lose nothing first, because a new file can only be as good as its source. */
const LOSSLESS = /\.(?:wav|aiff?|flac)(?:[?#]|$)/i
const IS_OPUS = /\bopus\b/i

/** Whether an element can play its sound again and again. Only `loop={false}` says that it never does. */
function repeats(tag: Tag, code: string): boolean {
  const loop = find(tag, 'loop')
  if (!loop) return false
  return loop.value !== undefined || !/=\s*["{]\s*false\s*["}]$/.test(code.slice(loop.start, loop.end))
}

/** Removes an attribute, with the space in front of it. */
function removeAttribute(
  output: MagicString,
  tag: Tag,
  { start, end }: { start: number; end: number },
): void {
  let from = start
  while (from > tag.nameEnd && /\s/.test(output.original[from - 1]!)) from--
  output.remove(from, end)
}

/** Writes `<source>` elements. `original` is the text of the attribute with the URL of the original. */
function sourcesFor(versions: Version[], original: string, dialect: Dialect): string {
  return versions
    .map(({ file, type }) => {
      const src = file ? dialect.file('src', file) : original
      return `<source ${src}${type ? ` ${dialect.attribute('type', type)}` : ''} />`
    })
    .join('')
}

/** Finds the file of an element and makes it smaller. `watch` hears about each file that is used. */
export function audioChanger(
  { report, versions, squeeze, inlines }: Context,
  id: string,
  code: string,
  watch: (file: string) => void,
): ChangeElement {
  const lineOf = (offset: number): number => code.slice(0, offset).split('\n').length

  return async ({ tag, children, dynamic }, dialect, output) => {
    const skip = (url: string, reason: string): void =>
      report.skipped(`${report.relative(id)}:${lineOf(tag.start)}`, url, reason)
    /** The file behind the `src` of an element, when the plugin may change it. */
    const fileOf = async (element: Tag): Promise<string | undefined> => {
      const src = find(element, 'src')
      if (!src) return undefined
      if (element.spread !== undefined && element.spread > src.start) {
        skip(src.value ?? '', 'other attributes can replace its URL')
        return undefined
      }
      if (src.file) return src.file
      if (src.value === undefined) {
        skip('', 'its URL is only known at runtime')
        return undefined
      }
      const resolved = await dialect.resolve(src.value)
      if ('file' in resolved) return resolved.file
      skip(src.value, resolved.skip)
      return undefined
    }
    if (find(tag, 'vite-ignore')) return
    const sources = children.filter(({ name }) => name === 'source')
    const textOf = (element: Tag): string => {
      const src = find(element, 'src')!
      return output.original.slice(src.start, src.end)
    }

    const src = find(tag, 'src')
    if (src) {
      const file = await fileOf(tag)
      if (!file || (await inlines(file))) return
      // Without `src`, other sources or a spread would decide what plays.
      const canHaveSources = sources.length === 0 && !dynamic && tag.spread === undefined
      const list = canHaveSources ? await versions(file, repeats(tag, code)) : undefined
      if (list && !(list.length === 1 && dialect.accepts(tag.name, 'src'))) {
        const added = sourcesFor(list, textOf(tag), dialect)
        removeAttribute(output, tag, src)
        if (tag.selfClosing) output.update(tag.openEnd - 2, tag.openEnd, `>${added}</${tag.name}>`)
        else output.appendLeft(tag.openEnd, added)
      } else {
        const single = list ? list[0]!.file : await squeeze(file, repeats(tag, code))
        if (!single) return
        if (!dialect.accepts(tag.name, 'src'))
          return skip(src.value ?? '', 'its other sources are in the way')
        output.update(src.start, src.end, dialect.file('src', single))
      }
      watch(file)
      return
    }

    if (sources.length === 0) return
    if (dynamic) return skip('', 'code decides which sources it has')
    if (IS_OPUS.test(find(sources[0]!, 'type')?.value ?? ''))
      return skip('', 'its first source is Opus already')
    const best = sources.find((source) => LOSSLESS.test(find(source, 'src')?.value ?? '')) ?? sources[0]!
    if (best.spread !== undefined || sources.some((source) => find(source, 'media'))) {
      return skip('', 'its sources have conditions')
    }
    const file = await fileOf(best)
    if (!file || (await inlines(file))) return
    const list = await versions(file, repeats(tag, code))
    if (!list) return
    // The original stays where it is when browsers can still need it.
    const added = list.filter(({ file: created }) => created !== undefined)
    output.appendLeft(sources[0]!.start, sourcesFor(added, '', dialect))
    if (added.length === list.length) output.remove(best.start, best.end)
    watch(file)
  }
}
