import { trim } from './edit.ts'

/** 보조 트랙(BGM)이 본편보다 길어도 프로젝트 전체 길이를 늘리지 않도록 맞춘다. */
export function fitBufferToDuration(buffer: AudioBuffer, duration: number): AudioBuffer {
  if (duration <= 0) return trim(buffer, 0, 0)
  if (buffer.duration <= duration + 1e-6) return buffer
  return trim(buffer, 0, duration)
}
