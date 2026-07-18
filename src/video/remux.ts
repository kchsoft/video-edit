import {
  Input,
  Output,
  ALL_FORMATS,
  BlobSource,
  Mp4OutputFormat,
  BufferTarget,
  EncodedPacketSink,
  EncodedVideoPacketSource,
  AudioBufferSource,
  VideoSampleSink,
  VideoSampleSource,
  VideoSample,
  QUALITY_HIGH,
} from 'mediabunny'
import { clipProps, totalDuration, type Clip, type TransitionType } from '../audio/timeline'
import { drawSubtitles, ensureFontsLoaded, subtitlesAt, type Subtitle } from './subtitle'
import { drawImageOverlays, prepareImages, type ImageOverlay } from './imageOverlay'
import { isDefaultColor, toCssFilter } from './color'
import type { ProjectBackground } from '../store/projectStore'
import { findFirstOverlap, isUntouchedSource, mapSampleWindow } from './timing'

/** 웹폰트가 그려지는 캔버스 — document 폰트 셋 접근이 보장되는 일반 캔버스를 쓴다. */
function makeCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas
}

/** 프로젝트 규격. 모든 클립은 내보내기 시 이 해상도로 정규화된다. */
export interface ProjectSpec {
  width: number
  height: number
}

/** 내보내기 진행률/취소. cancelled를 true로 바꾸면 다음 프레임에서 중단된다. */
export interface ExportControl {
  onProgress?: (fraction: number) => void
  signal?: { cancelled: boolean }
}

export interface ExportLayers {
  subtitles?: Subtitle[]
  images?: ImageOverlay[]
}

function checkCancel(control?: ExportControl) {
  if (control?.signal?.cancelled) throw new DOMException('내보내기가 취소되었습니다.', 'AbortError')
}

/** 동영상 파일이 (디코딩 가능한) 비디오 트랙을 갖고 있는지 확인한다. */
export async function hasVideoTrack(file: File): Promise<boolean> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS })
  try {
    const videoTrack = await input.getPrimaryVideoTrack()
    return videoTrack !== null && (await videoTrack.canDecode())
  } catch {
    return false
  } finally {
    input.dispose()
  }
}

/** 동영상의 표시 해상도(회전 메타데이터 반영)를 읽는다. 프로젝트 규격의 기본값이 된다. */
export async function getVideoSpec(file: File): Promise<ProjectSpec> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS })
  try {
    const track = await input.getPrimaryVideoTrack()
    if (!track) throw new Error('이 파일에서 비디오 트랙을 찾을 수 없습니다.')
    const [width, height] = await Promise.all([track.getDisplayWidth(), track.getDisplayHeight()])
    return { width, height }
  } finally {
    input.dispose()
  }
}

/** 패스스루 판정에 필요한 원본 비디오 트랙의 실제 길이를 읽는다. */
export async function getVideoDuration(file: File): Promise<number> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS })
  try {
    const track = await input.getPrimaryVideoTrack()
    if (!track) throw new Error('이 파일에서 비디오 트랙을 찾을 수 없습니다.')
    return await track.computeDuration()
  } finally {
    input.dispose()
  }
}

/**
 * 원본 동영상의 비디오 트랙은 재인코딩 없이 그대로 복사(컨테이너 레벨 mux)하고,
 * 오디오 트랙만 주어진 AudioBuffer로 새로 인코딩해 교체한 mp4를 만든다.
 */
export async function muxAudioIntoVideo(videoFile: File, audio: AudioBuffer, control?: ExportControl): Promise<Blob> {
  const input = new Input({ source: new BlobSource(videoFile), formats: ALL_FORMATS })
  let output: Output<Mp4OutputFormat, BufferTarget> | null = null
  let finalized = false
  try {
    const videoTrack = await input.getPrimaryVideoTrack()
    if (!videoTrack) throw new Error('이 파일에서 비디오 트랙을 찾을 수 없습니다.')
    if (!(await videoTrack.canDecode())) {
      throw new Error('이 비디오의 코덱은 브라우저에서 지원되지 않습니다.')
    }

    const codec = await videoTrack.getCodec()
    const decoderConfig = await videoTrack.getDecoderConfig()
    if (!codec || !decoderConfig) throw new Error('비디오 코덱 정보를 읽을 수 없습니다.')
    const rotation = await videoTrack.getRotation()

    output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() })
    const videoSource = new EncodedVideoPacketSource(codec)
    output.addVideoTrack(videoSource, { rotation })
    const audioSource = new AudioBufferSource({ codec: 'aac', bitrate: 128_000 })
    output.addAudioTrack(audioSource)
    await output.start()

    const sink = new EncodedPacketSink(videoTrack)
    let first = true
    for await (const packet of sink.packets()) {
      checkCancel(control)
      await videoSource.add(packet, first ? { decoderConfig } : undefined)
      first = false
    }

    checkCancel(control)
    await audioSource.add(audio)
    checkCancel(control)
    await output.finalize()
    finalized = true
    checkCancel(control)

    const buffer = output.target.buffer
    if (!buffer) throw new Error('내보내기 결과를 생성하지 못했습니다.')
    return new Blob([buffer], { type: 'video/mp4' })
  } finally {
    input.dispose()
    if (output && !finalized) await output.cancel().catch(() => {})
  }
}

/** clips가 원본 동영상을 자르거나 재배치하지 않은, 열었을 때 그대로의 단일 클립인지 확인한다. */
export function isUntouchedVideo(clips: Clip[], sourceDuration: number): boolean {
  if (clips.some((c) => !c.videoRange)) return false
  return isUntouchedSource(
    clips.map((c) => ({
      start: c.start,
      duration: c.buffer.duration,
      sourceStart: c.videoRange!.start,
      sourceEnd: c.videoRange!.end,
      fileIndex: c.videoRange!.fileIndex,
    })),
    sourceDuration,
  )
}

/* ── 전환(트랜지션) ──────────────────────────────── */

/** 클립 k와 다음 클립이 인접하고 전환이 설정돼 있을 때의 실제 전환 길이(출력 시간 기준). */
function boundaryFade(a: Clip, b: Clip | undefined): number {
  if (!b || !a.outTransition) return 0
  const adjacent = Math.abs(b.start - (a.start + a.buffer.duration)) < 1e-3
  if (!adjacent) return 0
  return Math.min(a.outTransition.duration, a.buffer.duration / 2, b.buffer.duration / 2)
}

/** 전환 구간 프레임 합성: 이미 프로젝트 규격으로 그려진 A/B 프레임을 진행도 p(0→1)로 조합한다. */
function composeTransition(
  ctx: CanvasRenderingContext2D,
  type: TransitionType,
  frameA: HTMLCanvasElement,
  frameB: HTMLCanvasElement,
  p: number,
  w: number,
  h: number,
) {
  switch (type) {
    case 'dissolve':
      ctx.drawImage(frameA, 0, 0)
      ctx.globalAlpha = p
      ctx.drawImage(frameB, 0, 0)
      ctx.globalAlpha = 1
      break
    case 'fade-black':
    case 'fade-white': {
      const color = type === 'fade-black' ? '#000' : '#fff'
      ctx.drawImage(p < 0.5 ? frameA : frameB, 0, 0)
      ctx.globalAlpha = p < 0.5 ? p * 2 : (1 - p) * 2
      ctx.fillStyle = color
      ctx.fillRect(0, 0, w, h)
      ctx.globalAlpha = 1
      break
    }
    case 'slide':
      // 푸시: A가 왼쪽으로 밀려나가고 B가 오른쪽에서 들어온다
      ctx.drawImage(frameA, -p * w, 0)
      ctx.drawImage(frameB, (1 - p) * w, 0)
      break
    case 'zoom': {
      // A는 확대되며 사라지고 B는 확대 상태에서 원래 크기로
      const sa = 1 + 0.15 * p
      ctx.save()
      ctx.translate(w / 2, h / 2)
      ctx.scale(sa, sa)
      ctx.drawImage(frameA, -w / 2, -h / 2)
      ctx.restore()
      const sb = 1.15 - 0.15 * p
      ctx.globalAlpha = p
      ctx.save()
      ctx.translate(w / 2, h / 2)
      ctx.scale(sb, sb)
      ctx.drawImage(frameB, -w / 2, -h / 2)
      ctx.restore()
      ctx.globalAlpha = 1
      break
    }
  }
}

/**
 * 전환 겹침을 반영해 편집 오디오를 조립한다. 각 클립은 앞 경계 전환들의 누적만큼 앞당겨 배치되고,
 * 겹치는 전환 구간은 선형 크로스페이드로 섞인다 (영상 프레임 배치와 같은 시간축 — A/V 싱크 보장).
 * bgm은 0초부터 전체 길이에 맞춰 얹는다.
 */
function assembleAudioWithTransitions(sorted: Clip[], bgm: AudioBuffer | null): AudioBuffer {
  const sampleRate = sorted[0].buffer.sampleRate
  const channels = Math.max(...sorted.map((c) => c.buffer.numberOfChannels), bgm?.numberOfChannels ?? 1)

  // 각 클립의 출력 시작 위치: 앞 경계들의 전환 길이 합만큼 앞당겨진다
  const fadeAfter = sorted.map((c, i) => boundaryFade(c, sorted[i + 1]))
  const outStarts: number[] = []
  let acc = 0
  for (let i = 0; i < sorted.length; i++) {
    outStarts.push(sorted[i].start - acc)
    acc += fadeAfter[i]
  }

  const last = sorted.length - 1
  const outDuration = outStarts[last] + sorted[last].buffer.duration
  const length = Math.max(1, Math.ceil(outDuration * sampleRate))
  const out = new AudioBuffer({ numberOfChannels: channels, length, sampleRate })

  const mix = (buffer: AudioBuffer, atSec: number, fadeIn: number, fadeOut: number) => {
    const offset = Math.round(atSec * sampleRate)
    const n = Math.min(buffer.length, length - offset)
    const fadeInN = Math.round(fadeIn * sampleRate)
    const fadeOutStart = buffer.length - Math.round(fadeOut * sampleRate)
    for (let ch = 0; ch < channels; ch++) {
      const src = buffer.getChannelData(Math.min(ch, buffer.numberOfChannels - 1))
      const dst = out.getChannelData(ch)
      for (let i = 0; i < n; i++) {
        let gain = 1
        if (i < fadeInN) gain = i / fadeInN
        if (i >= fadeOutStart && fadeOut > 0) gain = Math.min(gain, (buffer.length - i) / (buffer.length - fadeOutStart))
        dst[offset + i] += src[i] * gain
      }
    }
  }

  for (let i = 0; i < sorted.length; i++) {
    mix(sorted[i].buffer, outStarts[i], i > 0 ? fadeAfter[i - 1] : 0, fadeAfter[i])
  }
  if (bgm) mix(bgm, 0, 0, 0)
  return out
}

/* ── 재인코딩 내보내기 ───────────────────────────── */

/**
 * clips의 videoRange 정보로 원본 동영상(들)에서 필요한 프레임만 디코딩해 프로젝트 순서대로
 * 다시 인코딩한다. 모든 프레임은 spec 캔버스에 클립별 속성(회전/배치/색보정)으로 합성되며,
 * 클립 경계 전환(outTransition), 이미지 오버레이, 자막이 함께 그려진다.
 * 오디오는 전환 겹침과 같은 시간축으로 조립돼 A/V 싱크가 유지된다.
 */
export async function reencodeVideoWithClips(
  videoFiles: File[],
  clips: Clip[],
  bgm: AudioBuffer | null,
  spec: ProjectSpec,
  layers?: ExportLayers,
  control?: ExportControl,
): Promise<Blob> {
  if (clips.length === 0) throw new Error('내보낼 비디오 클립이 없습니다.')
  const overlapTolerance = Math.max(...clips.map((c) => 1 / c.buffer.sampleRate)) + 1e-6
  const overlap = findFirstOverlap(
    clips.map((c) => ({ id: c.id, start: c.start, duration: c.buffer.duration })),
    overlapTolerance,
  )
  if (overlap) {
    throw new Error('비디오 클립이 서로 겹쳐 있어 내보낼 수 없습니다. 타임라인에서 클립이 겹치지 않게 옮겨 주세요.')
  }
  if (clips.some((c) => !c.videoRange)) {
    throw new Error(
      '역재생 등으로 원본 영상과의 연결이 끊어진 구간이 있어 비디오로 내보낼 수 없습니다. 해당 구간을 제거하거나 오디오로만 내보내 주세요.',
    )
  }
  const subtitles = layers?.subtitles ?? []
  if (subtitles.length > 0) await ensureFontsLoaded(subtitles)
  const images = await prepareImages(layers?.images ?? [])
  const inputs: Input[] = []
  let output: Output<Mp4OutputFormat, BufferTarget> | null = null
  let finalized = false

  try {
    const tracks = await Promise.all(
      videoFiles.map(async (file) => {
      const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS })
      inputs.push(input)
      const videoTrack = await input.getPrimaryVideoTrack()
      if (!videoTrack) throw new Error('이 파일에서 비디오 트랙을 찾을 수 없습니다.')
      if (!(await videoTrack.canDecode())) {
        throw new Error('이 비디오의 코덱은 브라우저에서 지원되지 않습니다.')
      }
      return videoTrack
      }),
    )
    const sinks = tracks.map((track) => new VideoSampleSink(track))

  output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() })
  const videoSource = new VideoSampleSource({ codec: 'avc', bitrate: QUALITY_HIGH })
  output.addVideoTrack(videoSource)
  const audioSource = new AudioBufferSource({ codec: 'aac', bitrate: 128_000 })
  output.addAudioTrack(audioSource)
  await output.start()

  const sorted = [...clips].sort((a, b) => a.start - b.start)
  const fadeAfter = sorted.map((c, i) => boundaryFade(c, sorted[i + 1]))
  const totalOut = totalDuration(sorted) - fadeAfter.reduce((a, b) => a + b, 0)

  /** 소스 프레임을 클립 속성(회전/배치/색보정)대로 그린 프로젝트 규격 프레임을 만든다. */
  const renderClipFrame = (sample: VideoSample, clip: Clip): HTMLCanvasElement => {
    const canvas = makeCanvas(spec.width, spec.height)
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, spec.width, spec.height)
    const p = clipProps(clip)
    const sw = sample.displayWidth
    const sh = sample.displayHeight
    const rotated90 = p.rotation === 90 || p.rotation === 270
    const rw = rotated90 ? sh : sw
    const rh = rotated90 ? sw : sh
    const coverScale = Math.max(spec.width / rw, spec.height / rh)
    const containScale = Math.min(spec.width / rw, spec.height / rh)

    const drawAt = (scale: number) => {
      const dw = sw * scale
      const dh = sh * scale
      ctx.save()
      ctx.translate(spec.width / 2, spec.height / 2)
      ctx.rotate((p.rotation * Math.PI) / 180)
      if (!isDefaultColor(p.color)) ctx.filter = toCssFilter(p.color)
      sample.draw(ctx, -dw / 2, -dh / 2, dw, dh)
      ctx.restore()
    }

    if (p.fit === 'cover') {
      drawAt(coverScale)
    } else {
      if (p.fit === 'blur' && containScale < coverScale - 1e-6) {
        // 빈 영역을 흐린 확대본으로 채운다 (릴스 스타일)
        ctx.save()
        ctx.filter = 'blur(24px)'
        const dw = sw * coverScale * 1.1
        const dh = sh * coverScale * 1.1
        ctx.translate(spec.width / 2, spec.height / 2)
        ctx.rotate((p.rotation * Math.PI) / 180)
        sample.draw(ctx, -dw / 2, -dh / 2, dw, dh)
        ctx.restore()
      }
      drawAt(containScale)
    }
    return canvas
  }

  let lastProgress = 0
  const report = (t: number) => {
    if (!control?.onProgress) return
    const f = Math.min(0.99, t / totalOut)
    if (f - lastProgress >= 0.01) {
      lastProgress = f
      control.onProgress(f)
    }
  }

  let shift = 0
  for (let i = 0; i < sorted.length; i++) {
    const clip = sorted[i]
    const range = clip.videoRange!
    const speed = clipProps(clip).speed
    const sink = sinks[range.fileIndex]
    const nextClip = sorted[i + 1]
    const fadeInLen = i > 0 ? fadeAfter[i - 1] : 0
    const fadeOutLen = fadeAfter[i]
    const transition = clip.outTransition
    const srcFadeIn = fadeInLen * speed
    const srcFadeOut = fadeOutLen * speed
    const fadeOutStartSrc = range.end - srcFadeOut

    // 이 클립의 전환된 앞부분은 이전 클립의 꼬리 루프에서 이미 합성해 출력했으므로 건너뛴다.
    const clipOutStart = clip.start - shift
    const sourceRange = { start: range.start + srcFadeIn, end: range.end }
    shift += fadeInLen
    for await (const sample of sink.samples(sourceRange.start, sourceRange.end)) {
      try {
        checkCancel(control)
        const window = mapSampleWindow(sample, sourceRange, clipOutStart, speed)
        if (!window) continue
        const canvas = makeCanvas(spec.width, spec.height)
        const ctx = canvas.getContext('2d')!

        if (transition && srcFadeOut > 0 && window.sourceTimestamp >= fadeOutStartSrc - 1e-6 && nextClip) {
          const nextRange = nextClip.videoRange!
          const nextSpeed = clipProps(nextClip).speed
          const p = Math.min(1, (window.sourceTimestamp - fadeOutStartSrc) / srcFadeOut)
          const nextTimestamp = nextRange.start + ((window.sourceTimestamp - fadeOutStartSrc) / speed) * nextSpeed
          const blendWith = await sinks[nextRange.fileIndex].getSample(nextTimestamp)
          const frameA = renderClipFrame(sample, clip)
          if (blendWith) {
            try {
              const frameB = renderClipFrame(blendWith, nextClip)
              composeTransition(ctx, transition.type, frameA, frameB, p, spec.width, spec.height)
            } finally {
              blendWith.close()
            }
          } else {
            ctx.drawImage(frameA, 0, 0)
          }
        } else {
          ctx.drawImage(renderClipFrame(sample, clip), 0, 0)
        }

        if (images.length > 0) drawImageOverlays(ctx, images, spec.width, spec.height)
        if (subtitles.length > 0) drawSubtitles(ctx, subtitles, window.timestamp, spec.width, spec.height)

        const out = new VideoSample(canvas, { timestamp: window.timestamp, duration: window.duration })
        try {
          await videoSource.add(out)
        } finally {
          out.close()
        }
        report(window.timestamp + window.duration)
      } finally {
        sample.close()
      }
    }
  }

  // 오디오도 같은 전환 시간축으로 조립 (경계 크로스페이드 포함)
  checkCancel(control)
  await audioSource.add(assembleAudioWithTransitions(sorted, bgm))
  checkCancel(control)
  await output.finalize()
  finalized = true
  checkCancel(control)
  control?.onProgress?.(1)

  const buffer = output.target.buffer
  if (!buffer) throw new Error('내보내기 결과를 생성하지 못했습니다.')
  return new Blob([buffer], { type: 'video/mp4' })
  } finally {
    for (const input of inputs) input.dispose()
    for (const img of images) img.bitmap.close()
    if (output && !finalized) await output.cancel().catch(() => {})
  }
}

/**
 * 음원 + 정적 배경(색/이미지) + 자막으로 가사 영상을 만든다.
 * 화면은 자막이 바뀌는 경계에서만 변하므로, 경계 구간마다 프레임 1장씩만 인코딩한다 (VFR).
 */
export async function renderBackgroundVideo(
  audio: AudioBuffer,
  spec: ProjectSpec,
  background: ProjectBackground | null,
  layers?: ExportLayers,
  control?: ExportControl,
): Promise<Blob> {
  const subtitles = layers?.subtitles ?? []
  await ensureFontsLoaded(subtitles)
  const images = await prepareImages(layers?.images ?? [])
  const duration = audio.duration
  let bgImage: ImageBitmap | null = null
  let output: Output<Mp4OutputFormat, BufferTarget> | null = null
  let finalized = false

  try {
  bgImage = background?.type === 'image' ? await createImageBitmap(background.file) : null
  // 자막 시작/끝 경계로 구간을 나눈다
  const cuts = new Set<number>([0, duration])
  for (const sub of subtitles) {
    if (sub.start < duration) cuts.add(Math.max(0, sub.start))
    if (sub.end < duration) cuts.add(sub.end)
  }
  const boundaries = [...cuts].sort((a, b) => a - b)

  output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() })
  const videoSource = new VideoSampleSource({ codec: 'avc', bitrate: QUALITY_HIGH })
  output.addVideoTrack(videoSource)
  const audioSource = new AudioBufferSource({ codec: 'aac', bitrate: 128_000 })
  output.addAudioTrack(audioSource)
  await output.start()

  for (let i = 0; i < boundaries.length - 1; i++) {
    checkCancel(control)
    const t0 = boundaries[i]
    const t1 = boundaries[i + 1]
    if (t1 - t0 < 1e-4) continue
    const canvas = makeCanvas(spec.width, spec.height)
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = background?.type === 'color' ? background.color : '#000'
    ctx.fillRect(0, 0, spec.width, spec.height)
    if (bgImage && background?.type === 'image') {
      const scale =
        background.fit === 'cover'
          ? Math.max(spec.width / bgImage.width, spec.height / bgImage.height)
          : Math.min(spec.width / bgImage.width, spec.height / bgImage.height)
      const dw = bgImage.width * scale
      const dh = bgImage.height * scale
      ctx.drawImage(bgImage, (spec.width - dw) / 2, (spec.height - dh) / 2, dw, dh)
    }
    if (images.length > 0) drawImageOverlays(ctx, images, spec.width, spec.height)
    const mid = (t0 + t1) / 2
    if (subtitlesAt(subtitles, mid).length > 0) drawSubtitles(ctx, subtitles, mid, spec.width, spec.height)
    const sample = new VideoSample(canvas, { timestamp: t0, duration: t1 - t0 })
    try {
      await videoSource.add(sample)
    } finally {
      sample.close()
    }
    control?.onProgress?.(Math.min(0.99, (i + 1) / (boundaries.length - 1)))
  }

  checkCancel(control)
  await audioSource.add(audio)
  checkCancel(control)
  await output.finalize()
  finalized = true
  checkCancel(control)
  control?.onProgress?.(1)

  const buffer = output.target.buffer
  if (!buffer) throw new Error('내보내기 결과를 생성하지 못했습니다.')
  return new Blob([buffer], { type: 'video/mp4' })
  } finally {
    bgImage?.close()
    for (const img of images) img.bitmap.close()
    if (output && !finalized) await output.cancel().catch(() => {})
  }
}
