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

/** Sound that never repeats itself, and can start again at any time. */
export function noise(seconds: number, rate = RATE): Channel {
  let seed = 3
  let last = 0
  return Float64Array.from({ length: Math.round(seconds * rate) }, () => {
    seed = (seed * 48271) % 2147483647
    last = last * 0.9 + (seed / 2147483647 - 0.5) * 0.4
    return last
  })
}

/** Tones that each have whole waves, so they go on after the end. */
export function chord(frames: number, frequencies: number[], rate = RATE, volume = 0.4): Channel {
  const waves = frequencies.map((frequency) => Math.round((frequency * frames) / rate))
  const each = volume / waves.length
  return Float64Array.from({ length: frames }, (_, i) =>
    waves.reduce((sum, count) => sum + each * Math.sin((2 * Math.PI * count * i) / frames), 0),
  )
}

/** The melody of `music`, where the last note still rings when the first one starts again. */
export function ringing(frames: number): Channel {
  const [song, tail] = [music(frames / RATE), noise(frames / RATE)]
  return song.map((value, i) => value + 0.05 * tail[i]!)
}

/** The same with a drum at the start, which begins with a hard step. */
export function drum(frames: number): Channel {
  return ringing(frames).map((value, i) => {
    const t = i / RATE
    const hit = Math.sin(2 * Math.PI * (50 * t + 6 * (1 - Math.exp(-30 * t))))
    return value * 0.5 + 0.35 * Math.exp(-14 * t) * hit
  })
}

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

/** The speakers in WAV files, one bit for each. */
export const LAYOUTS = {
  '2.1': 0xb,
  '3.0': 0x7,
  '3.0(back)': 0x103,
  '4.0': 0x107,
  quad: 0x33,
  'quad(side)': 0x603,
  '5.0': 0x37,
  '5.0(side)': 0x607,
  '5.1': 0x3f,
  '5.1(side)': 0x60f,
  '6.1': 0x70f,
  '7.1': 0x63f,
  '7.1(wide)': 0xff,
  /** With two speakers at the ceiling. */
  '5.1.2': 0x560f,
} as const

/** A WAV file with 16 bits. Without `speakers`, it does not say what more than two channels are for. */
export function wav(channels: Channel[], rate = RATE, speakers = 0): Buffer {
  const frames = channels[0]!.length
  const size = frames * channels.length * 2
  const more = speakers ? 24 : 0
  const start = 44 + more
  const file = Buffer.alloc(start + size)
  file.write('RIFF', 0)
  file.writeUInt32LE(start - 8 + size, 4)
  file.write('WAVEfmt ', 8)
  file.writeUInt32LE(16 + more, 16)
  file.writeUInt16LE(speakers ? 0xfffe : 1, 20)
  file.writeUInt16LE(channels.length, 22)
  file.writeUInt32LE(rate, 24)
  file.writeUInt32LE(rate * channels.length * 2, 28)
  file.writeUInt16LE(channels.length * 2, 32)
  file.writeUInt16LE(16, 34)
  if (speakers) {
    file.writeUInt16LE(22, 36)
    file.writeUInt16LE(16, 38)
    file.writeUInt32LE(speakers, 40)
    file.write('0100000000001000800000aa00389b71', 44, 'hex')
  }
  file.write('data', start - 8)
  file.writeUInt32LE(size, start - 4)
  let at = start
  for (let i = 0; i < frames; i++) {
    for (const channel of channels) {
      file.writeInt16LE(Math.round(Math.max(-1, Math.min(1, channel[i]!)) * 32767), at)
      at += 2
    }
  }
  return file
}
