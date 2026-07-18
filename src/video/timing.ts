export interface TimeRange {
  start: number
  end: number
}

export interface TimedSample {
  timestamp: number
  duration: number
}

export interface OutputSampleWindow {
  /** 출력 타임라인의 프레임 시작 시각 */
  timestamp: number
  /** 출력 타임라인의 프레임 길이 */
  duration: number
  /** 컷 경계를 반영한 실제 소스 시작 시각 */
  sourceTimestamp: number
}

export interface TimelineSpan {
  id: number
  start: number
  duration: number
}

export interface SourceMappedSpan {
  start: number
  duration: number
  sourceStart: number
  sourceEnd: number
  fileIndex: number
}

/** 단일 클립이 원본 첫 영상의 전체 구간과 그대로 대응하는지 확인한다.
 *  sourceDuration(비디오 트랙 길이) 비교는 별도의 느슨한 오차를 쓴다 — sourceEnd는 오디오 트랙
 *  길이에서 오는데, 일반 mp4는 AAC 프라이밍 등으로 A/V 트랙 길이가 수십 ms 어긋나는 게 보통이라
 *  1ms 오차로는 편집 안 한 파일도 패스스루에서 탈락한다. 의도적인 꼬리 컷만 걸러내면 된다. */
export function isUntouchedSource(
  spans: SourceMappedSpan[],
  sourceDuration: number,
  epsilon = 1e-3,
  durationEpsilon = 0.25,
): boolean {
  if (spans.length !== 1) return false
  const span = spans[0]
  return (
    span.fileIndex === 0 &&
    Math.abs(span.start) < epsilon &&
    Math.abs(span.sourceStart) < epsilon &&
    Math.abs(span.sourceEnd - sourceDuration) < durationEpsilon &&
    Math.abs(span.sourceEnd - span.sourceStart - span.duration) < epsilon
  )
}

/** 타임라인 커서를 재배치·배속된 클립의 원본 파일 시각으로 환산한다. */
export function mapTimelineToSourceTime(
  timelineTime: number,
  clipStart: number,
  sourceStart: number,
  speed: number,
): number {
  return sourceStart + (timelineTime - clipStart) * speed
}

/** 단일 비디오 트랙에서 동시에 표시될 수 없는 첫 겹침 쌍을 찾는다. */
export function findFirstOverlap(spans: TimelineSpan[], epsilon = 1e-6): [number, number] | null {
  const sorted = [...spans].sort((a, b) => a.start - b.start)
  let furthest: TimelineSpan | undefined
  let furthestEnd = -Infinity
  for (const span of sorted) {
    if (furthest && span.start < furthestEnd - epsilon) return [furthest.id, span.id]
    const end = span.start + span.duration
    if (end > furthestEnd) {
      furthest = span
      furthestEnd = end
    }
  }
  return null
}

/**
 * 디코더가 반환한 프레임 구간과 소스 컷 범위의 교집합을 출력 시간축으로 옮긴다.
 * VideoSampleSink는 start 직전 프레임도 반환하므로 첫/마지막 프레임을 반드시 잘라야 한다.
 */
export function mapSampleWindow(
  sample: TimedSample,
  sourceRange: TimeRange,
  outputStart: number,
  speed: number,
): OutputSampleWindow | null {
  const sourceTimestamp = Math.max(sample.timestamp, sourceRange.start)
  const sourceEnd = Math.min(sample.timestamp + sample.duration, sourceRange.end)
  if (sourceEnd <= sourceTimestamp || speed <= 0) return null
  return {
    timestamp: outputStart + (sourceTimestamp - sourceRange.start) / speed,
    duration: (sourceEnd - sourceTimestamp) / speed,
    sourceTimestamp,
  }
}
