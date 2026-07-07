/** 전체 채널 평균 RMS를 dBFS로 측정한다(EBU R128 같은 정밀 라우드니스 측정 대신 단순화된 근사치). */
export function measureLoudnessDb(buffer: AudioBuffer): number {
  let sumSquares = 0
  let count = 0
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const data = buffer.getChannelData(ch)
    for (let i = 0; i < data.length; i++) {
      sumSquares += data[i] * data[i]
      count++
    }
  }
  const rms = Math.sqrt(sumSquares / Math.max(1, count))
  return 20 * Math.log10(Math.max(rms, 1e-9))
}

/** currentDb를 targetDb로 맞추는 데 필요한 배율 게인. */
export function gainForTargetDb(currentDb: number, targetDb: number): number {
  return Math.pow(10, (targetDb - currentDb) / 20)
}
