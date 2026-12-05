/**
 * docx 内嵌图片抽取门禁：只取 word/media 位图、稳定命名幂等、数量上限、异常不抛错。
 * 用真实 adm-zip 构造样本；electron 环境与日志用 vi.mock 隔离。
 */
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'docimg-'));
const appData = path.join(tmpRoot, 'appdata');

vi.mock('electron-log', () => ({ default: { info: () => {}, warn: () => {}, error: () => {} } }));
vi.mock('../../electron/main/paths', () => ({
  getAppDataPath: async () => appData,
}));

const AdmZip = require('adm-zip');

// 1x1 透明 PNG
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
  'base64',
);
// 最小 JPEG（仅用于验证扩展名过滤，内容无需可被解码，抽取层只按字节落盘）
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xd9]);

function makeDocx(name: string, entries: Array<[string, Buffer]>): string {
  const p = path.join(tmpRoot, name);
  const zip = new AdmZip();
  zip.addFile('[Content_Types].xml', Buffer.from('<Types/>'));
  zip.addFile('word/document.xml', Buffer.from('<document/>'));
  for (const [entry, buf] of entries) zip.addFile(entry, buf);
  zip.writeZip(p);
  return p;
}

afterAll(() => {
  try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch { /* ignore */ }
});

describe('docx 内嵌图片抽取', () => {
  it('抽取 word/media 下的位图，忽略非 media 与非图片', async () => {
    const { extractEmbeddedImages } = await import('../../electron/utils/doc-image-extract');
    const docx = makeDocx('a.docx', [
      ['word/media/image1.png', PNG],
      ['word/media/image2.jpeg', JPEG],
      ['word/media/image3.emf', Buffer.from([1, 2, 3])], // 矢量图，跳过
      ['word/media/image4.wmf', Buffer.from([1, 2, 3])], // 矢量图，跳过
      ['word/document.xml', Buffer.from('<d/>')],        // 覆盖也不在 media 下
      ['docProps/thumb.png', PNG],                        // 非 word/media，跳过
    ]);
    const out = await extractEmbeddedImages(docx);
    expect(out).toHaveLength(2);
    expect(out.some(p => p.endsWith('.png'))).toBe(true);
    expect(out.some(p => p.endsWith('.jpeg'))).toBe(true);
    for (const p of out) {
      expect(fs.existsSync(p)).toBe(true);
      expect(p).toContain('doc-embedded-images');
      // 文件名带文档名前缀：AI/预览看到证据名即可判断图片出自哪份文档
      expect(path.basename(p)).toContain('a_');
    }
  });

  it('同一文档重复抽取文件名稳定（幂等覆盖，不累积）', async () => {
    const { extractEmbeddedImages } = await import('../../electron/utils/doc-image-extract');
    const docx = makeDocx('b.docx', [['word/media/image1.png', PNG]]);
    const first = await extractEmbeddedImages(docx);
    const second = await extractEmbeddedImages(docx);
    expect(first).toEqual(second);
  });

  it('非 docx、无图片、损坏文件均返回空数组且不抛错', async () => {
    const { extractEmbeddedImages } = await import('../../electron/utils/doc-image-extract');
    expect(await extractEmbeddedImages('')).toEqual([]);
    expect(await extractEmbeddedImages(path.join(tmpRoot, 'nope.docx'))).toEqual([]);
    const plain = path.join(tmpRoot, 'plain.docx');
    fs.writeFileSync(plain, 'not a zip');
    expect(await extractEmbeddedImages(plain)).toEqual([]);
    const noImg = makeDocx('noimg.docx', []);
    expect(await extractEmbeddedImages(noImg)).toEqual([]);
  });

  it('数量上限 20 张', async () => {
    const { extractEmbeddedImages } = await import('../../electron/utils/doc-image-extract');
    const entries: Array<[string, Buffer]> = [];
    for (let i = 0; i < 30; i++) entries.push([`word/media/img${i}.png`, PNG]);
    const docx = makeDocx('many.docx', entries);
    const out = await extractEmbeddedImages(docx);
    expect(out).toHaveLength(20);
  });
});
