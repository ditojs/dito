import zlib from 'zlib'

// Reads the color space of the ICC profile that a JPEG or PNG image embeds, in
// lower-case: 'gray', 'rgb', 'cmyk'. Like leather, this throws on partial data
// that ends before the profile is found or ruled out.
export function readColorProfile(data: Buffer) {
  const readJpegProfile = () => {
    let offset = 2
    while (true) {
      const marker = data.readUInt16BE(offset)
      const start = offset + 4
      if (
        marker === 0xffe2 &&
        take(data, start, start + 13).equals(jpegProfileSignature)
      ) {
        return data.subarray(start + 14)
      } else if (marker === 0xffda || marker >> 8 !== 0xff) {
        // Profiles come before the image data, which starts at `SOS`:
        return null
      }
      offset += 2 + data.readUInt16BE(offset + 2)
    }
  }

  const readPngProfile = () => {
    let offset = 8
    while (true) {
      const length = data.readUInt32BE(offset)
      const start = offset + 8
      const type = take(data, offset + 4, start).toString('latin1')
      if (type === 'iCCP') {
        // Skip the profile name, its null terminator and the compression
        // method, and only inflate the start of the profile: its header is
        // all we need, and compressed data can expand a thousandfold.
        const chunk = data.subarray(start, start + length)
        const profileStart = chunk.indexOf(0) + 2
        return zlib.inflateSync(
          chunk.subarray(profileStart, profileStart + 1024),
          { finishFlush: zlib.constants.Z_SYNC_FLUSH }
        )
      } else if (['PLTE', 'IDAT', 'IEND'].includes(type)) {
        // Profiles come before the palette and the image data:
        return null
      }
      offset += 12 + length
    }
  }

  const profile = take(data, 0, 2).equals(jpegSignature)
    ? readJpegProfile()
    : take(data, 0, 8).equals(pngSignature)
      ? readPngProfile()
      : null
  // The color space is at offset 16 of the profile's header:
  return profile
    ? take(profile, 16, 20).toString('latin1').trim().toLowerCase()
    : null
}

function take(data: Buffer, start: number, end: number) {
  if (end > data.length) {
    throw new RangeError('Unable to read color profile from partial data')
  }
  return data.subarray(start, end)
}

const jpegSignature = Buffer.from([0xff, 0xd8])
// The header of profiles that span multiple segments is in the first:
const jpegProfileSignature = Buffer.from('ICC_PROFILE\0\x01')
const pngSignature = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a
])
