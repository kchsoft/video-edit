const tails = new Map<string, Promise<unknown>>()

/** 같은 key의 비동기 작업을 호출 순서대로 직렬 실행한다. 앞 작업 실패는 다음 작업을 막지 않는다. */
export function enqueueByKey<T>(key: string, task: () => Promise<T>): Promise<T> {
  const previous = tails.get(key) ?? Promise.resolve()
  const current = previous.catch(() => undefined).then(task)
  tails.set(key, current)
  void current
    .finally(() => {
      if (tails.get(key) === current) tails.delete(key)
    })
    .catch(() => undefined)
  return current
}
