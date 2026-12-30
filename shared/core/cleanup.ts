/** 保持清理顺序。某一步失败时仍释放后续资源，最后统一报告。 */
export async function cleanupAll(...steps: Array<() => void | Promise<void>>) {
  const errors: unknown[] = [];
  for (const step of steps) {
    try {
      const result = step();
      if (result) await result;
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length) throw new AggregateError(errors, "插件卸载时部分资源清理失败");
}
