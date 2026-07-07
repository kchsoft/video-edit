import { Mp3Encoder } from '@breezystack/lamejs'

const BLOCK_SIZE = 1152

function floatToInt16(data: Float32Array): Int16Array {
  const out = new Int16Array(data.length)
  for (let i = 0; i < data.length; i++) {
    const s = Math.max(-1, Math.min(1, data[i]))
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff
  }
  return out
}

/** AudioBuffer를 MP3 Blob으로 인코딩한다. 3채널 이상은 스테레오로 다운믹스. */
export function encodeMp3(buffer: AudioBuffer, kbps = 128): Blob {
  const channels = Math.min(2, buffer.numberOfChannels)
  const encoder = new Mp3Encoder(channels, buffer.sampleRate, kbps)

  const left = floatToInt16(buffer.getChannelData(0))
  const right = channels === 2 ? floatToInt16(buffer.getChannelData(1)) : null

  const chunks: Uint8Array[] = []
  for (let i = 0; i < left.length; i += BLOCK_SIZE) {
    const l = left.subarray(i, i + BLOCK_SIZE)
    const encoded = right
      ? encoder.encodeBuffer(l, right.subarray(i, i + BLOCK_SIZE))
      : encoder.encodeBuffer(l)
    if (encoded.length > 0) chunks.push(new Uint8Array(encoded))
  }
  const flushed = encoder.flush()
  if (flushed.length > 0) chunks.push(new Uint8Array(flushed))

  return new Blob(chunks as BlobPart[], { type: 'audio/mpeg' })
}
