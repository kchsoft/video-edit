import assert from 'node:assert/strict'
import test from 'node:test'
import { prepareImages, type ImageOverlay } from '../src/video/imageOverlay.ts'

test('이미지 준비 중 하나가 실패하면 이미 만든 bitmap을 닫는다', async () => {
  let firstClosed = false
  Object.assign(globalThis, {
    createImageBitmap: async (file: { name: string }) => {
      if (file.name === 'bad') throw new Error('decode failed')
      return { close: () => (firstClosed = true) }
    },
  })
  const overlay = (name: string, id: number): ImageOverlay => ({
    id,
    file: { name } as File,
    x: 50,
    y: 50,
    width: 10,
    opacity: 1,
  })

  await assert.rejects(prepareImages([overlay('good', 1), overlay('bad', 2)]), /decode failed/)
  assert.equal(firstClosed, true)
})
