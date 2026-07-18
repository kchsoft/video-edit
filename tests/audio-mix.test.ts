import assert from 'node:assert/strict'
import test from 'node:test'
import { fitBufferToDuration } from '../src/audio/mix.ts'

class MockAudioBuffer {
  numberOfChannels: number
  length: number
  sampleRate: number
  private channels: Float32Array[]

  constructor(options: { numberOfChannels: number; length: number; sampleRate: number }) {
    this.numberOfChannels = options.numberOfChannels
    this.length = options.length
    this.sampleRate = options.sampleRate
    this.channels = Array.from({ length: options.numberOfChannels }, () => new Float32Array(options.length))
  }

  get duration() {
    return this.length / this.sampleRate
  }

  getChannelData(channel: number) {
    return this.channels[channel]
  }

  copyToChannel(source: Float32Array, channel: number, offset = 0) {
    this.channels[channel].set(source.subarray(0, this.length - offset), offset)
  }
}

Object.assign(globalThis, { AudioBuffer: MockAudioBuffer })

test('보조 트랙이 프로젝트보다 길면 프로젝트 길이에서 자른다', () => {
  const buffer = new AudioBuffer({ numberOfChannels: 1, length: 10, sampleRate: 2 })
  buffer.getChannelData(0).set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])

  const fitted = fitBufferToDuration(buffer, 3)

  assert.equal(fitted.duration, 3)
  assert.deepEqual([...fitted.getChannelData(0)], [0, 1, 2, 3, 4, 5])
})

test('보조 트랙이 프로젝트보다 짧으면 복사하지 않고 그대로 쓴다', () => {
  const buffer = new AudioBuffer({ numberOfChannels: 1, length: 4, sampleRate: 2 })
  assert.equal(fitBufferToDuration(buffer, 3), buffer)
})
