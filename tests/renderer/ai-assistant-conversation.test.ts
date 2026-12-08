/**
 * AI 助手跨项目会话混入回归测试。
 *
 * 修复点：进入页面原先无条件恢复「最近更新的会话」，而项目下拉默认第一个项目，
 * 两者可能属于不同项目，导致旧项目上下文被带进新对话。
 *
 * 恢复逻辑位于 onMounted 回调内，无法像独立函数那样直接提取执行；
 * 这里做两层保护：① 源码结构断言（确保按当前项目匹配）；
 * ② 匹配算法行为测试（纯函数复现，守住「有匹配才恢复」的语义）。
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SFC_PATH = path.resolve(__dirname, '../../src/views/ai-assistant/index.vue');

type Conversation = { id: string; title: string; projectId: string | null; updatedAt: string };

/** 与 onMounted 中恢复逻辑等价的纯函数，用于验证语义 */
function pickConversationToRestore(conversations: Conversation[], selectedProjectId: string): Conversation | null {
  if (conversations.length === 0) return null;
  return conversations.find(c => c.projectId === selectedProjectId) ?? null;
}

describe('AI 助手会话按项目恢复', () => {
  const conversations: Conversation[] = [
    { id: 'c1', title: '项目A会话', projectId: 'p1', updatedAt: '2026-12-08T18:00:00Z' },
    { id: 'c2', title: '项目B会话', projectId: 'p2', updatedAt: '2026-12-08T19:00:00Z' },
  ];

  it('存在当前项目会话时恢复它，而不是最近更新的其它项目会话', () => {
    const picked = pickConversationToRestore(conversations, 'p1');
    expect(picked?.id).toBe('c1');
  });

  it('当前项目无会话时保持空会话，由首条消息自动新建', () => {
    expect(pickConversationToRestore(conversations, 'p3')).toBeNull();
    expect(pickConversationToRestore([], 'p1')).toBeNull();
  });

  it('源码中先加载项目再恢复会话，且按 projectId 匹配', () => {
    const src = fs.readFileSync(SFC_PATH, 'utf8');
    expect(src).toContain('await loadProjects();');
    expect(src).toContain('await loadConversations();');
    expect(src).toContain('conversations.value.find(c => c.projectId === selectedProjectId.value)');
    expect(src).not.toContain('await openConversation(conversations.value[0].id);');
  });

  it('切换项目时对跨项目会话给出提示，但不强制切断', () => {
    const src = fs.readFileSync(SFC_PATH, 'utf8');
    expect(src).toContain("watch(selectedProjectId, (next, prev) => {");
    expect(src).toContain('继续对话会携带该项目的历史上下文，建议新建会话');
    // 不应自动清空 messages / activeConversationId，避免破坏跨项目查阅
    const watchBlock = src.slice(src.indexOf('watch(selectedProjectId'), src.indexOf('onMounted(async () => {'));
    expect(watchBlock).not.toContain('messages.value = []');
    expect(watchBlock).not.toContain('activeConversationId.value = \'\'');
  });

  it('会话下拉展示所属项目，便于识别跨项目会话', () => {
    const src = fs.readFileSync(SFC_PATH, 'utf8');
    expect(src).toContain(':label="conversationProjectLabel(c)"');
    expect(src).toContain('function conversationProjectLabel(c: ConversationMeta): string');
  });
});
