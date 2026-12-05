// @vitest-environment happy-dom
/**
 * 测评记录粘贴行为回归测试。
 *
 * 历史缺陷：是否整体覆盖文本框由「本页上一次 Ctrl+C 的模式」决定。
 * 从外部程序复制文字时本页收不到 Ctrl+C，状态残留，导致同一动作有时插入光标、
 * 有时整段覆盖（多行文字甚至被拆开覆盖后续多行）。修复后以当前粘贴目标为准：
 * 文本框内普通文字一律走浏览器默认插入，只有表格块才批量填充。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ref } from 'vue';

vi.mock('element-plus', () => ({
  ElMessage: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

import { createClipboardHandler } from '../../src/views/onsite-verification/utils/clipboard-handler';

function setup(rows: any[]) {
  const tableRows = ref(rows);
  const currentRowIndex = ref(0);
  const saveStatus = ref('idle') as any;
  const debounceAutoSave = vi.fn();
  const handler = createClipboardHandler({
    tableRows,
    currentRowIndex,
    saveStatus,
    loadScreenshotDataUrl: vi.fn(async () => null),
    debounceAutoSave,
    route: { params: { id: 'p1' } } as any,
    api: undefined,
  });
  return { tableRows, saveStatus, debounceAutoSave, handler };
}

function makePaste(text: string, targetTag = 'TEXTAREA', html = '') {
  const preventDefault = vi.fn();
  const event = {
    clipboardData: {
      getData: (type: string) => {
        if (type === 'text' || type === 'text/plain') return text;
        if (type === 'text/html') return html;
        return '';
      },
    },
    target: { tagName: targetTag },
    preventDefault,
  } as any;
  return { event, preventDefault };
}

const htmlTable = (cells: string[][]) =>
  `<table><tbody>${cells.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;

describe('测评记录文本框粘贴：外部文字不得整段覆盖', () => {
  beforeEach(() => vi.clearAllMocks());

  it('残留 cell 多格模式时，外部单段文字仍放行默认插入', () => {
    const { tableRows, handler } = setup([
      { itemId: 'a', conclusion: '原有结论不能丢' },
      { itemId: 'b', conclusion: '第二行' },
    ]);
    handler.setCopyMode('cell', 3);
    const { event, preventDefault } = makePaste('外部复制的一段文字');

    handler.handleConclusionPaste(event, 0);

    expect(preventDefault).not.toHaveBeenCalled();
    expect(tableRows.value[0].conclusion).toBe('原有结论不能丢');
    expect(tableRows.value[1].conclusion).toBe('第二行');
  });

  it('外部多行文字（无 Tab）不会被拆开覆盖后续多行', () => {
    const { tableRows, handler } = setup([
      { itemId: 'a', conclusion: '第一行原值' },
      { itemId: 'b', conclusion: '第二行原值' },
    ]);
    handler.setCopyMode('cell', 3);
    const { event, preventDefault } = makePaste('第一段\n第二段');

    handler.handleConclusionPaste(event, 0);

    expect(preventDefault).not.toHaveBeenCalled();
    expect(tableRows.value.map(r => r.conclusion)).toEqual(['第一行原值', '第二行原值']);
  });

  it('编辑态复制的单值仍放行默认插入', () => {
    const { tableRows, handler } = setup([{ itemId: 'a', conclusion: '原值' }]);
    handler.setCopyMode('edit');
    const { event, preventDefault } = makePaste('补充内容');

    handler.handleConclusionPaste(event, 0);

    expect(preventDefault).not.toHaveBeenCalled();
    expect(tableRows.value[0].conclusion).toBe('原值');
  });
});

describe('表格块粘贴仍保留批量填充能力', () => {
  beforeEach(() => vi.clearAllMocks());

  it('Excel 多行多列 HTML 粘到文本框仍批量填充并标脏', () => {
    const { tableRows, debounceAutoSave, handler } = setup([
      { itemId: 'a', conclusion: '', compliance: '', evidence: '' },
      { itemId: 'b', conclusion: '', compliance: '', evidence: '' },
    ]);
    const { event, preventDefault } = makePaste(
      '结论1\t符合\t证据1\n结论2\t不符合\t证据2',
      'TEXTAREA',
      htmlTable([['结论1', '符合', '证据1'], ['结论2', '不符合', '证据2']])
    );

    handler.handleConclusionPaste(event, 0);

    expect(preventDefault).toHaveBeenCalled();
    expect(tableRows.value[0].conclusion).toBe('结论1');
    expect(tableRows.value[1].conclusion).toBe('结论2');
    expect(tableRows.value[0].compliance).toBe('conform');
    expect(tableRows.value[0].evidence).toBe('证据1');
    expect(debounceAutoSave).toHaveBeenCalledTimes(2);
  });

  it('带 Tab 的多列纯文本仍批量填充', () => {
    const { tableRows, handler } = setup([
      { itemId: 'a', conclusion: '', compliance: '' },
      { itemId: 'b', conclusion: '', compliance: '' },
    ]);
    const { event, preventDefault } = makePaste('结论A\t部分符合\n结论B\t不适用');

    handler.handleConclusionPaste(event, 0);

    expect(preventDefault).toHaveBeenCalled();
    expect(tableRows.value.map(r => r.conclusion)).toEqual(['结论A', '结论B']);
    expect(tableRows.value.map(r => r.compliance)).toEqual(['partial', 'na']);
  });

  it('非文本框目标（单元格选中态）仍按整体替换语义写入', () => {
    const { tableRows, handler } = setup([{ itemId: 'a', conclusion: '旧值' }]);
    handler.setCopyMode('cell', 1);
    const { event, preventDefault } = makePaste('整格替换', 'TD');

    handler.handleConclusionPaste(event, 0);

    expect(preventDefault).toHaveBeenCalled();
    expect(tableRows.value[0].conclusion).toBe('整格替换');
  });
});
