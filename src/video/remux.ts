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
import type { Clip } from '../audio/timeline'
import { type VideoTransform, targetDimensions } from './transform'
import { type TextOverlay, overlayAt, drawOverlayText } from './overlay'
import { type ColorAdjust, isDefaultColor, toCssFilter } from './color'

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

/** 두 동영상이 같은 해상도·코덱을 쓰는지 확인한다. 다르면 이어붙이기를 허용하지 않는다. */
export async function hasSameSpec(a: File, b: File): Promise<boolean> {
  const [inputA, inputB] = [
    new Input({ source: new BlobSource(a), formats: ALL_FORMATS }),
    new Input({ source: new BlobSource(b), formats: ALL_FORMATS }),
  ]
  const [trackA, trackB] = await Promise.all([inputA.getPrimaryVideoTrack(), inputB.getPrimaryVideoTrack()])
  if (!trackA || !trackB) return false
  const [codecA, codecB, wA, wB, hA, hB] = await Promise.all([
    trackA.getCodec(),
    trackB.getCodec(),
    trackA.getDisplayWidth(),
    trackB.getDisplayWidth(),
    trackA.getDisplayHeight(),
    trackB.getDisplayHeight(),
  ])
  return codecA === codecB && wA === wB && hA === hB
}

/**
 * clips(잘라내기/삭제/재배치가 반영된 오디오 타임라인)의 videoRange 정보를 이용해,
 * 원본 동영상(들)에서 필요한 프레임만 디코딩하고 프로젝트 순서대로 다시 인코딩한다.
 * 오디오는 편집된 오디오로 교체된다. 프레임 정밀 컷을 위해 비디오는 재인코딩된다.
 * videoFiles는 clip.videoRange.fileIndex가 가리키는 소스 파일 목록이다(이어붙이기 지원).
 */
export async function reencodeVideoWithClips(
  videoFiles: File[],
  clips: Clip[],
  audio: AudioBuffer,
  transform?: VideoTransform,
  overlays?: TextOverlay[],
  color?: ColorAdjust,
): Promise<Blob> {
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
  const hasOverlays = !!overlays && overlays.length > 0
  const hasColor = !!color && !isDefaultColor(color)
  const needsPixelProcessing = hasOverlays || hasColor
  let encodingTransform: import('mediabunny').VideoTransformOptions | undefined
  if (transform || needsPixelProcessing) {
    const srcWidth = await tracks[0].getDisplayWidth()
    const srcHeight = await tracks[0].getDisplayHeight()
    const { width, height } = targetDimensions(srcWidth, srcHeight, transform ?? { rotation: 0, crop: 'none' })
    encodingTransform = {
      width,
      height,
      fit: 'cover',
      rotate: transform?.rotation ?? 0,
      force: needsPixelProcessing,
      process: needsPixelProcessing
        ? (sample) => {
            const canvas = new OffscreenCanvas(sample.displayWidth, sample.displayHeight)
            const ctx = canvas.getContext('2d')!
            if (hasColor) ctx.filter = toCssFilter(color!)
            sample.draw(ctx, 0, 0, sample.displayWidth, sample.displayHeight)
            ctx.filter = 'none'
            const overlay = hasOverlays ? overlayAt(overlays!, sample.timestamp) : null
            if (overlay) drawOverlayText(ctx, overlay.text, sample.displayWidth, sample.displayHeight)
            return new VideoSample(canvas, { timestamp: sample.timestamp, duration: sample.duration })
          }
        : undefined,
    }
  }
  const videoSource = new VideoSampleSource({ codec: 'avc', bitrate: QUALITY_HIGH, transform: encodingTransform })
  output.addVideoTrack(videoSource)

  const audioSource = new AudioBufferSource({ codec: 'aac', bitrate: 128_000 })
  output.addAudioTrack(audioSource)

  await output.start()

  const sorted = [...clips].sort((a, b) => a.start - b.start)
  for (const clip of sorted) {
    const range = clip.videoRange!
    const sink = sinks[range.fileIndex]
    let outTime = clip.start
    for await (const sample of sink.samples(range.start, range.end)) {
      const frame = sample.toVideoFrame()
      const retimed = new VideoSample(frame, { timestamp: outTime })
      await videoSource.add(retimed)
      retimed.close()
      sample.close()
      outTime += sample.duration
    }
  }

  await audioSource.add(audio)
  await output.finalize()

  const buffer = output.target.buffer
  if (!buffer) throw new Error('내보내기 결과를 생성하지 못했습니다.')
  return new Blob([buffer], { type: 'video/mp4' })
}
