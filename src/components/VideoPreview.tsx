import { useEffect, useMemo, useRef } from 'react'

interface Props {
  file: File
  cursor: number
  playing: boolean
}

/** 비디오 프리뷰. 소리는 항상 WebAudio 재생 엔진(Player)이 담당하므로 muted로 화면만 동기화한다. */
export function VideoPreview({ file, cursor, playing }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const url = useMemo(() => URL.createObjectURL(file), [file])

  useEffect(() => () => URL.revokeObjectURL(url), [url])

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

  return (
    <div className="video-preview">
      <video ref={videoRef} src={url} muted playsInline />
    </div>
  )
}
