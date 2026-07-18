/** 이미지/로고 오버레이 — 영상 전체 구간에 표시되는 워터마크/홍보 이미지. */

export interface ImageOverlay {
  id: number
  file: File
  /** 중심 위치, 프레임 크기 대비 % (0~100) */
  x: number
  y: number
  /** 프레임 폭 대비 이미지 폭 % */
  width: number
  /** 0~1 */
  opacity: number
}

let nextImageId = 1

/** 기본값: 우상단 워터마크 배치 */
export function makeImageOverlay(file: File): ImageOverlay {
  return { id: nextImageId++, file, x: 86, y: 12, width: 18, opacity: 1 }
}

export interface PreparedImage {
  overlay: ImageOverlay
  bitmap: ImageBitmap
}

export async function prepareImages(overlays: ImageOverlay[]): Promise<PreparedImage[]> {
  const prepared: PreparedImage[] = []
  try {
    for (const overlay of overlays) {
      prepared.push({ overlay, bitmap: await createImageBitmap(overlay.file) })
    }
    return prepared
  } catch (error) {
    for (const image of prepared) image.bitmap.close()
    throw error
  }
}

/** 내보내기 프레임에 이미지 오버레이들을 그린다 (비디오 위, 자막 아래). */
export function drawImageOverlays(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  images: PreparedImage[],
  frameW: number,
  frameH: number,
) {
  for (const { overlay, bitmap } of images) {
    const dw = (overlay.width / 100) * frameW
    const dh = dw * (bitmap.height / bitmap.width)
    const cx = (overlay.x / 100) * frameW
    const cy = (overlay.y / 100) * frameH
    ctx.globalAlpha = overlay.opacity
    ctx.drawImage(bitmap, cx - dw / 2, cy - dh / 2, dw, dh)
    ctx.globalAlpha = 1
  }
}
