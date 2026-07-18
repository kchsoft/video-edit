export type HorizontalAnchor = 'left' | 'center' | 'right'
export type VerticalAnchor = 'top' | 'middle' | 'bottom'

export interface SubtitleBoxPlacement {
  boxX: number
  boxY: number
  textX: number
  textY: number
}

/** DOM의 border-box 배치와 같은 기준으로 자막 배경 박스와 텍스트 원점을 계산한다. */
export function placeSubtitleBox(
  horizontal: HorizontalAnchor,
  vertical: VerticalAnchor,
  frameWidth: number,
  frameHeight: number,
  contentWidth: number,
  contentHeight: number,
  paddingX: number,
  paddingY: number,
  offsetX: number,
  offsetY: number,
): SubtitleBoxPlacement {
  const marginX = frameWidth * 0.04
  const marginY = frameHeight * 0.04
  const boxWidth = contentWidth + paddingX * 2
  const boxHeight = contentHeight + paddingY * 2
  const boxX =
    horizontal === 'left'
      ? marginX + offsetX
      : horizontal === 'right'
        ? frameWidth - marginX - boxWidth + offsetX
        : (frameWidth - boxWidth) / 2 + offsetX
  const boxY =
    vertical === 'top'
      ? marginY + offsetY
      : vertical === 'bottom'
        ? frameHeight - marginY - boxHeight + offsetY
        : (frameHeight - boxHeight) / 2 + offsetY
  return { boxX, boxY, textX: boxX + paddingX, textY: boxY + paddingY }
}
