/**
 * AI 任务取消注册表测试。
 *
 * 背景：ai.ipc.ts 里「问题描述」的单条与批量分析共用一个全局
 * AbortController 引用，批量在跑时触发单条会覆盖该引用，单条 finally
 * 又无条件置 null，导致批量的取消按钮失效、云端请求继续跑。其余三组
 * 分析早已改用注册表，本轮把该组接入并抽出共享实现便于锁定语义。
 */
import { describe, it, expect } from 'vitest';
import { AbortRegistry } from '../../shared/abort-registry';

describe('AbortRegistry', () => {
  it('没有在途任务时 cancelAll 返回 false', () => {
    const registry = new AbortRegistry();
    expect(registry.cancelAll()).toBe(false);
  });

  it('cancelAll 中止该组全部在途任务', () => {
    const registry = new AbortRegistry();
    const batch = new AbortController();
    const single = new AbortController();
    registry.register(batch);
    registry.register(single);

    expect(registry.cancelAll()).toBe(true);
    expect(batch.signal.aborted).toBe(true);
    expect(single.signal.aborted).toBe(true);
  });

  it('单条任务结束后 unregister，不会清掉批量任务的可取消性（本轮回归）', () => {
    const registry = new AbortRegistry();
    const batch = new AbortController();
    const single = new AbortController();
    registry.register(batch);
    registry.register(single);

    // 模拟：批量在跑 → 单条启动并先完成 → 单条 finally 只注销自己
    registry.unregister(single);
    expect(single.signal.aborted).toBe(false);

    // 用户点「取消批量」：批量的控制器必须仍在注册表里
    expect(registry.cancelAll()).toBe(true);
    expect(batch.signal.aborted).toBe(true);
    expect(single.signal.aborted).toBe(false);
  });

  it('重复 register 同一个控制器不产生重复取消', () => {
    const registry = new AbortRegistry();
    const c = new AbortController();
    registry.register(c);
    registry.register(c);
    expect(registry.cancelAll()).toBe(true);
    expect(c.signal.aborted).toBe(true);
  });

  it('cancelAll 后清空：再次调用返回 false，后续新任务独立生效', () => {
    const registry = new AbortRegistry();
    const first = new AbortController();
    registry.register(first);
    expect(registry.cancelAll()).toBe(true);
    expect(registry.cancelAll()).toBe(false);

    const later = new AbortController();
    registry.register(later);
    expect(registry.cancelAll()).toBe(true);
    expect(later.signal.aborted).toBe(true);
  });

  it('unregister 未登记的控制器是安全的空操作', () => {
    const registry = new AbortRegistry();
    expect(() => registry.unregister(new AbortController())).not.toThrow();
    expect(registry.cancelAll()).toBe(false);
  });
});
