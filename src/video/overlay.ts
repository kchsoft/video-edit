/** 프로젝트 타임라인 위 지정 구간에 표시되는 고정 위치 텍스트. */
export interface TextOverlay {
  id: number
  text: string
  start: number
  end: number
}

let nextOverlayId = 1

export function makeOverlay(text: string, start: number, end: number): TextOverlay {
  return { id: nextOverlayId++, text, start, end }
}

export function overlayAt(overlays: TextOverlay[], t: number): TextOverlay | null {
  return overlays.find((o) => t >= o.start && t < o.end) ?? null
}

/** 프레임(캔버스)에 자막 스타일 텍스트를 그린다. 큰 글자, 흰색+검은 외곽선의 기본 스타일. */
export function drawOverlayText(
  ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D,
  text: string,
  width: number,
  height: number,
) {
  const fontSize = Math.round(height * 0.08)
  ctx.font = `bold ${fontSize}px system-ui, sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  ctx.lineWidth = Math.max(2, fontSize * 0.12)
  ctx.strokeStyle = 'rgba(0,0,0,0.85)'
  ctx.fillStyle = '#fff'
  const x = width / 2
  const y = height * 0.88
  ctx.strokeText(text, x, y)
  ctx.fillText(text, x, y)
}
