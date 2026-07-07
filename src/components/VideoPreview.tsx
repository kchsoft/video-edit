import { useEffect, useRef, useState } from 'react'
import type { VideoTransform } from '../video/transform'
import { targetDimensions } from '../video/transform'
import type { ColorAdjust } from '../video/color'
import { toCssFilter } from '../video/color'

interface Props {
  file: File
  cursor: number
  playing: boolean
  transform: VideoTransform
  overlayText?: string | null
  color: ColorAdjust
}

/** 비디오 프리뷰. 소리는 항상 WebAudio 재생 엔진(Player)이 담당하므로 muted로 화면만 동기화한다. */
export function VideoPreview({ file, cursor, playing, transform, overlayText, color }: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const [url, setUrl] = useState('')
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(null)
  const [containerSize, setContainerSize] = useState({ width: 1, height: 1 })

  // objectURL은 생성과 해제를 같은 effect 안에서 짝지어야 한다(StrictMode의 마운트-정리-재마운트 시
  // useMemo로 만든 URL만 밖에서 revoke하면, 재마운트 시 새 URL이 생기지 않아 이미 revoke된 URL이 남는다).
  useEffect(() => {
    const objectUrl = URL.createObjectURL(file)
    setUrl(objectUrl)
    setNaturalSize(null)
    return () => URL.revokeObjectURL(objectUrl)
  }, [file])

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    if (Math.abs(video.currentTime - cursor) > 0.1) video.currentTime = cursor
  }, [cursor])

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    if (playing) void video.play()
    else video.pause()
  }, [playing])

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const observer = new ResizeObserver(() => setContainerSize({ width: el.clientWidth, height: el.clientHeight }))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const target = naturalSize ? targetDimensions(naturalSize.width, naturalSize.height, transform) : null
  const containerAspect = target ? `${target.width} / ${target.height}` : undefined

  // 회전된 상태로 컨테이너를 꽉 채우도록, 회전 전 비디오 박스 크기를 컨테이너 기준으로 맞바꿔 계산한다.
  const rotated90 = transform.rotation === 90 || transform.rotation === 270
  const videoBoxWidth = rotated90 ? containerSize.height : containerSize.width
  const videoBoxHeight = rotated90 ? containerSize.width : containerSize.height

  return (
    <div className="video-preview">
      <div ref={containerRef} className="video-preview-frame" style={{ aspectRatio: containerAspect }}>
        <video
          ref={videoRef}
          src={url}
          muted
          playsInline
          onLoadedMetadata={(e) => {
            const v = e.currentTarget
            setNaturalSize({ width: v.videoWidth, height: v.videoHeight })
          }}
          style={{
            width: `${videoBoxWidth}px`,
            height: `${videoBoxHeight}px`,
            transform: `translate(-50%, -50%) rotate(${transform.rotation}deg)`,
            filter: toCssFilter(color),
          }}
        />
        {overlayText && <div className="video-overlay-text">{overlayText}</div>}
      </div>
    </div>
  )
}
