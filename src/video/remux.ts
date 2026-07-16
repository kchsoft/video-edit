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
import { clipProps, type Clip } from '../audio/timeline'
import { trim } from '../audio/edit'
import { drawSubtitles, ensureFontsLoaded, subtitlesAt, type Subtitle } from './subtitle'
import { isDefaultColor, toCssFilter } from './color'
import type { ProjectBackground } from '../store/projectStore'

/** 웹폰트가 그려지는 캔버스 — document 폰트 셋 접근이 보장되는 일반 캔버스를 쓴다. */
function makeCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas
}

const CROSSFADE_DURATION = 0.5 // 초. 클립 경계 크로스페이드 길이(고정).

/** 프로젝트 규격. 모든 클립은 내보내기 시 이 해상도로 정규화된다. */
export interface ProjectSpec {
  width: number
  height: number
}

/** 동영상 파일이 (디코딩 가능한) 비디오 트랙을 갖고 있는지 확인한다. */
export async function hasVideoTrack(file: File): Promise<boolean> {
  try {
    const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS })
    const videoTrack = await input.getPrimaryVideoTrack()
    return videoTrack !== null && (await videoTrack.canDecode())
  } catch {
    return false
  }
}

/** 동영상의 표시 해상도(회전 메타데이터 반영)를 읽는다. 프로젝트 규격의 기본값이 된다. */
export async function getVideoSpec(file: File): Promise<ProjectSpec> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS })
  const track = await input.getPrimaryVideoTrack()
  if (!track) throw new Error('이 파일에서 비디오 트랙을 찾을 수 없습니다.')
  const [width, height] = await Promise.all([track.getDisplayWidth(), track.getDisplayHeight()])
  return { width, height }
}

/**
 * 원본 동영상의 비디오 트랙은 재인코딩 없이 그대로 복사(컨테이너 레벨 mux)하고,
 * 오디오 트랙만 주어진 AudioBuffer로 새로 인코딩해 교체한 mp4를 만든다.
 */
export async function muxAudioIntoVideo(videoFile: File, audio: AudioBuffer): Promise<Blob> {
  const input = new Input({ source: new BlobSource(videoFile), formats: ALL_FORMATS })
  const videoTrack = await input.getPrimaryVideoTrack()
  if (!videoTrack) throw new Error('이 파일에서 비디오 트랙을 찾을 수 없습니다.')
  if (!(await videoTrack.canDecode())) {
    throw new Error('이 비디오의 코덱은 브라우저에서 지원되지 않습니다.')
  }

  const codec = await videoTrack.getCodec()
  const decoderConfig = await videoTrack.getDecoderConfig()
  if (!codec || !decoderConfig) throw new Error('비디오 코덱 정보를 읽을 수 없습니다.')
  const rotation = await videoTrack.getRotation()

  const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() })
  const videoSource = new EncodedVideoPacketSource(codec)
  output.addVideoTrack(videoSource, { rotation })

  const audioSource = new AudioBufferSource({ codec: 'aac', bitrate: 128_000 })
  output.addAudioTrack(audioSource)

  await output.start()

  const sink = new EncodedPacketSink(videoTrack)
  let first = true
  for await (const packet of sink.packets()) {
    await videoSource.add(packet, first ? { decoderConfig } : undefined)
    first = false
  }

  await audioSource.add(audio)
  await output.finalize()

  const buffer = output.target.buffer
  if (!buffer) throw new Error('내보내기 결과를 생성하지 못했습니다.')
  return new Blob([buffer], { type: 'video/mp4' })
}

/** clips가 원본 동영상을 자르거나 재배치하지 않은, 열었을 때 그대로의 단일 클립인지 확인한다. */
export function isUntouchedVideo(clips: Clip[]): boolean {
  if (clips.length !== 1) return false
  const [c] = clips
  const EPS = 1e-3
  return (
    !!c.videoRange &&
    c.videoRange.fileIndex === 0 &&
    Math.abs(c.start) < EPS &&
    Math.abs(c.videoRange.start) < EPS &&
    Math.abs(c.videoRange.end - c.videoRange.start - c.buffer.duration) < EPS
  )
}

/**
 * clips(잘라내기/삭제/재배치가 반영된 오디오 타임라인)의 videoRange 정보를 이용해,
 * 원본 동영상(들)에서 필요한 프레임만 디코딩하고 프로젝트 순서대로 다시 인코딩한다.
 *
 * 모든 프레임은 프로젝트 규격(spec) 캔버스에 클립별 속성(회전/배치/색보정)을 적용해 합성되므로
 * 해상도·코덱이 다른 소스도 한 프로젝트에서 이어붙일 수 있다. 클립별 배속은 오디오 buffer에
 * 이미 반영돼 있고(편집 시점 스트레치), 비디오는 여기서 프레임 타임스탬프를 환산한다.
 */
export async function reencodeVideoWithClips(
  videoFiles: File[],
  clips: Clip[],
  audio: AudioBuffer,
  spec: ProjectSpec,
  subtitles?: Subtitle[],
  crossfade?: boolean,
): Promise<Blob> {
  if (subtitles && subtitles.length > 0) await ensureFontsLoaded(subtitles)
  if (clips.some((c) => !c.videoRange)) {
    throw new Error(
      '역재생 등으로 원본 영상과의 연결이 끊어진 구간이 있어 비디오로 내보낼 수 없습니다. 해당 구간을 제거하거나 오디오로만 내보내 주세요.',
    )
  }

  const tracks = await Promise.all(
    videoFiles.map(async (file) => {
      const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS })
      const videoTrack = await input.getPrimaryVideoTrack()
      if (!videoTrack) throw new Error('이 파일에서 비디오 트랙을 찾을 수 없습니다.')
      if (!(await videoTrack.canDecode())) {
        throw new Error('이 비디오의 코덱은 브라우저에서 지원되지 않습니다.')
      }
      return videoTrack
    }),
  )
  const sinks = tracks.map((track) => new VideoSampleSink(track))

  const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() })
  const videoSource = new VideoSampleSource({ codec: 'avc', bitrate: QUALITY_HIGH })
  output.addVideoTrack(videoSource)

  const audioSource = new AudioBufferSource({ codec: 'aac', bitrate: 128_000 })
  output.addAudioTrack(audioSource)

  await output.start()

  const sorted = [...clips].sort((a, b) => a.start - b.start)
  const hasSubtitles = !!subtitles && subtitles.length > 0

  /** 소스 프레임을 프로젝트 규격 캔버스에 클립 속성(회전/배치/색보정)대로 그린다. */
  const drawClipSample = (ctx: CanvasRenderingContext2D, sample: VideoSample, clip: Clip) => {
    const p = clipProps(clip)
    const sw = sample.displayWidth
    const sh = sample.displayHeight
    // 회전 후 차지하는 폭/높이 기준으로 맞춤/채움 배율 계산
    const rotated90 = p.rotation === 90 || p.rotation === 270
    const rw = rotated90 ? sh : sw
    const rh = rotated90 ? sw : sh
    const scale = p.fit === 'cover' ? Math.max(spec.width / rw, spec.height / rh) : Math.min(spec.width / rw, spec.height / rh)
    const dw = sw * scale
    const dh = sh * scale
    ctx.save()
    ctx.translate(spec.width / 2, spec.height / 2)
    ctx.rotate((p.rotation * Math.PI) / 180)
    if (!isDefaultColor(p.color)) ctx.filter = toCssFilter(p.color)
    sample.draw(ctx, -dw / 2, -dh / 2, dw, dh)
    ctx.restore()
  }

  /** 인접한 두 클립 사이 실제 적용할 크로스페이드 길이(출력 시간 기준, 초). 인접하지 않으면 0. */
  const boundaryFadeLen = (a: Clip, b: Clip): number => {
    if (!crossfade) return 0
    const adjacent = Math.abs(b.start - (a.start + a.buffer.duration)) < 1e-3
    if (!adjacent) return 0
    return Math.min(CROSSFADE_DURATION, a.buffer.duration / 2, b.buffer.duration / 2)
  }

  // 크로스페이드로 겹쳐지는 시간만큼 이후 클립들의 출력 위치가 앞당겨진다(누적).
  let shift = 0
  for (let i = 0; i < sorted.length; i++) {
    const clip = sorted[i]
    const range = clip.videoRange!
    const speed = clipProps(clip).speed
    const sink = sinks[range.fileIndex]
    const nextClip = sorted[i + 1]
    const prevClip = sorted[i - 1]
    const fadeInLen = prevClip ? boundaryFadeLen(prevClip, clip) : 0
    const fadeOutLen = nextClip ? boundaryFadeLen(clip, nextClip) : 0
    // 출력 시간 기준 페이드 구간을 이 클립의 소스(1x) 시간으로 환산
    const srcFadeIn = fadeInLen * speed
    const srcFadeOut = fadeOutLen * speed
    const fadeOutStartSrc = range.end - srcFadeOut

    // 이 클립의 페이드인된 앞부분은 이전 클립의 꼬리 루프에서 이미 블렌딩해 출력했으므로 건너뛴다.
    let outTime = clip.start - shift
    shift += fadeInLen
    for await (const sample of sink.samples(range.start + srcFadeIn, range.end)) {
      const canvas = makeCanvas(spec.width, spec.height)
      const ctx = canvas.getContext('2d')!
      ctx.fillStyle = '#000'
      ctx.fillRect(0, 0, spec.width, spec.height)
      drawClipSample(ctx, sample, clip)

      // 크로스페이드: 다음 클립의 대응 프레임을 그 클립의 속성으로 그려 알파 블렌딩
      if (srcFadeOut > 0 && sample.timestamp >= fadeOutStartSrc - 1e-6) {
        const nextRange = nextClip.videoRange!
        const nextSpeed = clipProps(nextClip).speed
        const alpha = Math.min(1, (sample.timestamp - fadeOutStartSrc) / srcFadeOut)
        const nextTimestamp = nextRange.start + ((sample.timestamp - fadeOutStartSrc) / speed) * nextSpeed
        const blendWith = await sinks[nextRange.fileIndex].getSample(nextTimestamp)
        if (blendWith) {
          ctx.globalAlpha = alpha
          drawClipSample(ctx, blendWith, nextClip)
          ctx.globalAlpha = 1
          blendWith.close()
        }
      }

      // 자막은 프로젝트(출력) 시간 기준
      if (hasSubtitles) drawSubtitles(ctx, subtitles!, outTime, spec.width, spec.height)

      const outDuration = sample.duration / speed
      const out = new VideoSample(canvas, { timestamp: outTime, duration: outDuration })
      await videoSource.add(out)
      out.close()
      sample.close()
      outTime += outDuration
    }
  }

  // 크로스페이드로 영상 길이가 줄어든 만큼 오디오도 맞춰 자른다(영상 트랙보다 오디오가 길게 남지 않도록).
  const audioToAdd = shift > 0 ? trim(audio, 0, Math.max(0, audio.duration - shift)) : audio
  await audioSource.add(audioToAdd)
  await output.finalize()

  const buffer = output.target.buffer
  if (!buffer) throw new Error('내보내기 결과를 생성하지 못했습니다.')
  return new Blob([buffer], { type: 'video/mp4' })
}

/**
 * 음원 + 정적 배경(색/이미지) + 자막으로 가사 영상을 만든다.
 * 화면은 자막이 바뀌는 경계에서만 변하므로, 경계 구간마다 프레임 1장씩만 인코딩한다 (VFR).
 */
export async function renderBackgroundVideo(
  audio: AudioBuffer,
  spec: ProjectSpec,
  background: ProjectBackground | null,
  subtitles: Subtitle[],
): Promise<Blob> {
  await ensureFontsLoaded(subtitles)
  const duration = audio.duration
  const bgImage = background?.type === 'image' ? await createImageBitmap(background.file) : null

  // 자막 시작/끝 경계로 구간을 나눈다
  const cuts = new Set<number>([0, duration])
  for (const sub of subtitles) {
    if (sub.start < duration) cuts.add(Math.max(0, sub.start))
    if (sub.end < duration) cuts.add(sub.end)
  }
  const boundaries = [...cuts].sort((a, b) => a - b)

  const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() })
  const videoSource = new VideoSampleSource({ codec: 'avc', bitrate: QUALITY_HIGH })
  output.addVideoTrack(videoSource)
  const audioSource = new AudioBufferSource({ codec: 'aac', bitrate: 128_000 })
  output.addAudioTrack(audioSource)
  await output.start()

  for (let i = 0; i < boundaries.length - 1; i++) {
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
    const mid = (t0 + t1) / 2
    if (subtitlesAt(subtitles, mid).length > 0) drawSubtitles(ctx, subtitles, mid, spec.width, spec.height)
    const sample = new VideoSample(canvas, { timestamp: t0, duration: t1 - t0 })
    await videoSource.add(sample)
    sample.close()
  }

  await audioSource.add(audio)
  await output.finalize()
  bgImage?.close()

  const buffer = output.target.buffer
  if (!buffer) throw new Error('내보내기 결과를 생성하지 못했습니다.')
  return new Blob([buffer], { type: 'video/mp4' })
}
