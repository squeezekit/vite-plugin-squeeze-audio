import { GAP, GRID, MILLISECOND } from './sprite.ts'
import { RATE } from './parts.ts'

export const HELPER = 'virtual:squeezekit-sprite'

/** This runs in the browser. Libraries want different numbers for the same place. */
export const HELPER_CODE: string = `
export const createSprite = (url, format, places) => {
  const sprite = {}
  const spritemap = {}
  for (const [name, offset, samples, loop] of places) {
    const duration = samples / ${MILLISECOND}
    sprite[name] = loop ? [offset, duration, true] : [offset, duration]
    spritemap[name] = { start: offset / 1000, end: (offset + duration) / 1000, loop: Boolean(loop) }
  }
  return { src: url ? [url] : [], format: url ? [format] : [], sprite, spritemap }
}

const decode = async (context, [name, url, loop]) => {
  try {
    const sound = await context.decodeAudioData(await (await fetch(url)).arrayBuffer())
    return [{ name, loop, sound }]
  } catch (error) {
    console.error('The sound "' + name + '" is missing in a sprite.', error)
    return []
  }
}

const writeWave = (channels, length) => {
  const bytes = length * channels.length * 2
  const data = new DataView(new ArrayBuffer(44 + bytes))
  const text = (at, letters) => [...letters].forEach((letter, i) => data.setUint8(at + i, letter.charCodeAt(0)))
  text(0, 'RIFF')
  data.setUint32(4, 36 + bytes, true)
  text(8, 'WAVEfmt ')
  data.setUint32(16, 16, true)
  data.setUint16(20, 1, true)
  data.setUint16(22, channels.length, true)
  data.setUint32(24, ${RATE}, true)
  data.setUint32(28, ${RATE} * channels.length * 2, true)
  data.setUint16(32, channels.length * 2, true)
  data.setUint16(34, 16, true)
  text(36, 'data')
  data.setUint32(40, bytes, true)
  let at = 44
  for (let i = 0; i < length; i++) {
    for (const samples of channels) {
      data.setInt16(at, Math.max(-1, Math.min(1, samples[i])) * 32767, true)
      at += 2
    }
  }
  return data
}

export const joinSounds = async (list) => {
  const context = new OfflineAudioContext(1, 1, ${RATE})
  const sounds = (await Promise.all(list.map((item) => decode(context, item)))).flat()
  if (sounds.length === 0) return createSprite(undefined, '', [])
  let end = 0
  const places = sounds.map(({ name, loop, sound }) => {
    const samples = loop ? sound.length : Math.ceil(sound.length / ${MILLISECOND}) * ${MILLISECOND}
    const place = [name, end / ${MILLISECOND}, samples, loop]
    end = Math.ceil((end + sound.length + ${GAP}) / ${GRID}) * ${GRID}
    return place
  })
  const isStereo = sounds.some(({ sound }) => sound.numberOfChannels > 1)
  const all = new OfflineAudioContext(isStereo ? 2 : 1, end, ${RATE})
  sounds.forEach(({ sound }, i) => {
    const source = all.createBufferSource()
    source.buffer = sound
    source.connect(all.destination)
    source.start(places[i][1] / 1000)
  })
  const mixed = await all.startRendering()
  const channels = Array.from({ length: mixed.numberOfChannels }, (_, i) => mixed.getChannelData(i))
  const file = new Blob([writeWave(channels, end)], { type: 'audio/wav' })
  return createSprite(URL.createObjectURL(file), 'wav', places)
}
`
