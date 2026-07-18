import assert from 'node:assert/strict'
import test from 'node:test'
import { acceptStamp, lyricsToLines, LAST_LINE_DURATION, MIN_LINE_DURATION } from '../src/video/lyrics.ts'

test('줄 순서대로 찍힌 타이밍이 다음 줄 시작을 이전 줄 끝으로 삼는다', () => {
  assert.deepEqual(lyricsToLines(['a', 'b'], [1, 3], 100), [
    { text: 'a', start: 1, end: 3 },
    { text: 'b', start: 3, end: 3 + LAST_LINE_DURATION },
  ])
})

test('빈 줄(간주)은 이전 줄만 끝내고 자막을 만들지 않는다', () => {
  assert.deepEqual(lyricsToLines(['a', '', 'b'], [1, 3, 10], 100), [
    { text: 'a', start: 1, end: 3 },
    { text: 'b', start: 10, end: 10 + LAST_LINE_DURATION },
  ])
})

test('마지막 줄 길이는 음원 끝을 넘지 않는다', () => {
  assert.deepEqual(lyricsToLines(['a'], [98], 100), [{ text: 'a', start: 98, end: 100 }])
})

test('찍지 않은 뒷줄은 결과에 포함되지 않는다', () => {
  assert.deepEqual(lyricsToLines(['a', 'b', 'c'], [1], 100), [{ text: 'a', start: 1, end: 1 + LAST_LINE_DURATION }])
})

test('음원 끝 직전에 찍힌 마지막 줄처럼 최소 길이 미만이면 버린다', () => {
  assert.deepEqual(lyricsToLines(['a'], [99.99], 100), [])
})

test('직전 찍기보다 뒤로 간 시각(시킹/루프)은 거부한다', () => {
  assert.equal(acceptStamp([5], 3, 10), false)
  assert.equal(acceptStamp([5], 5 + MIN_LINE_DURATION / 2, 10), false)
  assert.equal(acceptStamp([5], 6, 10), true)
})

test('첫 찍기는 어떤 시각이든 받고, 줄 수를 넘는 찍기는 거부한다', () => {
  assert.equal(acceptStamp([], 0, 3), true)
  assert.equal(acceptStamp([1, 2, 3], 4, 3), false)
})
