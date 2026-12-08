// @vitest-environment happy-dom
/**
 * 系统构成表格粘贴行为回归测试。
 *
 * 修复点：旧 handleTablePaste 用 colIndex - 1 推算字段，漏算表格开头的
 * 「选择」「序号」两个 <td>，导致 Excel 整列粘贴整体右移一位；同时用
 * visibleAssets 的行号直接索引 assetList，筛选态下贴错行。
 *
 * 这里直接从 SFC 源码提取真实函数执行，避免测试与业务代码各写一份逻辑而漂移。
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { transformSync } from 'esbuild';
import { Window } from 'happy-dom';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SFC_PATH = path.resolve(__dirname, '../../src/views/system-composition/index.vue');

function extractFunction(name: string): string {
  const src = fs.readFileSync(SFC_PATH, 'utf8');
  const signature = `function ${name}(`;
  const start = src.indexOf(signature);
  if (start < 0) throw new Error(`未找到函数 ${name}`);
  let depth = 0;
  let end = -1;
  for (let i = start; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') {
      depth--;
      if (depth === 0) {
        end = i + 1;
        break;
      }
    }
  }
  if (end < 0) throw new Error(`函数 ${name} 大括号未闭合`);
  return transformSync(src.slice(start, end), { loader: 'ts', format: 'cjs' })
    .code.replace(/^"use strict";?\s*/, '');
}

const EDITABLE_COLS = [
  'name', 'isVirtual', 'os', 'version', 'dbSystem', 'middleware',
  'deviceUsage', 'description', 'quantity', 'ip', 'importance', 'isAssessmentTarget',
];

function buildHarness(rows: Array<{ id: string; name: string }>, withDataField = true) {
  const captured: Array<{ row: unknown; field: string; prevented: boolean }> = [];
  const factory = new Function(
    'getEditableColumns', 'visibleAssets', 'handlePaste',
    `${extractFunction('handleTablePaste')}; return handleTablePaste;`
  );
  const handleTablePaste = factory(
    () => EDITABLE_COLS,
    { value: rows },
    (event: { preventDefault: () => void }, row: unknown, field: string) => {
      let prevented = false;
      event.preventDefault = () => { prevented = true; };
      captured.push({ row, field, prevented });
    }
  ) as (event: { target: HTMLElement; preventDefault: () => void }) => void;

  const w = new Window();
  const makeCell = (field: string | null) =>
    `<td><div${withDataField && field ? ` data-field="${field}"` : ''}><input /></div></td>`;
  const makeRow = (n: number) =>
    `<tr><td><input type="checkbox" /></td><td>${n}</td>` +
    EDITABLE_COLS.map(f => makeCell(f)).join('') + '</tr>';
  w.document.body.innerHTML = `<table><tbody>${makeRow(1)}${makeRow(2)}</tbody></table>`;
  const tbody = w.document.querySelector('tbody')!;
  // happy-dom 的 tbody.rows / tr.cells 不是可迭代 HTMLCollection，
  // 测试中补成数组以对齐浏览器行为（业务代码使用 Array.from(...)）
  const trs = Array.from(tbody.querySelectorAll('tr'));
  for (const tr of trs) {
    Object.defineProperty(tr, 'cells', { value: Array.from(tr.querySelectorAll('td')) });
  }
  Object.defineProperty(tbody, 'rows', { value: trs });

  return { handleTablePaste, tbody, captured };
}

function pasteAt(harness: ReturnType<typeof buildHarness>, rowIdx: number, field: string) {
  const tr = harness.tbody.rows[rowIdx] as HTMLTableRowElement;
  const input = tr.querySelector(`div[data-field="${field}"] input`) as HTMLInputElement;
  harness.handleTablePaste({ target: input, preventDefault() {} });
}

describe('handleTablePaste 整列粘贴字段定位', () => {
  it('点「名称」贴入 name，不再右移到 isVirtual', () => {
    const h = buildHarness([{ id: 'r1', name: 'A' }, { id: 'r2', name: 'B' }]);
    pasteAt(h, 0, 'name');
    expect(h.captured).toHaveLength(1);
    expect(h.captured[0].field).toBe('name');
  });

  it('点「数据库系统及版本」贴入 dbSystem，不再右移到 middleware', () => {
    const h = buildHarness([{ id: 'r1', name: 'A' }]);
    pasteAt(h, 0, 'dbSystem');
    expect(h.captured[0].field).toBe('dbSystem');
  });

  it('所有 12 个可编辑字段均按 data-field 正确定位', () => {
    for (const field of EDITABLE_COLS) {
      const h = buildHarness([{ id: 'r1', name: 'A' }]);
      pasteAt(h, 0, field);
      expect(h.captured[0]?.field, `字段 ${field}`).toBe(field);
    }
  });

  it('未绑定 data-field 时用 colIndex - 2 兜底，仍定位正确', () => {
    const h = buildHarness([{ id: 'r1', name: 'A' }], false);
    const tr = h.tbody.rows[0] as HTMLTableRowElement;
    const input = tr.querySelectorAll('td')[2].querySelector('input')!;
    h.handleTablePaste({ target: input, preventDefault() {} });
    expect(h.captured[0]?.field).toBe('name');
  });

  it('筛选态下按可见行对象定位，不按视图行号索引 assetList', () => {
    const all = [{ id: 'r1', name: 'A' }, { id: 'r2', name: 'B' }];
    const visible = [all[1]]; // 模拟筛选后只剩第二行
    const h = buildHarness(visible);
    pasteAt(h, 0, 'os');
    expect(h.captured[0]?.row).toBe(visible[0]);
    expect(h.captured[0]?.field).toBe('os');
  });

  it('粘贴目标不在表格内时直接忽略', () => {
    const h = buildHarness([{ id: 'r1', name: 'A' }]);
    const outside = h.tbody.ownerDocument.createElement('input');
    h.tbody.ownerDocument.body.appendChild(outside);
    h.handleTablePaste({ target: outside, preventDefault() {} });
    expect(h.captured).toHaveLength(0);
  });
});
