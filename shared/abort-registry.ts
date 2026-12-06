/**
 * 可取消 AI 任务的控制器注册表。
 *
 * 旧实现每组只有一个全局 AbortController 引用，单条与批量任务并发时会互相覆盖：
 * 先启动的任务取消无效、请求在云端继续跑并计费；某一方 finally 直接置 null 还会把
 * 另一方仍在途的控制器引用彻底清掉，取消通道返回 canceled:false。
 *
 * 改为每个任务独立登记后，cancelAll() 中止该组全部在途任务，「取消」语义明确为
 * 「停止这一组的所有分析」，不会出现取消漏网的任务；unregister() 保证任务正常结束后
 * 不会被后续取消波及。
 */
export class AbortRegistry {
  private controllers = new Set<AbortController>();

  register(controller: AbortController): void {
    this.controllers.add(controller);
  }

  unregister(controller: AbortController): void {
    this.controllers.delete(controller);
  }

  cancelAll(): boolean {
    if (this.controllers.size === 0) return false;
    for (const c of this.controllers) c.abort();
    this.controllers.clear();
    return true;
  }
}
