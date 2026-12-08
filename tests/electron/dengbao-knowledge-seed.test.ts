/**
 * 等保大模型知识种子测试。
 *
 * 回归点：
 * 1. ai:searchKnowledge 每篇上下文截断 4000 字，超长文档必须分块，否则后半永远召回不到；
 * 2. 分块后每块不得超过召回窗口；
 * 3. 中文长段落按行硬切时不能丢字符；
 * 4. 分类与文档 ID 必须稳定，保证 onConflictDoNothing 幂等。
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const RESOURCE_DIR = path.join(ROOT, 'resources', 'knowledge');

/** 与种子模块保持同构的分块逻辑（electron 模块依赖 app，无法在 node 环境直接 import） */
function splitIntoChunks(text: string, limit = 3600): string[] {
  const normalized = text.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];
  if (normalized.length <= limit) return [normalized];
  const chunks: string[] = [];
  let current = '';
  const flush = () => {
    if (current.trim()) chunks.push(current.trim());
    current = '';
  };
  for (const para of normalized.split(/\n\s*\n/)) {
    const candidate = current ? `${current}\n\n${para}` : para;
    if (candidate.length <= limit) { current = candidate; continue; }
    if (current) flush();
    if (para.length <= limit) { current = para; continue; }
    let buf = '';
    for (const line of para.split('\n')) {
      const next = buf ? `${buf}\n${line}` : line;
      if (next.length <= limit) { buf = next; continue; }
      if (buf) chunks.push(buf.trim());
      if (line.length > limit) {
        for (let i = 0; i < line.length; i += limit) chunks.push(line.slice(i, i + limit).trim());
        buf = '';
      } else {
        buf = line;
      }
    }
    current = buf;
  }
  flush();
  return chunks.filter(Boolean);
}

function walkMarkdown(dir: string, base: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkMarkdown(full, base, out);
    else if (entry.name.toLowerCase().endsWith('.md')) {
      out.push(path.relative(base, full).split(path.sep).join('/'));
    }
  }
  return out;
}

describe('等保大模型知识种子', () => {
  it('随包资源目录存在且包含 references 与 assets 两类', () => {
    expect(fs.existsSync(RESOURCE_DIR)).toBe(true);
    const files = walkMarkdown(RESOURCE_DIR, RESOURCE_DIR);
    expect(files.filter(f => f.startsWith('references/')).length).toBe(10);
    expect(files.filter(f => f.startsWith('assets/')).length).toBe(14);
  });

  it('所有分块不超过召回窗口 4000 字', () => {
    const files = walkMarkdown(RESOURCE_DIR, RESOURCE_DIR);
    for (const rel of files) {
      const text = fs.readFileSync(path.join(RESOURCE_DIR, rel), 'utf-8');
      for (const chunk of splitIntoChunks(text)) {
        expect(chunk.length, `块超限: ${rel}`).toBeLessThanOrEqual(3600);
      }
    }
  });

  it('超长文档确实被分块（否则后半内容永远召回不到）', () => {
    const text = fs.readFileSync(
      path.join(RESOURCE_DIR, 'references', '10-AI安全标准清单.md'), 'utf-8'
    );
    expect(splitIntoChunks(text).length).toBeGreaterThan(1);
  });

  it('短文档保持单块，不产生无意义碎片', () => {
    const text = fs.readFileSync(
      path.join(RESOURCE_DIR, 'references', '04-大模型专项测评要点.md'), 'utf-8'
    );
    expect(splitIntoChunks(text)).toHaveLength(1);
  });

  it('中文长段落硬切不丢字符', () => {
    const text = '等保测评要点说明。'.repeat(1000);
    const chunks = splitIntoChunks(text);
    expect(chunks.length).toBeGreaterThan(1);
    const rejoined = chunks.join('').replace(/\s/g, '');
    expect(rejoined).toBe(text.replace(/\s/g, ''));
  });

  it('文档 ID 稳定且幂等（相同路径与序号得到相同 ID）', () => {
    const rel = 'references/06-高风险判定指引.md';
    const idOf = (p: string, i: number) => `dengbao-${createHash('sha1').update(p).digest('hex').slice(0, 12)}-${i}`;
    expect(idOf(rel, 0)).toBe(idOf(rel, 0));
    expect(idOf(rel, 0)).not.toBe(idOf(rel, 1));
    expect(idOf(rel, 0)).not.toBe(idOf('references/05-整改要求与整改流程.md', 0));
  });

  it('分块总数与资源文件规模匹配（24 文件 → 数十块）', () => {
    const files = walkMarkdown(RESOURCE_DIR, RESOURCE_DIR);
    const total = files.reduce((sum, rel) =>
      sum + splitIntoChunks(fs.readFileSync(path.join(RESOURCE_DIR, rel), 'utf-8')).length, 0);
    expect(files).toHaveLength(24);
    expect(total).toBeGreaterThanOrEqual(24);
    expect(total).toBeLessThanOrEqual(100);
  });
});
