// Plays every sound without a noise, in `<audio>` and in Web Audio, and compares it with the
// original. The numbers are in `window.report`.
import song from './sounds/song.mp3'

const urls = {
  ...import.meta.glob('./sounds/*.wav', { query: '?url', import: 'default', eager: true }),
  './sounds/song.mp3': song,
}
const LOOPS = ['chord', 'rain', 'beat']
const names = ['music', 'voice', 'high', 'low', 'same', 'song', 'surround', 'quad', ...LOOPS]
const context = new OfflineAudioContext(2, 48_000, 48_000)
const decode = async (url) => context.decodeAudioData(await (await fetch(url)).arrayBuffer())
const fixed = (value) => Number(value.toFixed(4))

/** Lets the browser turn any number of channels into two, as it does for speakers. */
async function stereo(sound) {
  const offline = new OfflineAudioContext(2, sound.length, sound.sampleRate)
  const source = new AudioBufferSourceNode(offline, { buffer: sound })
  source.connect(offline.destination)
  source.start()
  return offline.startRendering()
}

/** How loud the left and the right side are, compared with the original. */
function volume(original, sound) {
  const energy = (samples) => samples.reduce((sum, value) => sum + value * value, 0)
  return [0, 1].map((side) =>
    fixed(Math.sqrt(energy(sound.getChannelData(side)) / energy(original.getChannelData(side)))),
  )
}

/** How many samples `b` starts after `a`. The part has two notes, or other periods would fit too. */
function shift(a, b) {
  const [from, length] = [19_200, 38_400]
  let best = 0
  let score = -Infinity
  for (let offset = -2400; offset <= 2400; offset++) {
    let sum = 0
    for (let i = from; i < from + length; i += 7) sum -= (a[i] - b[i + offset]) ** 2
    if (sum > score) [best, score] = [offset, sum]
  }
  return best
}

/**
 * How much more a loop differs from the original where it starts again than in the middle, in
 * decibels. The numbers are for 10 ms.
 */
function seam(a, b) {
  const error = (from) => {
    let sum = 0
    for (let i = from; i < from + 480; i++) sum += (a[i % a.length] - b[i % b.length]) ** 2
    return 10 * Math.log10(sum / 480 + 1e-12)
  }
  const middle = Array.from({ length: 101 }, (_, i) => error(9600 + i * 1000)).sort((x, y) => x - y)
  return fixed(Math.max(error(a.length - 480), error(a.length - 240), error(a.length)) - middle[95])
}

function play(element) {
  return new Promise((resolve) => {
    element.muted = true
    let start
    element.addEventListener('playing', () => (start ??= performance.now()), { once: true })
    const end = (problem) =>
      resolve({
        file: element.currentSrc.split('/').pop(),
        duration: fixed(element.duration),
        played: fixed((performance.now() - start) / 1000),
        problem,
      })
    element.addEventListener('ended', () => end(), { once: true })
    element.addEventListener('error', () => end(element.error?.message ?? 'error'), { once: true })
    setTimeout(() => end('it did not end'), 12_000)
    element.play().catch((error) => end(String(error)))
  })
}

const report = await Promise.all(
  names.map(async (name, i) => {
    const element = await play(document.querySelectorAll('audio')[i])
    const [, url] = Object.entries(urls).find(([file]) => file.includes(`/${name}.`))
    // `public/` has the originals under another name.
    const [original, sound] = await Promise.all([decode(`./originals/${name}.wav`), decode(url)])
    const [before, after] = await Promise.all([stereo(original), stereo(sound)])
    return {
      name,
      expected: fixed(original.duration),
      element,
      web: {
        file: url.split('/').pop(),
        duration: fixed(sound.duration),
        // Browsers prefer Opus in elements, so this is where they play AAC.
        element: (await play(new Audio(url))).duration,
        channels: sound.numberOfChannels,
        shift: shift(before.getChannelData(0), after.getChannelData(0)),
        volume: volume(before, after),
        ...(LOOPS.includes(name) && {
          samples: sound.length - original.length,
          seam: seam(before.getChannelData(0), after.getChannelData(0)),
        }),
      },
    }
  }),
)
window.report = report
document.body.append(
  Object.assign(document.createElement('pre'), { textContent: JSON.stringify(report, null, 2) }),
)
