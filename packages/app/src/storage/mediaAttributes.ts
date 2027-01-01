import { readMediaAttributes as readLeatherAttributes } from 'leather'
import { lazystream } from 'leather/util'

// Reads the mime-type and dimensions of images and videos with leather, except
// for MP4 and MOV files, as its parser relies on valid ones.
export function readMediaAttributes(data: Buffer) {
  const type = lazystream(data).identifier()
  return type === 'mp4'
    ? readMp4Attributes(data)
    : // PNM files start with their dimensions, and leather is slow at lines:
      readLeatherAttributes(type === 'pnm' ? data.subarray(0, 4096) : data)
}

// Reads the dimensions of the first video track. They are 0 on partial data
// that ends before the track.
function readMp4Attributes(data: Buffer) {
  const brand = data.toString('latin1', 4, 12)
  const mime =
    brand === 'ftypM4V '
      ? 'video/x-m4v'
      : brand === 'ftypqt  '
        ? 'video/quicktime'
        : 'video/mp4'
  let trackHeader: Buffer = Buffer.alloc(0)
  let offset = 0
  while (offset + 8 <= data.length) {
    const type = data.toString('latin1', offset + 4, offset + 8)
    let start = offset + 8
    let size = data.readUInt32BE(offset)
    if (size === 0) {
      // The last box reaches to the end of the file:
      size = data.length - offset
    } else if (size === 1 && start + 8 <= data.length) {
      size = Number(data.readBigUInt64BE(start))
      start += 8
    }
    const end = offset + size
    if (end < start) {
      // The box is smaller than its own header, so the file is invalid:
      break
    }
    if (type === 'tkhd') {
      trackHeader = data.subarray(start, end)
    } else if (
      type === 'hdlr' &&
      data.toString('latin1', start + 8, start + 12) === 'vide'
    ) {
      // Track headers end with the dimensions, as 16.16 fixed-point numbers:
      return {
        mime,
        width: trackHeader.readUInt16BE(trackHeader.length - 8),
        height: trackHeader.readUInt16BE(trackHeader.length - 4)
      }
    }
    // Continue with the first box inside of these, else with the next one:
    offset = ['moov', 'trak', 'mdia'].includes(type) ? start : end
  }
  return { mime, width: 0, height: 0 }
}
