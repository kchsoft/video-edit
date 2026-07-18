interface Closable {
  close(): void
}

/** 살아 있는 id의 리소스만 남기고 제거되는 네이티브 리소스를 즉시 해제한다. */
export function retainResources<T extends Closable>(resources: Map<number, T>, alive: Set<number>): Map<number, T> {
  let next: Map<number, T> | null = null
  for (const [id, resource] of resources) {
    if (alive.has(id)) continue
    if (!next) next = new Map(resources)
    next.delete(id)
    resource.close()
  }
  return next ?? resources
}

export function closeResources<T extends Closable>(resources: Map<number, T>): void {
  for (const resource of resources.values()) resource.close()
}
