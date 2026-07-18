import assert from 'node:assert/strict'
import test from 'node:test'
import { findFirstOverlap, isUntouchedSource, mapSampleWindow, mapTimelineToSourceTime } from '../src/video/timing.ts'

function assertWindow(
  actual: ReturnType<typeof mapSampleWindow>,
  expected: { timestamp: number; duration: number; sourceTimestamp: number },
) {
  assert.ok(actual)
  assert.ok(Math.abs(actual.timestamp - expected.timestamp) < 1e-12)
  assert.ok(Math.abs(actual.duration - expected.duration) < 1e-12)
  assert.ok(Math.abs(actual.sourceTimestamp - expected.sourceTimestamp) < 1e-12)
}

test('컷 시작보다 앞에서 시작한 첫 프레임은 겹치는 구간만 출력한다', () => {
  assertWindow(
    mapSampleWindow({ timestamp: 1, duration: 0.04 }, { start: 1.03, end: 2 }, 5, 1),
    { timestamp: 5, duration: 0.01, sourceTimestamp: 1.03 },
  )
})

test('컷 끝을 넘어가는 마지막 프레임은 range.end에서 잘린다', () => {
  assertWindow(
    mapSampleWindow({ timestamp: 1.98, duration: 0.04 }, { start: 1.03, end: 2 }, 5, 1),
    { timestamp: 5.95, duration: 0.02, sourceTimestamp: 1.98 },
  )
})

test('배속은 출력 타임스탬프와 프레임 길이에 같은 비율로 적용된다', () => {
  assertWindow(
    mapSampleWindow({ timestamp: 1.5, duration: 0.04 }, { start: 1, end: 2 }, 3, 2),
    { timestamp: 3.25, duration: 0.02, sourceTimestamp: 1.5 },
  )
})

test('컷 범위와 겹치지 않는 프레임은 출력하지 않는다', () => {
  assert.equal(mapSampleWindow({ timestamp: 2, duration: 0.04 }, { start: 1, end: 2 }, 0, 1), null)
})

test('단일 비디오 트랙에서 겹치는 첫 클립 쌍을 찾는다', () => {
  const clips = [
    { id: 1, start: 0, duration: 3 },
    { id: 2, start: 2.5, duration: 1 },
    { id: 3, start: 4, duration: 1 },
  ]
  assert.deepEqual(findFirstOverlap(clips), [1, 2])
})

test('맞닿은 클립과 1마이크로초 이하 부동소수점 오차는 겹침이 아니다', () => {
  assert.equal(
    findFirstOverlap([
      { id: 1, start: 0, duration: 3 },
      { id: 2, start: 3 - 1e-7, duration: 1 },
    ]),
    null,
  )
})

test('재배치·배속된 클립의 타임라인 커서를 원본 파일 시각으로 바꾼다', () => {
  assert.equal(mapTimelineToSourceTime(11, 10, 3, 2), 5)
})

test('원본 뒤쪽을 잘라낸 단일 클립은 패스스루 대상이 아니다', () => {
  assert.equal(
    isUntouchedSource([{ start: 0, duration: 1, sourceStart: 0, sourceEnd: 1, fileIndex: 0 }], 10),
    false,
  )
})

test('원본 전체와 정확히 대응하는 단일 클립만 패스스루 대상이다', () => {
  assert.equal(
    isUntouchedSource([{ start: 0, duration: 10, sourceStart: 0, sourceEnd: 10, fileIndex: 0 }], 10),
    true,
  )
})

test('오디오 샘플 반올림 한 칸 이내의 맞닿음은 겹침으로 보지 않는다', () => {
  const splitAt = 1.000012
  const roundedLeftDuration = Math.round(splitAt * 44_100) / 44_100
  assert.equal(
    findFirstOverlap(
      [
        { id: 1, start: 0, duration: roundedLeftDuration },
        { id: 2, start: splitAt, duration: 1 },
      ],
      1 / 44_100,
    ),
    null,
  )
})

test('A/V 트랙 길이가 수십 ms 어긋난 편집 안 한 파일은 패스스루를 유지한다', () => {
  // sourceEnd(오디오 길이) 9.95s vs 비디오 트랙 10.0s — AAC 프라이밍 수준의 차이
  assert.equal(
    isUntouchedSource([{ start: 0, duration: 9.95, sourceStart: 0, sourceEnd: 9.95, fileIndex: 0 }], 10),
    true,
  )
})

test('durationEpsilon 이상 꼬리를 잘라낸 클립은 여전히 패스스루가 아니다', () => {
  assert.equal(
    isUntouchedSource([{ start: 0, duration: 9.7, sourceStart: 0, sourceEnd: 9.7, fileIndex: 0 }], 10),
    false,
  )
})
