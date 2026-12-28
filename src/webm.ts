/**
 * ffmpeg cannot write how much of an Opus file players have to skip, so loops need their own
 * WebM file. It has one track, and only what players read.
 * @see https://www.webmproject.org/docs/container/
 */

/** Samples per second in Opus. */
const RATE = 48_000
/** Samples in one packet, which is 20 ms. */
const PACKET = 960
/** Packets in one cluster. Players can jump to the start of each one, which is every 5 seconds. */
const CLUSTER = 250
/** Players that jump into a sound have to decode this much before, in nanoseconds. */
const PRE_ROLL = 80_000_000

type Part = Buffer | string | number

/** The length of an element, or a number, in as few bytes as possible. */
function sizeOf(value: number): Buffer {
  let bytes = 1
  // All bits together mean that the length is not known.
  while (value >= 2 ** (7 * bytes) - 1) bytes++
  const size = Buffer.alloc(bytes)
  size.writeUIntBE(value, 0, bytes)
  size[0]! |= 0x80 >> (bytes - 1)
  return size
}

function whole(value: number): Buffer {
  let bytes = 1
  while (value >= 2 ** (8 * bytes)) bytes++
  const number = Buffer.alloc(bytes)
  number.writeUIntBE(value, 0, bytes)
  return number
}

function float(value: number): Buffer {
  const number = Buffer.alloc(8)
  number.writeDoubleBE(value)
  return number
}

/** An element of WebM: its id, its length and its content. */
function element(id: number, ...parts: Part[]): Buffer {
  const content = Buffer.concat(
    parts.map((part) =>
      typeof part === 'number' ? whole(part) : typeof part === 'string' ? Buffer.from(part) : part,
    ),
  )
  return Buffer.concat([whole(id), sizeOf(content.length), content])
}

const nanoseconds = (samples: number): number => Math.round((samples * 1e9) / RATE)

/** Takes the packets out of an Ogg file with one track. */
export function packetsOf(ogg: Buffer): Buffer[] {
  const packets: Buffer[] = []
  let parts: Buffer[] = []
  let at = 0
  while (at < ogg.length) {
    if (ogg.toString('latin1', at, at + 4) !== 'OggS') throw new Error('ffmpeg wrote a broken Ogg file')
    const count = ogg[at + 26]!
    const sizes = ogg.subarray(at + 27, at + 27 + count)
    at += 27 + count
    for (const size of sizes) {
      parts.push(ogg.subarray(at, at + size))
      at += size
      // A packet can continue on the next page.
      if (size === 255) continue
      packets.push(Buffer.concat(parts))
      parts = []
    }
  }
  return packets
}

/** How many samples players skip at the start, as an Ogg file with Opus says it. */
export const skipOf = (head: Buffer): number => head.readUInt16LE(10)

/** Writes a WebM file with Opus that plays `length` samples, after the first `skip` ones. */
export function writeWebm(head: Buffer, packets: Buffer[], skip: number, length: number): Buffer {
  const count = Math.ceil((skip + length) / PACKET)
  if (packets.length < count) throw new Error('ffmpeg wrote too few packets')
  const extra = count * PACKET - skip - length
  const block = (i: number, first: number): Buffer => {
    const isCut = i === count - 1 && extra > 0
    const start = Buffer.alloc(4)
    start[0] = 0x81 // the number of the track
    start.writeInt16BE((i - first) * 20, 1)
    start[3] = isCut ? 0 : 0x80 // players can start here
    const data = Buffer.concat([start, packets[i]!])
    if (!isCut) return element(0xa3, data) // SimpleBlock
    const discard = Buffer.alloc(4)
    discard.writeInt32BE(nanoseconds(extra))
    return element(0xa0, element(0xa1, data), element(0x75a2, discard)) // BlockGroup, DiscardPadding
  }
  const clusters: Buffer[] = []
  for (let first = 0; first < count; first += CLUSTER) {
    const size = Math.min(CLUSTER, count - first)
    const blocks = Array.from({ length: size }, (_, i) => block(first + i, first))
    clusters.push(element(0x1f43b675, element(0xe7, first * 20), ...blocks)) // Cluster, Timestamp
  }

  const codec = Buffer.from(head)
  codec.writeUInt16LE(skip, 10)
  const about = Buffer.concat([
    // Info: TimestampScale (1 ms), MuxingApp, WritingApp, Duration
    element(
      0x1549a966,
      element(0x2ad7b1, 1_000_000),
      element(0x4d80, 'SqueezeKit'),
      element(0x5741, 'SqueezeKit'),
      element(0x4489, float((length * 1000) / RATE)),
    ),
    // Tracks → TrackEntry: number, UID, no lacing, codec, CodecDelay, SeekPreRoll, audio
    element(
      0x1654ae6b,
      element(
        0xae,
        element(0xd7, 1),
        element(0x73c5, 1),
        element(0x9c, 0),
        element(0x86, 'A_OPUS'),
        element(0x63a2, codec),
        element(0x56aa, nanoseconds(skip)),
        element(0x56bb, PRE_ROLL),
        element(0x83, 2),
        element(0xe1, element(0x9f, codec[9]!), element(0xb5, float(RATE))),
      ),
    ),
  ])
  /** The places of the clusters. Each position has 4 bytes, so the size is known before. */
  const cues = (start: number): Buffer => {
    let at = start
    const points = clusters.map((cluster, i) => {
      const position = Buffer.alloc(4)
      position.writeUInt32BE(at)
      at += cluster.length
      const place = element(0xb7, element(0xf7, 1), element(0xf1, position))
      return element(0xbb, element(0xb3, i * CLUSTER * 20), place)
    })
    return element(0x1c53bb6b, ...points)
  }
  const places = cues(about.length + cues(0).length)
  return Buffer.concat([
    element(
      0x1a45dfa3,
      element(0x4286, 1),
      element(0x42f7, 1),
      element(0x42f2, 4),
      element(0x42f3, 8),
      element(0x4282, 'webm'),
      element(0x4287, 4),
      element(0x4285, 2),
    ),
    element(0x18538067, about, places, ...clusters),
  ])
}
