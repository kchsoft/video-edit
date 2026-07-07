import { useRef, useState } from 'react'

interface Props {
  onFile: (file: File) => void
  compact?: boolean
  label?: string
  title?: string
}

export function DropZone({ onFile, compact, label = '열기', title = '다른 파일 열기' }: Props) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [dragOver, setDragOver] = useState(false)

  const handleFiles = (files: FileList | null) => {
    const file = files?.[0]
    if (file) onFile(file)
  }

  if (compact) {
    return (
      <>
        <button className="btn" onClick={() => inputRef.current?.click()} title={title}>
          {label}
        </button>
        <input
          ref={inputRef}
          type="file"
          accept="audio/*,video/*"
          hidden
          onChange={(e) => {
            handleFiles(e.target.files)
            e.target.value = ''
          }}
        />
      </>
    )
  }

  return (
    <div
      className={`dropzone${dragOver ? ' drag-over' : ''}`}
      onClick={() => inputRef.current?.click()}
      onDragOver={(e) => {
        e.preventDefault()
        setDragOver(true)
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDragOver(false)
        handleFiles(e.dataTransfer.files)
      }}
    >
      <div className="dropzone-icon">♪</div>
      <p className="dropzone-title">오디오·동영상 파일을 여기에 끌어다 놓거나 클릭해서 선택하세요</p>
      <p className="dropzone-sub">MP3, WAV, OGG, M4A / MP4, MOV, WEBM 등 브라우저가 지원하는 포맷</p>
      <input
        ref={inputRef}
        type="file"
        accept="audio/*,video/*"
        hidden
        onChange={(e) => {
          handleFiles(e.target.files)
          e.target.value = ''
        }}
      />
    </div>
  )
}
