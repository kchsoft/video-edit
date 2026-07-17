import { applyGain, applyRamp, reverseBuffer, trim } from './edit'
import type { ColorAdjust } from '../video/color'

/** 클립의 오디오가 원본 동영상 타임라인의 어느 구간([start, end))에서 왔는지. 비디오 컷 편집(내보내기)에 쓰인다.
 *  fileIndex는 여러 동영상을 이어붙였을 때 어느 소스 파일인지(App의 videoFiles 배열 인덱스)를 가리킨다. */
export interface VideoRange {
  start: number
  end: number
  fileIndex: number
}

/** 클립 경계 전환 효과. 왼쪽 클립의 outTransition으로 저장된다. */
export type TransitionType = 'dissolve' | 'fade-black' | 'fade-white' | 'slide' | 'zoom'

export interface Transition {
  type: TransitionType
  /** 초 (0.25~2) */
  duration: number
}

/** 클립별 표시/재생 속성. 잘라내거나 분할해도 조각들이 그대로 물려받는다. */
export interface ClipProps {
  color: ColorAdjust
  /** 배속. 설정 시 오디오 buffer는 이미 피치 보정 스트레치된 상태이고,
   *  videoRange는 원본(1x) 초 단위 그대로라 내보내기 때 이 값으로 프레임 타이밍을 환산한다. */
  speed: number
  rotation: 0 | 90 | 180 | 270
  /** 프로젝트 규격에 맞출 때의 배치: contain=맞춤(검정), blur=맞춤(블러 배경), cover=채움(크롭) */
  fit: 'contain' | 'cover' | 'blur'
}

export const DEFAULT_CLIP_PROPS: ClipProps = {
  color: { brightness: 0, contrast: 0, saturation: 0 },
  speed: 1,
  rotation: 0,
  fit: 'contain',
}

export function clipProps(clip: Clip): ClipProps {
  return clip.props ?? DEFAULT_CLIP_PROPS
}

export function isDefaultClipProps(p: ClipProps | undefined): boolean {
  if (!p) return true
  const c = p.color
  return (
    c.brightness === 0 && c.contrast === 0 && c.saturation === 0 && p.speed === 1 && p.rotation === 0 && p.fit === 'contain'
  )
}

/** 타임라인 위에 놓인 오디오 조각. start는 타임라인 상 위치(초). */
export interface Clip {
  id: number
  buffer: AudioBuffer
  start: number
  /** 이 클립이 원본 동영상에서 온 경우, 그 안에서의 위치. 역재생 등으로 대응이 깨지면 사라진다. */
  videoRange?: VideoRange
  /** 클립별 속성(색보정/배속/회전/배치). 없으면 전부 기본값. */
  props?: ClipProps
  /** 다음 인접 클립으로 넘어가는 전환 효과. 분할/잘라내기 시 원래 끝을 갖는 조각만 물려받는다. */
  outTransition?: Transition
}

let nextId = 1

export function makeClip(
  buffer: AudioBuffer,
  start: number,
  videoRange?: VideoRange,
  props?: ClipProps,
  outTransition?: Transition,
): Clip {
  return { id: nextId++, buffer, start, videoRange, props, outTransition }
}

/** videoRange를 클립 내 상대 구간 [a, b)만큼 잘라낸 결과로 좁힌다.
 *  a, b는 타임라인(출력) 시간 오프셋이므로, 배속 클립은 speed를 곱해 원본(1x) 시간으로 환산한다. */
function sliceVideoRange(clip: Clip, a: number, b: number): VideoRange | undefined {
  const vr = clip.videoRange
  if (!vr) return undefined
  const speed = clipProps(clip).speed
  return { start: vr.start + a * speed, end: vr.start + b * speed, fileIndex: vr.fileIndex }
}

const EPS = 1e-6

function sortClips(clips: Clip[]): Clip[] {
  return [...clips].sort((a, b) => a.start - b.start)
}

export function clipEnd(clip: Clip): number {
  return clip.start + clip.buffer.duration
}

export function totalDuration(clips: Clip[]): number {
  return clips.reduce((max, c) => Math.max(max, clipEnd(c)), 0)
}

/** [s, e) 구간을 잘라내고 빈 공간으로 남긴다. 걸친 클립은 분리된다. */
export function cutRange(clips: Clip[], s: number, e: number): Clip[] {
  const out: Clip[] = []
  for (const clip of clips) {
    const cs = clip.start
    const ce = clipEnd(clip)
    if (e <= cs + EPS || s >= ce - EPS) {
      out.push(clip)
      continue
    }
    if (s > cs + EPS) {
      out.push(makeClip(trim(clip.buffer, 0, s - cs), cs, sliceVideoRange(clip, 0, s - cs), clip.props))
    }
    if (e < ce - EPS) {
      out.push(
        makeClip(trim(clip.buffer, e - cs, ce - cs), e, sliceVideoRange(clip, e - cs, ce - cs), clip.props, clip.outTransition),
      )
    }
  }
  return sortClips(out)
}

/** [s, e) 구간을 삭제하고 뒤쪽 클립들을 당겨서 이어붙인다. */
export function rippleDelete(clips: Clip[], s: number, e: number): Clip[] {
  const gap = e - s
  return sortClips(
    cutRange(clips, s, e).map((c) => (c.start >= e - EPS ? { ...c, start: c.start - gap } : c)),
  )
}

/** 클립을 새 위치로 이동한다. */
export function moveClip(clips: Clip[], id: number, newStart: number): Clip[] {
  return sortClips(clips.map((c) => (c.id === id ? { ...c, start: Math.max(0, newStart) } : c)))
}

/** 여러 클립을 delta초만큼 함께 이동한다 (멀티셀렉션 드래그). */
export function moveClips(clips: Clip[], ids: number[], delta: number): Clip[] {
  const set = new Set(ids)
  return sortClips(clips.map((c) => (set.has(c.id) ? { ...c, start: Math.max(0, c.start + delta) } : c)))
}

/** id 목록의 클립을 삭제한다. 자리는 빈 공간으로 남는다 (undo 가능). */
export function removeClips(clips: Clip[], ids: number[]): Clip[] {
  const set = new Set(ids)
  return clips.filter((c) => !set.has(c.id))
}

/** [s, e) 구간과 겹치는 클립 부분에 게인을 적용한다. */
export function mapGain(clips: Clip[], s: number, e: number, gain: number): Clip[] {
  return clips.map((clip) => {
    const is = Math.max(s, clip.start)
    const ie = Math.min(e, clipEnd(clip))
    if (ie - is <= EPS) return clip
    return { ...clip, buffer: applyGain(clip.buffer, is - clip.start, ie - clip.start, gain) }
  })
}

/** [s, e) 전체 구간 기준의 선형 페이드를 겹치는 클립 부분에 적용한다. 클립 경계를 걸쳐도 이어진다. */
export function mapFade(clips: Clip[], s: number, e: number, rising: boolean): Clip[] {
  const span = Math.max(EPS, e - s)
  const gainAt = (t: number) => {
    const f = (t - s) / span
    return rising ? f : 1 - f
  }
  return clips.map((clip) => {
    const is = Math.max(s, clip.start)
    const ie = Math.min(e, clipEnd(clip))
    if (ie - is <= EPS) return clip
    return {
      ...clip,
      buffer: applyRamp(clip.buffer, is - clip.start, ie - clip.start, gainAt(is), gainAt(ie)),
    }
  })
}

/** t 지점을 지나는 클립을 둘로 쪼갠다. 클립 경계·빈 공간이면 변화 없음. */
export function splitAt(clips: Clip[], t: number): Clip[] {
  return sortClips(
    clips.flatMap((clip) => {
      const cs = clip.start
      const ce = clipEnd(clip)
      if (t <= cs + EPS || t >= ce - EPS) return [clip]
      return [
        makeClip(trim(clip.buffer, 0, t - cs), cs, sliceVideoRange(clip, 0, t - cs), clip.props),
        makeClip(trim(clip.buffer, t - cs, ce - cs), t, sliceVideoRange(clip, t - cs, ce - cs), clip.props, clip.outTransition),
      ]
    }),
  )
}

/** t 지점이 어떤 클립의 내부(경계 제외)에 있는지 여부. 분할 가능 판정에 사용. */
export function canSplitAt(clips: Clip[], t: number): boolean {
  return clips.some((c) => t > c.start + EPS && t < clipEnd(c) - EPS)
}

/** [s, e) 구간을 복사해 0초 기준의 상대 클립 목록으로 반환한다. */
export function copyRange(clips: Clip[], s: number, e: number): Clip[] {
  const out: Clip[] = []
  for (const clip of clips) {
    const is = Math.max(s, clip.start)
    const ie = Math.min(e, clipEnd(clip))
    if (ie - is <= EPS) continue
    out.push(
      makeClip(
        trim(clip.buffer, is - clip.start, ie - clip.start),
        is - s,
        sliceVideoRange(clip, is - clip.start, ie - clip.start),
        clip.props,
        ie >= clipEnd(clip) - EPS ? clip.outTransition : undefined,
      ),
    )
  }
  return sortClips(out)
}

/** 상대 클립 목록을 at 위치에 삽입한다. at 이후의 기존 클립들은 삽입 길이만큼 밀려난다. */
export function insertClips(clips: Clip[], pieces: Clip[], at: number): Clip[] {
  if (pieces.length === 0) return clips
  const span = totalDuration(pieces)
  const shifted = splitAt(clips, at).map((c) => (c.start >= at - EPS ? { ...c, start: c.start + span } : c))
  const placed = pieces.map((p) => makeClip(p.buffer, at + p.start, p.videoRange, p.props, p.outTransition))
  return sortClips([...shifted, ...placed])
}

/** [s, e) 구간을 통째로 역방향으로 뒤집는다. 여러 클립·빈 공간에 걸쳐도 구간 전체가 거울처럼 반전된다. */
export function mapReverse(clips: Clip[], s: number, e: number): Clip[] {
  const pieces: Clip[] = []
  for (const clip of clips) {
    const is = Math.max(s, clip.start)
    const ie = Math.min(e, clipEnd(clip))
    if (ie - is <= EPS) continue
    pieces.push(makeClip(reverseBuffer(trim(clip.buffer, is - clip.start, ie - clip.start)), s + e - ie))
  }
  if (pieces.length === 0) return clips
  return sortClips([...cutRange(clips, s, e), ...pieces])
}

/** 전체 타임라인의 최대 피크가 1.0(0dBFS)이 되도록 게인을 적용한다. */
export function normalize(clips: Clip[]): Clip[] {
  let peak = 0
  for (const clip of clips) {
    for (let ch = 0; ch < clip.buffer.numberOfChannels; ch++) {
      const data = clip.buffer.getChannelData(ch)
      for (let i = 0; i < data.length; i++) {
        const v = Math.abs(data[i])
        if (v > peak) peak = v
      }
    }
  }
  if (peak < EPS || Math.abs(peak - 1) < 1e-3) return clips
  const gain = 1 / peak
  return clips.map((c) => ({ ...c, buffer: applyGain(c.buffer, 0, c.buffer.duration, gain) }))
}

/** 타임라인 전체를 하나의 AudioBuffer로 합친다. 빈 공간은 무음, 겹치는 클립은 합산. */
export function flatten(clips: Clip[]): AudioBuffer {
  const sampleRate = clips[0].buffer.sampleRate
  const channels = Math.max(...clips.map((c) => c.buffer.numberOfChannels))
  const length = Math.max(1, Math.ceil(totalDuration(clips) * sampleRate))
  const out = new AudioBuffer({ numberOfChannels: channels, length, sampleRate })
  for (const clip of clips) {
    const offset = Math.round(clip.start * sampleRate)
    for (let ch = 0; ch < channels; ch++) {
      const src = clip.buffer.getChannelData(Math.min(ch, clip.buffer.numberOfChannels - 1))
      const dst = out.getChannelData(ch)
      const n = Math.min(src.length, length - offset)
      for (let i = 0; i < n; i++) dst[offset + i] += src[i]
    }
  }
  return out
}
