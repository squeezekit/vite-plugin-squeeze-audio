/** All sounds in a folder, as one file. It needs `squeezeAudio()` in the Vite config. */
declare module '*?sprite' {
  /** Where a sound is, in seconds. This is what Web Audio and Phaser use. */
  export interface SoundPlace {
    start: number
    end: number
    /** Whether the options say that it always repeats. */
    loop: boolean
  }

  export interface SoundSprite {
    /** The URL of the file, in a format that all of your browsers play. It is a list for Howler. */
    src: string[]
    /** The type of the file, such as `webm` or `m4a`. */
    format: string[]
    /**
     * Where each sound is, in milliseconds for Howler: its start, its length, and `true` when it
     * always repeats. Names are paths in the folder without the extension, such as `ui/click`.
     */
    sprite: Record<
      string,
      [offset: number, duration: number] | [offset: number, duration: number, loop: boolean]
    >
    /** The same in seconds, for Phaser and Web Audio. */
    spritemap: Record<string, SoundPlace>
  }

  const sprite: SoundSprite
  export default sprite
}
