import { getAudioContext } from './decode'
import { totalDuration, type Clip } from './timeline'

/**
 * 타임라인(클립 목록) 재생 엔진. from부터 (선택 구간이 있으면 until까지) 재생하고,
 * 각 클립을 개별 소스로 스케줄링한다. 빈 공간은 무음으로 지나간다.
 * 진행 위치는 onTick으로, 종료는 onEnded로 알린다.
 */
export class Player {
  private sources: AudioBufferSourceNode[] = []
  private playing = false
  private startedAt = 0 // ctx.currentTime 기준 재생 시작 시각
  private offset = 0 // 타임라인 상 재생 시작 위치(초)
  private endAt = 0 // 타임라인 상 재생 종료 위치(초)
  private rafId = 0
  private loopArgs: { clips: Clip[]; from: number; until?: number } | null = null

  constructor(
    private onTick: (position: number) => void,
    private onEnded: () => void,
  ) {}

  get isPlaying(): boolean {
    return this.playing
  }

  play(clips: Clip[], from: number, until?: number, loop = false) {
    this.stop()
    this.loopArgs = loop ? { clips, from, until } : null
    const ctx = getAudioContext()
    if (ctx.state === 'suspended') void ctx.resume()

    const end = until ?? totalDuration(clips)
    if (end - from <= 0) return

    const t0 = ctx.currentTime + 0.03 // 스케줄링 여유
    for (const clip of clips) {
      const begin = Math.max(from, clip.start)
      const stopAt = Math.min(end, clip.start + clip.buffer.duration)
      if (stopAt - begin <= 0) continue
      const src = ctx.createBufferSource()
      src.buffer = clip.buffer
      src.connect(ctx.destination)
      src.start(t0 + (begin - from), begin - clip.start, stopAt - begin)
      this.sources.push(src)
    }

    this.playing = true
    this.offset = from
    this.startedAt = t0
    this.endAt = end
    this.tick()
  }

  stop() {
    if (this.rafId) cancelAnimationFrame(this.rafId)
    this.rafId = 0
    this.playing = false
    for (const src of this.sources) {
      try {
        src.stop()
      } catch {
        // 이미 종료된 소스는 무시
      }
      src.disconnect()
    }
    this.sources = []
  }

  /** 현재 재생 위치(초). 재생 중이 아니면 null. */
  position(): number | null {
    if (!this.playing) return null
    const elapsed = getAudioContext().currentTime - this.startedAt
    return Math.min(this.endAt, Math.max(this.offset, this.offset + elapsed))
  }

  private tick = () => {
    const pos = this.position()
    if (pos === null) return
    this.onTick(pos)
    if (pos >= this.endAt) {
      const loop = this.loopArgs
      if (loop) {
        this.play(loop.clips, loop.from, loop.until, true)
      } else {
        this.stop()
        this.onEnded()
      }
      return
    }
    this.rafId = requestAnimationFrame(this.tick)
  }
}
