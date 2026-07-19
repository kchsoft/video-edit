import { ALL_FORMATS, AudioBufferSink, BlobSource, Input } from 'mediabunny'

let sharedCtx: AudioContext | null = null

export function getAudioContext(): AudioContext {
  if (!sharedCtx) sharedCtx = new AudioContext()
  return sharedCtx
}

/**
 * 파일을 AudioBuffer로 디코딩한다.
 * 1차: WebAudio decodeAudioData — mp3/wav/ogg 등 순수 오디오 포맷에 강하다.
 * 2차: mediabunny(WebCodecs) — decodeAudioData가 못 여는 mov/mp4 등 동영상 컨테이너를 처리한다.
 *      (아이폰 .mov가 대표 사례. 오디오 트랙이 없는 영상은 무음 버퍼로 연다.)
 * 결과는 decodeAudioData와 동일하게 항상 공유 AudioContext의 샘플레이트로 맞춘다.
 */
export async function decodeFile(file: File): Promise<AudioBuffer> {
  try {
    const arrayBuffer = await file.arrayBuffer()
    return await getAudioContext().decodeAudioData(arrayBuffer)
  } catch {
    return decodeWithWebCodecs(file)
  }
}

async function decodeWithWebCodecs(file: File): Promise<AudioBuffer> {
  const ctx = getAudioContext()
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS })
  const audioTrack = await input.getPrimaryAudioTrack()

  if (!audioTrack || !(await audioTrack.canDecode())) {
    // 오디오가 없거나 디코딩 불가여도 비디오 트랙이 살아 있으면 무음으로 연다
    // (무음 화면 녹화, 마이크 꺼진 캠 영상 등)
    const videoTrack = await input.getPrimaryVideoTrack()
    if (videoTrack && (await videoTrack.canDecode())) {
      const duration = await input.computeDuration()
      if (duration > 0) {
        return ctx.createBuffer(2, Math.max(1, Math.ceil(duration * ctx.sampleRate)), ctx.sampleRate)
      }
    }
    throw new Error(`"${file.name}"에서 디코딩 가능한 트랙을 찾지 못했습니다.`)
  }

  const sampleRate = await audioTrack.getSampleRate()
  const numberOfChannels = await audioTrack.getNumberOfChannels()
  const duration = await audioTrack.computeDuration()
  const length = Math.max(1, Math.ceil(duration * sampleRate))
  const assembled = new AudioBuffer({ numberOfChannels, length, sampleRate })

  const sink = new AudioBufferSink(audioTrack)
  for await (const { buffer, timestamp } of sink.buffers()) {
    const offset = Math.round(timestamp * sampleRate)
    for (let ch = 0; ch < numberOfChannels; ch++) {
      let src = buffer.getChannelData(Math.min(ch, buffer.numberOfChannels - 1))
      let at = offset
      if (at < 0) {
        // 프라이밍 샘플 등으로 음수 타임스탬프가 오면 앞부분을 잘라낸다
        src = src.subarray(-at)
        at = 0
      }
      const copyLen = Math.min(src.length, length - at)
      if (copyLen <= 0) continue
      assembled.copyToChannel(src.subarray(0, copyLen), ch, at)
    }
  }

  if (sampleRate === ctx.sampleRate) return assembled
  return resample(assembled, ctx.sampleRate)
}

/** OfflineAudioContext로 샘플레이트를 변환한다 (프로젝트는 항상 공유 컨텍스트 레이트 기준). */
async function resample(buffer: AudioBuffer, targetRate: number): Promise<AudioBuffer> {
  const length = Math.max(1, Math.ceil(buffer.duration * targetRate))
  const off = new OfflineAudioContext(buffer.numberOfChannels, length, targetRate)
  const source = off.createBufferSource()
  source.buffer = buffer
  source.connect(off.destination)
  source.start()
  return off.startRendering()
}
