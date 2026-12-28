// Nothing runs this file. `npm run check` finds out if the types of `client.d.ts` fit to libraries.
import effects from './effects?sprite'

export type SoundSprite = typeof effects

/** The part of the options of Howler that a sprite needs, as in `@types/howler`. */
interface HowlOptions {
  src: string | string[]
  format?: string | string[]
  sprite?: Record<string, [number, number] | [number, number, boolean]>
}
/** What Phaser reads from the JSON of an audio sprite. */
interface PhaserSprite {
  spritemap: Record<string, { start: number; end: number; loop?: boolean }>
}

export const howler: HowlOptions = effects
export const phaser: [PhaserSprite, string[]] = [effects, effects.src]
/** The numbers for `source.start(0, offset, duration)`. */
export const webAudio = (name: string): [offset: number, duration: number] | undefined => {
  const place = effects.spritemap[name]
  return place && [place.start, place.end - place.start]
}
