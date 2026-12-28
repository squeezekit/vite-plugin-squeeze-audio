/**
 * What `@squeezekit/vite-plugin-squeeze` and the `squeezekit` command need from this package. It can change in
 * every version, so do not use it in a project.
 */
import type { Plugin } from 'vite'
import { createContext, type Context } from './context.ts'
import { resolveOptions, type AudioOptions } from './options.ts'
import { spritePlugin } from './sprite-plugin.ts'

export { SOUND_FILE } from './context.ts'
export { measureSound, type SoundMeasures } from './facts.ts'
export { trySound } from './try.ts'

/**
 * Only sound sprites, for projects that leave all other sounds as they are. Their code does not work
 * without `?sprite`. It does nothing next to `squeezeAudio()`.
 */
export function squeezeSprites(options: AudioOptions = {}): Plugin {
  const resolved = resolveOptions(options)
  let context: Context
  return spritePlugin(
    () => context,
    (config) => {
      context = createContext(resolved, config)
    },
    true,
  )
}
