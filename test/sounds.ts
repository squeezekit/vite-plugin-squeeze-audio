/** Sounds for tests, made by code. */

export const RATE = 44_100

export type Channel = Float64Array

const make = (seconds: number, rate: number, sample: (time: number) => number): Channel =>
  Float64Array.from({ length: Math.round(seconds * rate) }, (_, i) => sample(i / rate))

export const tone = (seconds: number, volume = 0.4, frequency = 440, rate = RATE): Channel =>
  make(seconds, rate, (time) => volume * Math.sin(2 * Math.PI * frequency * time))

export const silence = (seconds: number, rate = RATE): Channel => new Float64Array(Math.round(seconds * rate))

export function join(...parts: Channel[]): Channel {
  const all = new Float64Array(parts.reduce((sum, { length }) => sum + length, 0))
  let at = 0
  for (const part of parts) {
    all.set(part, at)
    at += part.length
  }
  return all
}

/** A melody with a bass. `phase` makes a second channel that sounds different. */
export const music = (seconds: number, phase = 0): Channel =>
  make(seconds, RATE, (time) => {
    const note = [220, 277.18, 329.63, 440][Math.floor(time * 2) % 4]!
    const fade = Math.exp(-3 * ((time * 2) % 1))
    const wave = (factor: number, shift: number): number =>
      Math.sin(2 * Math.PI * note * factor * time + shift)
    return (
      0.25 * fade * (wave(1, 0) + 0.5 * wave(2, phase) + 0.3 * wave(3.01, 0)) +
      0.08 * Math.sin(2 * Math.PI * 110 * time + phase)
    )
  })

/** Something like a voice: vowels with a pitch that glides, noisy consonants and short breaks. */
export function voice(seconds: number): Channel {
  let seed = 7
  const random = (): number => (seed = (seed * 48271) % 2147483647) / 2147483647
  const samples = new Float64Array(Math.round(seconds * RATE))
  let at = 0
  let word = 0
  while (at < samples.length) {
    const consonant = Math.round(RATE * (0.05 + random() * 0.05))
    for (let i = 0; i < consonant && at < samples.length; i++) samples[at++] = (random() - 0.5) * 0.06
    const vowel = Math.round(RATE * (0.12 + random() * 0.12))
    const [from, to] = [105 + random() * 50, 95 + random() * 60]
    const formants = [
      [350 + random() * 450, 1],
      [1000 + random() * 1100, 0.4],
      [2500, 0.15],
    ] as const
    let phase = 0
    for (let i = 0; i < vowel && at < samples.length; i++) {
      const part = i / vowel
      const pitch = from + (to - from) * part + 6 * Math.sin(part * 9)
      phase += pitch / RATE
      // Each pulse of the voice makes the formants ring again.
      const age = (phase % 1) / pitch
      let value = 0
      for (const [frequency, volume] of formants) {
        value += volume * Math.exp(-age * 350) * Math.sin(2 * Math.PI * frequency * age)
      }
      samples[at++] = 0.4 * value * Math.sin(Math.PI * part) ** 0.5
    }
    if (++word % 4 === 0) at += Math.round(RATE * (0.12 + random() * 0.2))
  }
  return samples
}

/** A WAV file with 16 bits. */
export function wav(channels: Channel[], rate = RATE): Buffer {
  const frames = channels[0]!.length
  const size = frames * channels.length * 2
  const file = Buffer.alloc(44 + size)
  file.write('RIFF', 0)
  file.writeUInt32LE(36 + size, 4)
  file.write('WAVEfmt ', 8)
  file.writeUInt32LE(16, 16)
  file.writeUInt16LE(1, 20)
  file.writeUInt16LE(channels.length, 22)
  file.writeUInt32LE(rate, 24)
  file.writeUInt32LE(rate * channels.length * 2, 28)
  file.writeUInt16LE(channels.length * 2, 32)
  file.writeUInt16LE(16, 34)
  file.write('data', 36)
  file.writeUInt32LE(size, 40)
  let at = 44
  for (let i = 0; i < frames; i++) {
    for (const channel of channels) {
      file.writeInt16LE(Math.round(Math.max(-1, Math.min(1, channel[i]!)) * 32767), at)
      at += 2
    }
  }
  return file
}
