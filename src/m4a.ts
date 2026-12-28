/**
 * AAC files start with some samples that players have to skip. The file says how many, but the
 * `<audio>` element of Safari always skips 2112, like files from Apple need it. The encoder of
 * ffmpeg only adds 1024, so Safari would cut off the first 25 ms of each sound.
 */
export const APPLE_START = 2112
export const FFMPEG_START = 1024
/** What has to be added in front, in samples: silence, or the end of a loop. */
export const MISSING: number = APPLE_START - FFMPEG_START

/** Finds the content of a box in an M4A file by the names of the boxes around it. */
function boxAt(file: Buffer, names: string[]): number | undefined {
  let [at, end] = [0, file.length]
  for (const name of names) {
    let found = false
    while (at + 8 <= end) {
      const size = file.readUInt32BE(at)
      if (file.toString('latin1', at + 4, at + 8) === name) {
        found = true
        end = at + size
        at += 8
        break
      }
      if (size < 8) break
      at += size
    }
    if (!found) return undefined
  }
  return at
}

/** How long a file plays, without the samples that players skip. */
export function playedSeconds(file: Buffer): number | undefined {
  const [list, movie] = [boxAt(file, ['moov', 'trak', 'edts', 'elst']), boxAt(file, ['moov', 'mvhd'])]
  if (list === undefined || movie === undefined) return undefined
  // Version 0 with one entry. Everything else is rare.
  if (file[list] !== 0 || file[movie] !== 0 || file.readUInt32BE(list + 4) !== 1) return undefined
  return file.readUInt32BE(list + 8) / file.readUInt32BE(movie + 12) || undefined
}

/**
 * Tells players to skip what was added in front, too. With `length`, they also stop after that
 * many samples, because a loop has more behind its end.
 */
export function skipStart(file: Buffer, length?: number): Buffer {
  const list = boxAt(file, ['moov', 'trak', 'edts', 'elst'])
  const movie = boxAt(file, ['moov', 'mvhd'])
  const track = boxAt(file, ['moov', 'trak', 'tkhd'])
  // Version 0 with one entry: a duration, and the sample where the sound starts.
  if (
    list === undefined ||
    movie === undefined ||
    track === undefined ||
    file.readUInt32BE(list) !== 0 ||
    file.readUInt32BE(list + 4) !== 1 ||
    file.readInt32BE(list + 12) !== FFMPEG_START
  ) {
    throw new Error('ffmpeg wrote an M4A file with an unknown start')
  }
  file.writeInt32BE(APPLE_START, list + 12)
  // The unit of time is one sample here, because of `-movie_timescale`.
  for (const at of [list + 8, movie + 16, track + 20]) {
    const played = file.readUInt32BE(at) - MISSING
    if (length !== undefined && length > played) throw new Error('ffmpeg wrote an M4A file that is too short')
    file.writeUInt32BE(length ?? played, at)
  }
  return file
}
