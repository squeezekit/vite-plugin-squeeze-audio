/** Removes what is not sound from MP3 files, such as cover images. No sample changes. */

/** Whether an MP3 frame starts here: 11 bits that are set, and a version, layer and rate that exist. */
function isFrame(file: Buffer, at: number): boolean {
  if (at + 4 > file.length || file[at] !== 0xff) return false
  const [second, third] = [file[at + 1]!, file[at + 2]!]
  return (
    (second & 0xe0) === 0xe0 &&
    (second & 0x18) !== 0x08 &&
    (second & 0x06) === 0x02 &&
    third >> 4 !== 0x0f &&
    third >> 4 !== 0 &&
    (third & 0x0c) !== 0x0c
  )
}

const textAt = (file: Buffer, start: number, length: number): string =>
  start < 0 ? '' : file.toString('latin1', start, start + length)

/** The size of an ID3v2 tag at the start, or 0. */
function headSize(file: Buffer, at: number): number {
  if (textAt(file, at, 3) !== 'ID3' || at + 10 > file.length) return 0
  const size = [6, 7, 8, 9].reduce((sum, i) => sum * 128 + (file[at + i]! & 0x7f), 0)
  const footer = file[at + 5]! & 0x10 ? 10 : 0
  return 10 + size + footer
}

/** The size of a tag that ends here, or 0. */
function tailSize(file: Buffer, end: number): number {
  if (textAt(file, end - 128, 3) === 'TAG') return 128
  if (textAt(file, end - 32, 8) === 'APETAGEX') {
    const hasHeader = file[end - 32 + 23]! & 0x80 ? 32 : 0
    return file.readUInt32LE(end - 32 + 12) + hasHeader
  }
  if (textAt(file, end - 9, 9) === 'LYRICS200') return Number(textAt(file, end - 15, 6)) + 15
  return 0
}

/** The sound of an MP3 file without tags, or nothing when there is nothing to remove. */
export function cleanMp3(file: Buffer): Buffer | undefined {
  let start = 0
  for (let size = headSize(file, start); size > 0; size = headSize(file, start)) start += size
  const tags = file.subarray(0, start)
  // Some programs leave empty space behind the tag.
  if (start > 0) while (file[start] === 0) start++
  let end = file.length
  for (let size = tailSize(file, end); size > 0; size = tailSize(file, end)) end -= size
  if (start === 0 && end === file.length) return undefined
  if (end <= start || !isFrame(file, start)) return undefined
  // iTunes writes into a comment how many samples to skip. Others use the first frame for it.
  const hasInfo = /Xing|Info/.test(textAt(file, start, 200))
  if (!hasInfo && tags.includes('iTunSMPB')) return undefined
  return file.subarray(start, end)
}
