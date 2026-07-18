/** 가사 모드 타이밍 로직 — 재생하며 찍은 시각(stamps)을 자막 항목으로 변환한다. */

/** 마지막 줄의 기본 표시 길이(초) */
export const LAST_LINE_DURATION = 4
/** 이보다 짧은 줄은 만들지 않는다 — 찍기 단계에서 거부해 완료 시 조용히 사라지는 줄을 막는다 */
export const MIN_LINE_DURATION = 0.05

/** t 시각의 찍기를 받아들일지 판정한다. 줄 수를 넘거나, 직전 찍기보다 뒤로 가지 않으면(시킹/루프) 거부. */
export function acceptStamp(stamps: number[], t: number, lineCount: number): boolean {
  if (stamps.length >= lineCount) return false
  return stamps.length === 0 || t > stamps[stamps.length - 1] + MIN_LINE_DURATION
}

export interface LyricLine {
  text: string
  start: number
  end: number
}

/** 찍힌 줄들을 자막 목록으로 바꾼다. 빈 줄은 간주(자막 없음)로 이전 줄만 끝낸다.
 *  한 줄의 끝 = 다음 줄 시작(기본), 마지막 줄은 LAST_LINE_DURATION 또는 duration까지. */
export function lyricsToLines(lines: string[], stamps: number[], duration: number): LyricLine[] {
  const result: LyricLine[] = []
  for (let i = 0; i < stamps.length; i++) {
    if (lines[i] === '') continue
    const start = stamps[i]
    const end = i + 1 < stamps.length ? stamps[i + 1] : Math.min(duration, start + LAST_LINE_DURATION)
    if (end - start > MIN_LINE_DURATION) result.push({ text: lines[i], start, end })
  }
  return result
}
