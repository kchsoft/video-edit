import { Input, ALL_FORMATS, BlobSource, VideoSampleSink } from 'mediabunny'

/** 동영상 파일의 주어진 시각(초)에서 프레임 하나를 썸네일 이미지로 추출한다. */
export async function extractThumbnail(file: File, atSeconds: number): Promise<ImageBitmap | null> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS })
  const videoTrack = await input.getPrimaryVideoTrack()
  if (!videoTrack) return null

  const sink = new VideoSampleSink(videoTrack)
  const sample = await sink.getSample(atSeconds)
  if (!sample) return null

  const canvas = new OffscreenCanvas(sample.displayWidth, sample.displayHeight)
  const ctx = canvas.getContext('2d')!
  sample.draw(ctx, 0, 0, sample.displayWidth, sample.displayHeight)
  sample.close()

  return createImageBitmap(canvas)
}
