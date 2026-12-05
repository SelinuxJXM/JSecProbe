import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import log from 'electron-log';
import { getAppDataPath } from '../main/paths';

// adm-zip 官方随包发布类型偏简（env.d.ts 的兜底声明只有写接口），这里用 require
// 走运行时 API（getEntries/getData），与项目内 backup.service.ts 的既有用法一致。
const AdmZip = require('adm-zip');

/** 单个文档最多提取的图片数（与 AI 图片附件的常规上限对齐，避免撑爆上下文） */
const MAX_IMAGES_PER_DOC = 20;
/** 跳过异常大图（原始字节超过此值），与 ocr/编码侧的 20MB 口径一致 */
const MAX_SINGLE_IMAGE_BYTES = 20 * 1024 * 1024;
/** 只认常见位图格式（docx 内偶尔有 emf/wmf 矢量图，视觉模型读不了，跳过） */
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.bmp', '.webp']);

/**
 * 从 docx（本质是 zip 包）中提取「内嵌图片」，落盘到应用受管数据目录，返回图片路径数组。
 *
 * 背景：mammoth.extractRawText 只取文字，文档里贴的截图/拓扑图/配置界面会全部丢失，
 * AI 因此"看不到"图里的关键证据。把内嵌图片落到受管目录后，可原样并入现有截图链路
 * （validateScreenshotPath 允许、encodeImageToBase64 压缩、隐私模式脱敏、OCR、降档裁剪全部复用）。
 *
 * 设计要点：
 * - 只处理 .docx（OOXML）；旧版 .doc 二进制格式无法用 zip 解，返回空数组（文本侧已显式报错）。
 * - 非 docx / 读取失败 / 无图片一律返回空数组，不抛错——文档文字本身仍可用，不能因图失败而丢整份文档。
 * - 落盘文件名由「文档绝对路径的 hash + 序号」生成：同一文档反复分析覆盖同一批文件，不累积垃圾；
 *   不同文档 hash 不同，不冲突。受管目录内路径可直接喂给现有图片链路。
 * - 数量与单张大小都有上限，防止一份"图片墙"文档把上下文撑爆。
 */
export async function extractEmbeddedImages(docPath: string): Promise<string[]> {
  if (!docPath || !docPath.toLowerCase().endsWith('.docx')) return [];
  try {
    const zip = new AdmZip(docPath);
    const entries = zip.getEntries().filter((e: any) => {
      const name = String(e.entryName || '').toLowerCase();
      if (!name.startsWith('word/media/')) return false;
      return IMAGE_EXTS.has(path.extname(name));
    });
    if (entries.length === 0) return [];

    const dir = path.join(await getAppDataPath(), 'doc-embedded-images');
    fs.mkdirSync(dir, { recursive: true });
    // 用文档绝对路径 hash 做稳定前缀：同一文档重复分析覆盖同一批文件，不累积。
    const docHash = crypto.createHash('sha1').update(path.resolve(docPath)).digest('hex').slice(0, 16);
    // 保留文档名前缀（清洗路径非法字符 + 限长）：AI 看到证据文件名即可判断这张图出自哪份文档，
    // hash 仍保留用于防同名文档冲突、保证幂等覆盖。
    const docLabel = path.basename(docPath, path.extname(docPath))
      .replace(/[\\/:*?"<>|\s]+/g, '_')
      .slice(0, 40);
    const out: string[] = [];
    for (const [i, entry] of entries.slice(0, MAX_IMAGES_PER_DOC).entries()) {
      try {
        const buf = (entry as any).getData();
        if (!buf || buf.length === 0 || buf.length > MAX_SINGLE_IMAGE_BYTES) continue;
        const ext = path.extname(String(entry.entryName)).toLowerCase();
        const target = path.join(dir, `doc_${docHash}_${docLabel}_${i}${ext}`);
        fs.writeFileSync(target, buf);
        out.push(target);
      } catch (err: any) {
        log.warn(`[文档图片提取] 单张失败: ${entry.entryName}, ${err.message}`);
      }
    }
    if (out.length > 0) {
      log.info(`[文档图片提取] ${path.basename(docPath)}: 已提取 ${out.length} 张内嵌图片`);
    }
    return out;
  } catch (err: any) {
    // 损坏的 docx / 非 zip 内容：静默降级为"无内嵌图片"，不影响文字分析
    log.warn(`[文档图片提取] ${path.basename(docPath)} 失败: ${err.message}`);
    return [];
  }
}
