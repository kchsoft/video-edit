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
} from 'mediabunny'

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
