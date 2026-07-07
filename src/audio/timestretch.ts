function hannWindow(size: number): Float32Array {
  const w = new Float32Array(size)
  for (let i = 0; i < size; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1))
  return w
}

/** [candidate, candidate+len) 구간과 [reference, reference+len) 구간의 정규화 상호상관도. */
function correlation(a: Float32Array, aStart: number, b: Float32Array, bStart: number, len: number): number {
  let sum = 0
  let energyA = 0
  let energyB = 0
  for (let i = 0; i < len; i++) {
    const va = a[aStart + i] ?? 0
    const vb = b[bStart + i] ?? 0
    sum += va * vb
    energyA += va * va
    energyB += vb * vb
  }
  const denom = Math.sqrt(energyA * energyB)
  return denom > 1e-9 ? sum / denom : 0
}

/**
 * 피치를 유지한 채 재생 속도만 바꾼다(WSOLA: 상호상관으로 이어붙일 위치를 찾아
 * 위상이 어긋나지 않게 겹쳐 더하는 시간 신축).
 * speed > 1이면 빨라지며(길이 감소), speed < 1이면 느려진다(길이 증가).
 */
export function timeStretch(buffer: AudioBuffer, speed: number): AudioBuffer {
  if (Math.abs(speed - 1) < 1e-6) return buffer

  const frameSize = 2048
  const synthesisHop = frameSize / 4
  const analysisHopNominal = synthesisHop * speed
  const searchRadius = 64
  const corrLen = 128
  const window = hannWindow(frameSize)

  const channels = buffer.numberOfChannels
  const outputLength = Math.max(1, Math.ceil(buffer.length / speed))
  const output = new AudioBuffer({ numberOfChannels: channels, length: outputLength, sampleRate: buffer.sampleRate })

  for (let ch = 0; ch < channels; ch++) {
    const input = buffer.getChannelData(ch)
    const out = output.getChannelData(ch)
    const weight = new Float32Array(outputLength)

    let synthesisPos = 0
    let analysisPosNominal = 0
    let prevChosenStart: number | null = null

    while (synthesisPos < outputLength) {
      const naturalPos = Math.round(analysisPosNominal)
      let chosenStart = naturalPos

      // 이전 프레임과 자연스럽게 이어지는 지점을 탐색(위상 정렬).
      if (prevChosenStart !== null) {
        const reference = input
        const referenceStart = prevChosenStart + synthesisHop
        let bestScore = -Infinity
        let bestOffset = 0
        for (let d = -searchRadius; d <= searchRadius; d++) {
          const candidate = naturalPos + d
          if (candidate < 0) continue
          const score = correlation(input, candidate, reference, referenceStart, corrLen)
          if (score > bestScore) {
            bestScore = score
            bestOffset = d
          }
        }
        chosenStart = naturalPos + bestOffset
      }
      if (chosenStart >= input.length) break

      for (let i = 0; i < frameSize; i++) {
        const srcIndex = chosenStart + i
        const dstIndex = synthesisPos + i
        if (srcIndex >= input.length || dstIndex >= outputLength) continue
        const w = window[i]
        out[dstIndex] += input[srcIndex] * w
        weight[dstIndex] += w
      }

      prevChosenStart = chosenStart
      analysisPosNominal += analysisHopNominal
      synthesisPos += synthesisHop
    }

    for (let i = 0; i < outputLength; i++) {
      if (weight[i] > 1e-6) out[i] /= weight[i]
    }
  }

  return output
}
