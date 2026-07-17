import type { Selection } from './Waveform'

interface Props {
  playing: boolean
  loop: boolean
  cursor: number
  duration: number
  selection: Selection | null
  onPlayPause: () => void
  onStop: () => void
  onToggleLoop: () => void
}

function formatTime(seconds: number): string {
  const m = Math.floor(seconds / 60)
  const s = seconds - m * 60
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(2)}`
}

export function TransportBar({ playing, loop, cursor, duration, selection, onPlayPause, onStop, onToggleLoop }: Props) {
  return (
    <div className="transport">
      <button className="btn btn-play" onClick={onPlayPause} title="재생/정지 (Space)">
        {playing ? '⏸ 일시정지' : '▶ 재생'}
      </button>
      <button className="btn" onClick={onStop} title="처음으로">
        ⏹ 정지
      </button>
      <button
        className={`btn${loop ? ' btn-toggled' : ''}`}
        onClick={onToggleLoop}
        title="루프 재생 (선택 구간 반복)"
      >
        🔁 루프
      </button>
      <span className="time-display">
        {formatTime(cursor)} / {formatTime(duration)}
      </span>
      {selection && (
        <span className="selection-display">
          선택: {formatTime(selection.start)} – {formatTime(selection.end)} (
          {formatTime(selection.end - selection.start)})
        </span>
      )}
      <span className="hint">드래그: 구간 선택 · Shift+클릭: 클립 멀티 선택 · ⌃/⌘+스크롤: 줌 · ?: 단축키</span>
    </div>
  )
}
