import { useCallback, useRef, useState } from 'react'
import { decodeFile } from '../audio/decode'
import { applyGain } from '../audio/edit'
import { measureLoudnessDb, gainForTargetDb } from '../audio/loudness'
import { hasVideoTrack, muxAudioIntoVideo } from '../video/remux'

type Status = 'pending' | 'measuring' | 'processing' | 'done' | 'error'

interface Item {
  id: number
  file: File
  status: Status
  db: number | null
  error: string | null
}

let nextId = 1

/** 여러 mp4의 오디오 크기를 서로 맞춘다. 영상은 그대로 두고 오디오만 게인 조절해 다시 묶는다.
 *  메모리를 한 파일 분량으로만 쓰도록 항상 하나씩 순차 처리한다. */
export function LoudnessMatch() {
  const [items, setItems] = useState<Item[]>([])
  const [running, setRunning] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  const addFiles = useCallback((files: FileList | null) => {
    if (!files) return
    const next: Item[] = Array.from(files).map((file) => ({
      id: nextId++,
      file,
      status: 'pending',
      db: null,
      error: null,
    }))
    setItems((prev) => [...prev, ...next])
  }, [])

  const removeItem = useCallback((id: number) => {
    setItems((prev) => prev.filter((it) => it.id !== id))
  }, [])

  const clearAll = useCallback(() => setItems([]), [])

  const run = useCallback(async () => {
    if (items.length === 0 || running) return
    setRunning(true)

    // 1단계: 하나씩 디코딩해 러프니스만 측정하고 버퍼는 즉시 버린다(메모리를 오래 들고 있지 않음).
    const measured: { id: number; db: number }[] = []
    for (const item of items) {
      setItems((prev) => prev.map((it) => (it.id === item.id ? { ...it, status: 'measuring' } : it)))
      try {
        const isVideo = await hasVideoTrack(item.file)
        if (!isVideo) throw new Error('영상 파일이 아닙니다(비디오 트랙 없음)')
        const decoded = await decodeFile(item.file)
        const db = measureLoudnessDb(decoded)
        measured.push({ id: item.id, db })
        setItems((prev) => prev.map((it) => (it.id === item.id ? { ...it, db } : it)))
      } catch (e) {
        const message = e instanceof Error ? e.message : '측정 실패'
        setItems((prev) => prev.map((it) => (it.id === item.id ? { ...it, status: 'error', error: message } : it)))
      }
    }

    if (measured.length === 0) {
      setRunning(false)
      return
    }

    const target = measured.reduce((sum, m) => sum + m.db, 0) / measured.length

    // 2단계: 목표치에 맞춰 하나씩 다시 디코딩 → 게인 적용 → 원본 영상에 무손실로 재합성 → 다운로드.
    for (const m of measured) {
      const item = items.find((it) => it.id === m.id)
      if (!item) continue
      setItems((prev) => prev.map((it) => (it.id === m.id ? { ...it, status: 'processing' } : it)))
      try {
        const decoded = await decodeFile(item.file)
        const gain = gainForTargetDb(m.db, target)
        const adjusted = applyGain(decoded, 0, decoded.duration, gain)
        const blob = await muxAudioIntoVideo(item.file, adjusted)
        const base = item.file.name.replace(/\.[^.]+$/, '') || 'video'
        const a = document.createElement('a')
        a.href = URL.createObjectURL(blob)
        a.download = `${base}-volume-matched.mp4`
        a.click()
        setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
        setItems((prev) => prev.map((it) => (it.id === m.id ? { ...it, status: 'done' } : it)))
      } catch (e) {
        const message = e instanceof Error ? e.message : '처리 실패'
        setItems((prev) => prev.map((it) => (it.id === m.id ? { ...it, status: 'error', error: message } : it)))
      }
    }

    setRunning(false)
  }, [items, running])

  return (
    <div className="loudness-match">
      <p className="loudness-intro">
        mp4 여러 개를 넣으면 각 파일의 평균 소리 크기(RMS 기준 근사치)를 재서, 전체 평균에 맞춰 오디오만
        볼륨 조절합니다. 화면(영상)은 손대지 않고 그대로 유지됩니다.
      </p>

      <div className="loudness-controls">
        <button className="btn" onClick={() => inputRef.current?.click()} disabled={running}>
          + 파일 추가
        </button>
        <input
          ref={inputRef}
          type="file"
          accept="video/*"
          multiple
          hidden
          onChange={(e) => {
            addFiles(e.target.files)
            e.target.value = ''
          }}
        />
        <button className="btn" onClick={clearAll} disabled={running || items.length === 0}>
          목록 비우기
        </button>
        <button className="btn btn-primary" onClick={run} disabled={running || items.length === 0}>
          {running ? '처리 중…' : `볼륨 맞추기 실행 (${items.length}개)`}
        </button>
      </div>

      {items.length === 0 ? (
        <div className="loudness-empty">아직 추가된 파일이 없습니다.</div>
      ) : (
        <ul className="loudness-list">
          {items.map((it) => (
            <li key={it.id} className="loudness-item">
              <span className="loudness-name" title={it.file.name}>
                {it.file.name}
              </span>
              <span className="loudness-db">{it.db !== null ? `${it.db.toFixed(1)} dB` : '—'}</span>
              <span className={`loudness-status loudness-status-${it.status}`}>
                {it.status === 'pending' && '대기'}
                {it.status === 'measuring' && '측정 중…'}
                {it.status === 'processing' && '처리 중…'}
                {it.status === 'done' && '완료'}
                {it.status === 'error' && `오류: ${it.error}`}
              </span>
              {!running && (
                <button className="loudness-remove" onClick={() => removeItem(it.id)} title="목록에서 제거">
                  ✕
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
