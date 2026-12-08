import type { BrowserWindow } from 'electron';

/**
 * 主窗口引用的独立存放处。
 *
 * 背景：report.service.ts 需要从任意位置拿到主窗口（用于隐藏窗口渲染 PDF）。
 * 若直接从 '../main'（入口模块）导入 getMainWindow，会形成
 * 入口 → IPC → 服务 → 入口 的循环依赖。打包器为打破该环会把入口内联两份，
 * 导致 app.whenReady()/initializeApp() 执行两遍、IPC 重复注册报错。
 * 把窗口引用抽到这个无依赖的叶子模块后，环被打断，入口只保留一份。
 */
let mainWindow: BrowserWindow | null = null;

export function setMainWindow(window: BrowserWindow | null): void {
  mainWindow = window;
}

export function getMainWindow(): BrowserWindow | null {
  return mainWindow;
}
