/** 保留清空字段的 null 值，跳过没有修改的配置。 */
export function changedFields<T extends object>(next: T, previous: T): Partial<T> {
  const patch: Partial<T> = {};
  for (const key of Object.keys(next) as (keyof T)[]) {
    if (next[key] !== previous[key]) patch[key] = next[key];
  }
  return patch;
}
