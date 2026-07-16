import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '../ui'

interface Props {
  cursor: number
  playing: boolean
  duration: number
  onPlayFromStart: () => void
  onStop: () => void
  /** 찍힌 줄들을 자막으로 변환한다. 빈 줄은 간주(자막 없음)로 처리돼 결과에 포함되지 않는다. */
  onComplete: (lines: { text: string; start: number; end: number }[]) => void
  onCancel: () => void
}

const LAST_LINE_DURATION = 4 // 마지막 줄의 기본 표시 길이(초)

/** 가사 모드: 가사 전체 붙여넣기 → 재생하며 Enter로 줄마다 타이밍 찍기 → 자막 일괄 생성 */
export function LyricsPanel({ cursor, playing, duration, onPlayFromStart, onStop, onComplete, onCancel }: Props) {
  const [phase, setPhase] = useState<'input' | 'tapping'>('input')
  const [text, setText] = useState('')
  const [lines, setLines] = useState<string[]>([])
  // stamps[i] = i번째 줄이 시작되는 시각. 줄 순서대로 찍는다.
  const [stamps, setStamps] = useState<number[]>([])
  const listRef = useRef<HTMLOListElement>(null)

  const cursorRef = useRef(cursor)
  cursorRef.current = cursor

  const startTapping = () => {
    const parsed = text.split('\n').map((l) => l.trim())
    // 앞뒤의 완전 빈 줄은 제거하되, 중간 빈 줄은 간주 구간으로 유지
    while (parsed.length > 0 && parsed[0] === '') parsed.shift()
    while (parsed.length > 0 && parsed[parsed.length - 1] === '') parsed.pop()
    if (parsed.length === 0) return
    setLines(parsed)
    setStamps([])
    setPhase('tapping')
  }

  const stamp = useCallback(() => {
    setStamps((prev) => (prev.length >= lines.length ? prev : [...prev, cursorRef.current]))
  }, [lines.length])

  const undoStamp = useCallback(() => {
    setStamps((prev) => prev.slice(0, -1))
  }, [])

  const finish = useCallback(() => {
    onStop()
    const result: { text: string; start: number; end: number }[] = []
    for (let i = 0; i < stamps.length; i++) {
      if (lines[i] === '') continue // 빈 줄 = 간주 (이전 줄만 끝냄)
      const start = stamps[i]
      const end = i + 1 < stamps.length ? stamps[i + 1] : Math.min(duration, start + LAST_LINE_DURATION)
      if (end - start > 0.05) result.push({ text: lines[i], start, end })
    }
    onComplete(result)
  }, [stamps, lines, duration, onStop, onComplete])

  // 탭 단계: Enter로 찍기, Backspace로 되돌리기
  useEffect(() => {
    if (phase !== 'tapping') return
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      if (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT') return
      if (e.key === 'Enter') {
        e.preventDefault()
        stamp()
      } else if (e.key === 'Backspace') {
        e.preventDefault()
        undoStamp()
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [phase, stamp, undoStamp])

  // 현재 줄이 보이도록 스크롤
  useEffect(() => {
    const el = listRef.current?.children[stamps.length] as HTMLElement | undefined
    el?.scrollIntoView({ block: 'nearest' })
  }, [stamps.length])

  if (phase === 'input') {
    return (
      <aside className="inspector lyrics-panel">
        <div className="inspector-section">
          <h3 className="inspector-title">가사 넣기 1/2 — 가사 붙여넣기</h3>
          <textarea
            className="lyrics-textarea"
            placeholder={'가사를 줄 단위로 붙여넣으세요.\n빈 줄은 자막 없는 간주 구간이 돼요.'}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="inspector-row">
            <Button variant="primary" disabled={!text.trim()} onClick={startTapping}>
              다음: 타이밍 찍기
            </Button>
            <Button onClick={onCancel}>취소</Button>
          </div>
        </div>
      </aside>
    )
  }

  const done = stamps.length >= lines.length
  return (
    <aside className="inspector lyrics-panel">
      <div className="inspector-section lyrics-tapping">
        <h3 className="inspector-title">가사 넣기 2/2 — 타이밍 찍기</h3>
        <p className="inspector-hint">
          재생하면서 각 줄이 <b>시작되는 순간</b> Enter(또는 아래 버튼)를 누르세요.
        </p>
        <ol ref={listRef} className="lyrics-lines">
          {lines.map((line, i) => (
            <li
              key={i}
              className={`lyrics-line${i === stamps.length ? ' lyrics-line-current' : ''}${i < stamps.length ? ' lyrics-line-done' : ''}`}
            >
              <span className="lyrics-line-text">{line === '' ? '(간주)' : line}</span>
              {i < stamps.length && <span className="lyrics-line-time">{stamps[i].toFixed(1)}s</span>}
            </li>
          ))}
        </ol>
        <div className="inspector-row">
          {playing ? (
            <Button onClick={onStop}>⏸ 일시정지</Button>
          ) : (
            <Button onClick={onPlayFromStart}>▶ 처음부터 재생</Button>
          )}
          <Button disabled={stamps.length === 0} onClick={undoStamp} title="마지막으로 찍은 줄 취소 (Backspace)">
            ↩ 한 줄 되돌리기
          </Button>
        </div>
        <Button variant="primary" className="lyrics-tap-btn" disabled={done || !playing} onClick={stamp}>
          {done ? '모든 줄 완료!' : `지금! → "${lines[stamps.length] === '' ? '(간주)' : lines[stamps.length]}"`}
        </Button>
        <div className="inspector-row">
          <Button variant="primary" disabled={stamps.length === 0} onClick={finish}>
            완료 ({stamps.length}/{lines.length}줄)
          </Button>
          <Button onClick={onCancel}>취소</Button>
        </div>
      </div>
    </aside>
  )
}
