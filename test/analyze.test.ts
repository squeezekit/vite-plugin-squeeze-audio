import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { findFfmpeg, type Ffmpeg } from '@squeezekit/core/ffmpeg'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { analyze, type Analysis } from '../src/analyze.ts'
import { ffmpeg, project } from './helpers.ts'
import { join, music, silence, tone, voice, wav, type Channel } from './sounds.ts'

let program: Ffmpeg
let root: string

beforeAll(async () => {
  root = await project({ 'package.json': '{}' })
  program = (await findFfmpeg({ root }))!
})

async function analyzed(channels: Channel[], rate?: number): Promise<Analysis & { file: string }> {
  const file = path.join(root, `${Math.random().toString(36).slice(2)}.wav`)
  await writeFile(file, wav(channels, rate))
  return { ...(await analyze(program, file)), file }
}

describe('analyze', () => {
  it('counts frames and channels', async () => {
    expect(await analyzed([tone(1.5)])).toMatchObject({ channels: 1, rate: 44_100, frames: 66_150 })
    expect(await analyzed([tone(0.01, 0.4, 440, 8000)], 8000)).toMatchObject({ rate: 8000, frames: 80 })
  })

  it('finds silence around a sound', async () => {
    const { start, end } = await analyzed([join(silence(0.5), tone(1), silence(0.25))])
    expect(start).toBeGreaterThanOrEqual(22_050)
    expect(start).toBeLessThan(22_060)
    expect(end).toBeGreaterThan(66_140)
    expect(end).toBeLessThanOrEqual(66_150)
    expect(await analyzed([silence(1)])).toMatchObject({ start: 0, end: 44_100, peak: 0 })
  })

  it('compares two channels', async () => {
    const [left, right] = [music(2), music(2, 1.2)]
    expect((await analyzed([left, left])).same).toBe(true)
    expect(await analyzed([left, right])).toMatchObject({ same: false })
    expect((await analyzed([left, right])).mixed).toBeGreaterThan(0.7)
    // Channels that go against each other would be gone.
    expect((await analyzed([left, left.map((value) => -value)])).mixed).toBeLessThan(0.01)
  })

  it.each([
    ['quiet', [tone(3, 0.05)]],
    ['stereo', [music(5), music(5, 1.2)]],
    ['with breaks', [join(music(3), silence(3), music(3))]],
  ])('measures the loudness like ffmpeg: %s', async (_, channels) => {
    const { loudness, file } = await analyzed(channels)
    // `dualmono`, because browsers play one channel on two speakers.
    const filter = `ebur128=dualmono=${channels.length === 1}:framelog=quiet`
    const text = await program.run(['-i', file, '-af', filter, '-f', 'null', '-'])
    const expected = Number(/I:\s+(-[\d.]+) LUFS/.exec(text)![1])
    expect(Math.abs(loudness! - expected)).toBeLessThan(0.15)
  })

  it('has a loudness for short sounds, and none for silence', async () => {
    expect((await analyzed([tone(0.1)])).loudness).toBeGreaterThan(-25)
    expect((await analyzed([silence(1)])).loudness).toBeUndefined()
  })

  it('knows a voice from music', async () => {
    const [spoken, played, short] = await Promise.all([
      analyzed([voice(8)]),
      analyzed([music(8)]),
      analyzed([voice(1)]),
    ])
    expect([spoken.speech, played.speech, short.speech]).toEqual([true, false, false])
  })

  it('takes a long sound for music when only its start is speech', async () => {
    expect((await analyzed([join(voice(25), music(45))])).speech).toBe(false)
    expect((await analyzed([voice(65)])).speech).toBe(true)
  })

  it('explains files without sound', async () => {
    const file = path.join(root, 'broken.wav')
    await writeFile(file, 'not a sound')
    await expect(analyze(program, file)).rejects.toThrow()
  })
})

it('has ffmpeg for tests', () => {
  expect(ffmpeg(['-version']).toString()).toContain('ffmpeg version')
})
