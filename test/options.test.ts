import { describe, expect, it } from 'vite-plus/test'
import squeezeAudio, { type AudioOptions } from '../src/index.ts'
import { resolveOptions } from '../src/options.ts'

const resolve = (options: unknown, env = {}) => resolveOptions(options as AudioOptions, env)

describe('resolveOptions', () => {
  it.each([
    [{ bitrat: {} }, 'Unknown option "bitrat". Did you mean "bitrate"?'],
    [{ formats: 'opus' }, '"formats" must be "auto" or a list of formats, got "opus".'],
    [{ formats: ['mp3'] }, '"formats" must be one of "opus", "aac", got "mp3".'],
    [{ bitrate: 128 }, '"bitrate" must be an object, got 128.'],
    [
      { bitrate: { music: 5 } },
      '"music" of "bitrate" must be a number of kilobits per second from 16 to 510',
    ],
    [{ mono: 'all' }, '"mono" must be one of "same", "effects", true, false, got "all".'],
    [{ loudness: 16 }, '"loudness" must be false or a number from -60 to -5, got 16.'],
    [{ trim: 1 }, '"trim" must be true or false, got 1.'],
    [{ loop: 'all' }, '"loop" must be one of "auto", true, false, got "all".'],
    [{ sounds: { 'a/*': { loop: 1 } } }, '"loop" of "a/*" must be one of "auto", true, false, got 1.'],
    [
      { sounds: { 'a/*': { knd: 'music' } } },
      'Unknown option for the sounds "a/*" "knd". Did you mean "kind"?',
    ],
    [{ sounds: { 'a/*': { trim: 'x' } } }, '"trim" of "a/*" must be true or false, got "x".'],
    [{ public: true }, '"public" must be one of "clean", "encode", false, got true.'],
    [{ ffmpeg: true }, '"ffmpeg" must be a path, got true.'],
  ])('%j', (options, message) => {
    expect(() => resolve(options)).toThrow(message)
  })

  it('lets some sounds have other settings', () => {
    const { sounds } = resolve({
      loudness: -16,
      sounds: {
        'voice/*': { kind: 'speech', bitrate: 40 },
        'fx/*': { loudness: false, mono: true, loop: true },
      },
    })
    expect(sounds).toEqual([
      {
        pattern: 'voice/*',
        settings: {
          kind: 'speech',
          bitrate: { music: 40, speech: 40 },
          mono: 'same',
          loudness: -16,
          trim: false,
          loop: 'auto',
        },
      },
      {
        pattern: 'fx/*',
        settings: {
          kind: undefined,
          bitrate: { music: 96, speech: 48 },
          mono: true,
          loudness: false,
          trim: false,
          loop: true,
        },
      },
    ])
  })

  it('reads the environment', () => {
    const env = { SQUEEZEKIT_AUDIO_CACHE_DIR: '/tmp/a', SQUEEZEKIT_AUDIO_CONCURRENCY: '3' }
    expect(resolve({ cacheDir: 'b', concurrency: 1 }, env)).toMatchObject({
      cacheDir: '/tmp/a',
      concurrency: 3,
    })
    expect(resolve({}, { SQUEEZEKIT_AUDIO_DISABLE: '1' }).disabled).toBe(true)
    process.env['SQUEEZEKIT_AUDIO_DISABLE'] = 'true'
    // Imports of sound sprites have to work anyway.
    expect(squeezeAudio().map(({ name }) => name)).toEqual(['@squeezekit/vite-plugin-squeeze-audio:sprites'])
    delete process.env['SQUEEZEKIT_AUDIO_DISABLE']
  })
})
