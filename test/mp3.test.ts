import { beforeAll, expect, it } from 'vite-plus/test'
import { cleanMp3 } from '../src/mp3.ts'
import { convert, decode } from './helpers.ts'
import { music, wav } from './sounds.ts'

let plain: Buffer

beforeAll(async () => {
  plain = await convert(wav([music(2)]), 'mp3', '-b:a', '96k', '-write_id3v2', '0', '-id3v2_version', '0')
})

/** An ID3v2 tag with something in it. */
function tag(content: Buffer | string, padding = 0): Buffer {
  const body = Buffer.concat([Buffer.from(content), Buffer.alloc(padding)])
  const size = [21, 14, 7, 0].map((shift) => (body.length >> shift) & 0x7f)
  return Buffer.concat([Buffer.from('ID3\x03\x00\x00', 'latin1'), Buffer.from(size), body])
}
const oldTag = Buffer.concat([Buffer.from('TAG'), Buffer.alloc(125, 0x20)])
function apeTag(content: string): Buffer {
  const footer = Buffer.alloc(32)
  footer.write('APETAGEX')
  footer.writeUInt32LE(2000, 8)
  footer.writeUInt32LE(content.length + 32, 12)
  return Buffer.concat([Buffer.from(content), footer])
}

it('has nothing to do without tags', () => {
  expect(plain[0]).toBe(0xff)
  expect(cleanMp3(plain)).toBeUndefined()
})

it.each<[string, Buffer[], Buffer[]]>([
  ['a cover', [tag(Buffer.alloc(50_000, 7))], []],
  ['two tags with empty space', [tag('one', 200), tag('two')], []],
  ['empty space after the tag', [tag('one'), Buffer.alloc(300)], []],
  ['an old tag', [], [oldTag]],
  ['tags at both ends', [tag('one')], [apeTag('some text'), oldTag]],
  ['lyrics', [], [Buffer.from('LYRICSBEGINla la la000019LYRICS200')]],
])('removes %s', (_, before, after) => {
  const clean = cleanMp3(Buffer.concat([...before, plain, ...after]))
  expect(clean?.equals(plain)).toBe(true)
})

it('leaves files alone that it does not understand', () => {
  expect(cleanMp3(Buffer.from('ID3'))).toBeUndefined()
  expect(cleanMp3(Buffer.concat([tag('x'), Buffer.from('RIFF....WAVE')]))).toBeUndefined()
  expect(cleanMp3(Buffer.concat([tag('x'), plain]).subarray(0, 12))).toBeUndefined()
})

it('keeps a comment of iTunes that says how many samples to skip', () => {
  const comment = tag('COMM iTunSMPB 00000000 00000210 00000A2C')
  // The first frame of this file says it, too.
  expect(cleanMp3(Buffer.concat([comment, plain]))?.equals(plain)).toBe(true)
  const size = Math.floor((144 * 96_000) / 44_100)
  const second = [size, size + 1].find((at) => plain[at] === 0xff)!
  expect(cleanMp3(Buffer.concat([comment, plain.subarray(second)]))).toBeUndefined()
})

it('does not change a sample', async () => {
  const withCover = Buffer.concat([tag(Buffer.alloc(9000, 1)), plain, oldTag])
  const [before, after] = await Promise.all([decode(withCover, 'mp3'), decode(cleanMp3(withCover)!, 'mp3')])
  expect(after.channels[0]!.length).toBe(before.channels[0]!.length)
  expect(after).toEqual(before)
})
