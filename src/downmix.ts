/** How much of each channel goes to the left and to the right. */
export type Downmix = [left: number[], right: number[]]

const HALF = Math.SQRT1_2

/**
 * How much of each speaker goes to the left and to the right, in the order of WAV files. Web Audio
 * only describes 5.1 and quad, and the other speakers follow the same idea.
 * @see https://www.w3.org/TR/webaudio/#down-mix
 */
const SPEAKERS: [left: number, right: number][] = [
  [1, 0], // front left
  [0, 1], // front right
  [HALF, HALF], // front center
  [0, 0], // low tones, which Web Audio leaves out
  [HALF, 0], // back left
  [0, HALF], // back right
  [1, 0], // front left of center
  [0, 1], // front right of center
  [0.5, 0.5], // back center: `HALF` to both sides in the back, and `HALF` again to the front
  [HALF, 0], // side left
  [0, HALF], // side right
]
const FRONT = 0b11
const BACK = FRONT << 4
const CENTERS = FRONT << 6
const SIDES = FRONT << 9

/**
 * Reads the speakers of a WAV file, one bit for each. Returns nothing when one of them is not
 * known, or has no partner on the other side. The channels are probably something else then.
 */
export function downmixOf(speakers: number): Downmix | undefined {
  const lonely = [BACK, CENTERS, SIDES].some((pair) => (speakers & pair) !== 0 && (speakers & pair) !== pair)
  if (speakers >= 1 << SPEAKERS.length || (speakers & FRONT) !== FRONT || lonely) return undefined
  const isQuad = speakers === (FRONT | BACK) || speakers === (FRONT | SIDES)
  const used = SPEAKERS.filter((_, bit) => speakers & (1 << bit))
  const side = (index: 0 | 1): number[] =>
    used.map((parts) => (isQuad && parts[index] > 0 ? 0.5 : parts[index]))
  return [side(0), side(1)]
}

/** Turns frames with more channels into frames with two. */
export function mixDown(samples: Float32Array, [left, right]: Downmix): Float32Array {
  const channels = left.length
  const stereo = new Float32Array((samples.length / channels) * 2)
  for (let from = 0, to = 0; from < samples.length; from += channels, to += 2) {
    let [a, b] = [0, 0]
    for (let channel = 0; channel < channels; channel++) {
      const sample = samples[from + channel]!
      a += left[channel]! * sample
      b += right[channel]! * sample
    }
    stereo[to] = a
    stereo[to + 1] = b
  }
  return stereo
}

/** The same as filters of ffmpeg. */
export function downmixFilter([left, right]: Downmix): string {
  const sum = (weights: number[]): string =>
    weights.flatMap((weight, channel) => (weight > 0 ? `${weight}*c${channel}` : [])).join('+')
  // A mix can be louder than 1, and `pan` cuts that off in files with whole numbers.
  return `aformat=sample_fmts=fltp,pan=stereo|c0=${sum(left)}|c1=${sum(right)}`
}
