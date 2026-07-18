import assert from 'node:assert/strict'
import test from 'node:test'
import { placeSubtitleBox } from '../src/video/subtitleLayout.ts'

test('좌상단 배경 박스는 4% 여백에 붙고 텍스트는 패딩만큼 안쪽에 놓인다', () => {
  assert.deepEqual(
    placeSubtitleBox('left', 'top', 1000, 500, 300, 60, 20, 10, 0, 0),
    { boxX: 40, boxY: 20, textX: 60, textY: 30 },
  )
})

test('우하단 배경 박스의 바깥쪽이 4% 여백을 지킨다', () => {
  assert.deepEqual(
    placeSubtitleBox('right', 'bottom', 1000, 500, 300, 60, 20, 10, 0, 0),
    { boxX: 620, boxY: 400, textX: 640, textY: 410 },
  )
})

test('중앙 배경 박스는 패딩을 포함한 전체 크기로 중앙 정렬한다', () => {
  assert.deepEqual(
    placeSubtitleBox('center', 'middle', 1000, 500, 300, 60, 20, 10, 0, 0),
    { boxX: 330, boxY: 210, textX: 350, textY: 220 },
  )
})
