/**
 * 等保大模型测评知识种子（从随包 resources/knowledge 读取）。
 *
 * 设计要点：
 * 1. 内容来自随包资源文件，不硬编码进 TS —— 更新知识只需替换 resources/knowledge 下的 md。
 * 2. 每条文档带固定 id（按相对路径哈希），用 onConflictDoNothing 幂等插入，
 *    不覆盖用户在知识库页面对内置文档的手工修改。
 * 3. ai:searchKnowledge 的上下文窗口是每篇 4000 字，超过部分会被截断。
 *    因此对超长文件按段落分块，每块控制在 CHUNK_LIMIT 内，避免后半内容永远召回不到。
 * 4. 分块只影响检索粒度，原始全文仍可在知识库文档中查看（每块记录标注序号与总数）。
 */
import * as fs from 'fs';
import * as path from 'path';
import { app } from 'electron';
import { createHash } from 'crypto';

/** 种子版本：资源文件内容变化、增删文件时递增，触发重新补种 */
export const DENGBAO_KNOWLEDGE_SEED_VERSION = 1;

/** 与 ai:searchKnowledge 的 DOC_SNIPPET_LIMIT=4000 对齐，留余量避免截断 */
const CHUNK_LIMIT = 3600;

export interface DengbaoKnowledgeCategory {
  id: string;
  name: string;
  icon: string;
  color: string;
  sortOrder: number;
}

export interface DengbaoKnowledgeDocument {
  id: string;
  categoryId: string;
  title: string;
  type: string;
  description: string;
  version: string;
  tags: string;
  content: string;
}

/** 解析随包知识资源根目录：打包后取 process.resourcesPath，开发态取项目根 */
export function getKnowledgeResourceDir(): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'knowledge');
  }
  return path.join(process.cwd(), 'resources', 'knowledge');
}

function stableId(relPath: string, chunkIndex: number): string {
  const hash = createHash('sha1').update(relPath).digest('hex').slice(0, 12);
  return `dengbao-${hash}-${chunkIndex}`;
}

/**
 * 按段落切分 markdown，保证每块不超过 CHUNK_LIMIT。
 * 优先在空行（段落边界）切，段落本身超长时按行数硬切，避免中文字符被截断得过于破碎。
 */
export function splitIntoChunks(text: string, limit = CHUNK_LIMIT): string[] {
  const normalized = text.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];
  if (normalized.length <= limit) return [normalized];

  const paragraphs = normalized.split(/\n\s*\n/);
  const chunks: string[] = [];
  let current = '';

  const flush = () => {
    if (current.trim()) chunks.push(current.trim());
    current = '';
  };

  for (const para of paragraphs) {
    const candidate = current ? `${current}\n\n${para}` : para;
    if (candidate.length <= limit) {
      current = candidate;
      continue;
    }
    if (current) flush();
    if (para.length <= limit) {
      current = para;
      continue;
    }
    // 单个段落超长：按行硬切
    const lines = para.split('\n');
    let buf = '';
    for (const line of lines) {
      const next = buf ? `${buf}\n${line}` : line;
      if (next.length <= limit) {
        buf = next;
        continue;
      }
      if (buf) chunks.push(buf.trim());
      if (line.length > limit) {
        for (let i = 0; i < line.length; i += limit) {
          chunks.push(line.slice(i, i + limit).trim());
        }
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
    if (entry.isDirectory()) {
      walkMarkdown(full, base, out);
    } else if (entry.name.toLowerCase().endsWith('.md')) {
      out.push(path.relative(base, full).split(path.sep).join('/'));
    }
  }
  return out;
}

/** 由相对路径推导分类与标题 */
function classify(relPath: string): { categoryId: string; title: string; tags: string } {
  const name = path.basename(relPath, '.md');
  if (relPath.startsWith('references/')) {
    return {
      categoryId: 'cat-dengbao-ref',
      title: name,
      tags: `等保,大模型,参考资料,${name}`,
    };
  }
  return {
    categoryId: 'cat-dengbao-asset',
    title: name,
    tags: `等保,大模型,模板,${name}`,
  };
}

/**
 * 读取 resources/knowledge 生成种子数据。
 * 资源缺失时返回空数组（不阻断数据库初始化，仅记录告警由调用方处理）。
 */
export function getDengbaoKnowledgeSeed(): {
  categories: DengbaoKnowledgeCategory[];
  documents: DengbaoKnowledgeDocument[];
} {
  const baseDir = getKnowledgeResourceDir();
  const categories: DengbaoKnowledgeCategory[] = [
    {
      id: 'cat-dengbao',
      name: '等保大模型测评',
      icon: 'Reading',
      color: '#8B5CF6',
      sortOrder: 10,
    },
    {
      id: 'cat-dengbao-ref',
      name: '测评参考资料',
      icon: 'Document',
      color: '#409EFF',
      sortOrder: 11,
    },
    {
      id: 'cat-dengbao-asset',
      name: '制度与报告模板',
      icon: 'FolderOpened',
      color: '#67C23A',
      sortOrder: 12,
    },
  ];

  const documents: DengbaoKnowledgeDocument[] = [];
  const files = walkMarkdown(baseDir, baseDir).sort();
  for (const relPath of files) {
    let text: string;
    try {
      text = fs.readFileSync(path.join(baseDir, relPath), 'utf-8');
    } catch {
      continue;
    }
    const chunks = splitIntoChunks(text);
    if (chunks.length === 0) continue;
    const meta = classify(relPath);
    chunks.forEach((content, idx) => {
      const suffix = chunks.length > 1 ? `（${idx + 1}/${chunks.length}）` : '';
      documents.push({
        id: stableId(relPath, idx),
        categoryId: meta.categoryId,
        title: `${meta.title}${suffix}`,
        type: relPath.startsWith('references/') ? 'standard' : 'template',
        description: `来源：等保大模型测评技能包 ${relPath}${chunks.length > 1 ? `，全文分 ${chunks.length} 段` : ''}`,
        version: '1.2.0',
        tags: meta.tags,
        content,
      });
    });
  }

  return { categories, documents };
}
