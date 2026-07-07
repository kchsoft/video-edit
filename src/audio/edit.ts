function createBuffer(channels: number, length: number, sampleRate: number): AudioBuffer {
  return new AudioBuffer({ numberOfChannels: channels, length: Math.max(1, length), sampleRate })
}

function toSample(buffer: AudioBuffer, seconds: number): number {
  return Math.min(buffer.length, Math.max(0, Math.round(seconds * buffer.sampleRate)))
}

export function cloneBuffer(buffer: AudioBuffer): AudioBuffer {
  const out = createBuffer(buffer.numberOfChannels, buffer.length, buffer.sampleRate)
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    out.copyToChannel(buffer.getChannelData(ch), ch)
  }
  return out
}

/** 선택 구간만 남긴다. */
export function trim(buffer: AudioBuffer, start: number, end: number): AudioBuffer {
  const s = toSample(buffer, start)
  const e = toSample(buffer, end)
  const out = createBuffer(buffer.numberOfChannels, e - s, buffer.sampleRate)
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    out.copyToChannel(buffer.getChannelData(ch).subarray(s, e), ch)
  }
  return out
}

/** 선택 구간을 제거하고 앞뒤를 잇는다. */
export function deleteRange(buffer: AudioBuffer, start: number, end: number): AudioBuffer {
  const s = toSample(buffer, start)
  const e = toSample(buffer, end)
  const out = createBuffer(buffer.numberOfChannels, buffer.length - (e - s), buffer.sampleRate)
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const src = buffer.getChannelData(ch)
    out.copyToChannel(src.subarray(0, s), ch, 0)
    out.copyToChannel(src.subarray(e), ch, s)
  }
  return out
}

/** 구간에 게인 배율을 적용한다. */
export function applyGain(buffer: AudioBuffer, start: number, end: number, gain: number): AudioBuffer {
  const s = toSample(buffer, start)
  const e = toSample(buffer, end)
  const out = cloneBuffer(buffer)
  for (let ch = 0; ch < out.numberOfChannels; ch++) {
    const data = out.getChannelData(ch)
    for (let i = s; i < e; i++) data[i] *= gain
  }
  return out
}

/** 구간에 선형 페이드 인(0→1)을 적용한다. */
export function fadeIn(buffer: AudioBuffer, start: number, end: number): AudioBuffer {
  return applyRamp(buffer, start, end, 0, 1)
}

/** 구간에 선형 페이드 아웃(1→0)을 적용한다. */
export function fadeOut(buffer: AudioBuffer, start: number, end: number): AudioBuffer {
  return applyRamp(buffer, start, end, 1, 0)
}

/** 버퍼 전체를 역방향으로 뒤집는다. */
export function reverseBuffer(buffer: AudioBuffer): AudioBuffer {
  const out = cloneBuffer(buffer)
  for (let ch = 0; ch < out.numberOfChannels; ch++) {
    out.getChannelData(ch).reverse()
  }
  return out
}

/** 구간에 g0→g1로 선형 변화하는 게인 램프를 적용한다. 클립 경계를 걸친 페이드에 사용. */
export function applyRamp(buffer: AudioBuffer, start: number, end: number, g0: number, g1: number): AudioBuffer {
  const s = toSample(buffer, start)
  const e = toSample(buffer, end)
  const out = cloneBuffer(buffer)
  const span = Math.max(1, e - s)
  for (let ch = 0; ch < out.numberOfChannels; ch++) {
    const data = out.getChannelData(ch)
    for (let i = s; i < e; i++) {
      const t = (i - s) / span
      data[i] *= g0 + (g1 - g0) * t
    }
  }
  return out
}
