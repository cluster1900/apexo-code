export function groupOptions<T>(options: T[], groupBy?: (item: T) => string) {
  const groups: Record<string, [T, ...T[]]> = Object.create(null)
  for (const item of options) {
    const category = groupBy ? groupBy(item) : ""
    const group = groups[category]
    if (!group) {
      groups[category] = [item]
      continue
    }
    group.push(item)
  }
  return Object.entries(groups)
}
