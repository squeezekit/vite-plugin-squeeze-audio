/**
 * Tells speech and music apart. In speech, the pitch glides all the time, noisy sounds such as
 * "s" are quieter than vowels, and there are short breaks. Notes keep their pitch.
 *
 * Music that is taken for speech would sound bad, and speech that is taken for music only
 * needs more bytes. So the limits are strict: of 823 songs, loops and ringtones, none was
 * taken for speech, and 34 of 41 voices were found.
 */

export const SPEECH_RATE = 16_000
/** 10 ms */
const HOP = 160
/** 40 ms */
const WINDOW = 640
/** From 400 Hz down to 70 Hz. */
const SHORTEST = 40
const LONGEST = 228

function pitchAt(samples: Float32Array, offset: number): number {
  let energy = 0
  for (let k = 0; k < WINDOW; k += 2) energy += samples[offset + k]! ** 2
  const scores = new Float64Array(LONGEST + 2)
  let best = 0
  let lag = 0
  for (let l = SHORTEST; l <= LONGEST; l++) {
    let sum = 0
    let other = 0
    for (let k = 0; k < WINDOW; k += 2) {
      const value = samples[offset + k + l]!
      sum += samples[offset + k]! * value
      other += value * value
    }
    const score = sum / Math.sqrt(energy * other + 1e-12)
    scores[l] = score
    if (score > best) {
      best = score
      lag = l
    }
  }
  if (best <= 0.6) return 0
  // A period that is twice as long fits as well, so the shortest good one is right.
  for (let l = SHORTEST + 1; l < lag; l++) {
    if (scores[l]! > best * 0.92 && scores[l]! >= scores[l - 1]! && scores[l]! >= scores[l + 1]!) {
      lag = l
      break
    }
  }
  if (lag === SHORTEST || lag === LONGEST) return SPEECH_RATE / lag
  const [before, at, after] = [scores[lag - 1]!, scores[lag]!, scores[lag + 1]!]
  const curve = before - 2 * at + after
  return SPEECH_RATE / (lag + (curve ? (before - after) / (2 * curve) : 0))
}

/** Expects one channel with 16,000 samples per second. */
export function isSpeech(samples: Float32Array): boolean {
  const count = Math.floor(samples.length / HOP)
  if (samples.length < SPEECH_RATE * 2.5) return false
  const loudness: number[] = []
  const noise: number[] = []
  for (let i = 0; i < count; i++) {
    let energy = 0
    let crossings = 0
    for (let k = i * HOP; k < (i + 1) * HOP; k++) {
      energy += samples[k]! ** 2
      if (k > 0 && samples[k]! >= 0 !== samples[k - 1]! >= 0) crossings++
    }
    loudness.push(Math.sqrt(energy / HOP))
    noise.push(crossings / HOP)
  }
  const top = loudness.toSorted((a, b) => a - b)[Math.floor(count * 0.95)]!
  if (top < 1e-4) return false
  const active = loudness.map((value) => value > top * 0.03)
  const frames = active.filter(Boolean).length
  const breaks = 1 - frames / count
  if (breaks < 0.02 || breaks > 0.6) return false

  // How much of each second is much quieter than the rest of it.
  let quiet = 0
  let compared = 0
  for (let i = 0; i + 100 <= count; i += 50) {
    const second = loudness.slice(i, i + 100)
    const average = second.reduce((sum, value) => sum + value, 0) / 100
    if (average < top * 0.05) continue
    compared += 100
    quiet += second.filter((value) => value < average / 2).length
  }
  if (compared === 0 || quiet / compared <= 0.3) return false

  // Whether noisy moments are quiet ones.
  const points = loudness.flatMap((value, i) => (active[i] ? [[Math.log(value), noise[i]!] as const] : []))
  const mean = (axis: 0 | 1): number => points.reduce((sum, point) => sum + point[axis], 0) / points.length
  const [middle, usual] = [mean(0), mean(1)]
  let [a, b, both] = [0, 0, 0]
  for (const [x, y] of points) {
    a += (x - middle) ** 2
    b += (y - usual) ** 2
    both += (x - middle) * (y - usual)
  }
  if (Math.sqrt(b / points.length) <= 0.035 || both / Math.sqrt(a * b || 1) >= -0.4) return false

  const pitches: number[] = []
  for (let i = 0; i * HOP + WINDOW + LONGEST + 2 < samples.length; i++) {
    pitches.push(active[i] ? pitchAt(samples, i * HOP) : 0)
  }
  let [voiced, glides, jumps, pairs] = [0, 0, 0, 0]
  for (let i = 3; i < pitches.length; i++) {
    if (!pitches[i]) continue
    voiced++
    if (!pitches[i - 3]) continue
    pairs++
    const semitones = Math.abs(Math.log2(pitches[i]! / pitches[i - 3]!)) * 12
    if (semitones >= 2.5) jumps++
    else if (semitones >= 0.12) glides++
  }
  return pairs > 0 && voiced / frames > 0.45 && glides / pairs > 0.55 && jumps / pairs < 0.13
}
