<template>
  <!-- 文件预览弹窗 -->
  <el-dialog
    :model-value="visible"
    @update:model-value="$emit('update:visible', $event)"
    width="800px"
    :title="file?.name || '文件预览'"
    class="file-preview-dialog"
    :show-close="true"
  >
    <div class="file-preview-container">
      <div v-if="loading" class="preview-loading">正在加载文件...</div>
      <div v-else-if="error" class="preview-error">{{ error }}</div>
      <div v-else-if="file?.fileType === 'image'" class="preview-image-wrapper">
        <img :src="fileSrc" :alt="file.name" class="preview-image" />
      </div>
      <div v-else-if="file?.fileType === 'pdf'" class="preview-pdf-wrapper">
        <iframe :src="fileSrc" class="preview-pdf" frameborder="0" />
      </div>
      <div v-else-if="file?.fileType === 'text' || file?.fileType === 'word'" class="preview-text-wrapper">
        <pre class="preview-text-content">{{ textContent }}</pre>
        <!-- Word 内嵌图片：文字预览只取纯文本，这里把文档里的截图一并列出来，避免"预览看不到图" -->
        <div v-if="embeddedImages.length > 0" class="preview-embedded-images">
          <div class="embedded-images-title">文档内嵌图片（{{ embeddedImages.length }} 张）</div>
          <div class="embedded-images-grid">
            <img v-for="(src, idx) in embeddedImages" :key="idx" :src="src" :alt="`内嵌图片 ${idx + 1}`" class="embedded-image" />
          </div>
        </div>
      </div>
      <div v-else class="preview-unsupported">
        <p>不支持的文件格式</p>
        <el-button @click="handleOpenExternal">使用系统程序打开</el-button>
      </div>
    </div>
  </el-dialog>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue';
import { ElMessage } from 'element-plus';

// 文件信息类型
interface FileInfo {
  name: string;
  path: string;
  fileType: string;
}

// Props 定义
const props = defineProps<{
  visible: boolean;
  file: FileInfo | null;
}>();

// Emits 定义
defineEmits<{
  (e: 'update:visible', value: boolean): void;
  (e: 'open-external', file: FileInfo): void;
}>();

// 响应式状态
const fileSrc = ref('');
const loading = ref(false);
const error = ref('');
const textContent = ref('');
const embeddedImages = ref<string[]>([]);

// 获取文件类型
function getFileType(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.png') || lower.endsWith('.jpg') || lower.endsWith('.jpeg') || lower.endsWith('.gif') || lower.endsWith('.bmp')) return 'image';
  if (lower.endsWith('.pdf')) return 'pdf';
  if (lower.endsWith('.doc') || lower.endsWith('.docx')) return 'word';
  if (lower.endsWith('.md') || lower.endsWith('.txt')) return 'text';
  return 'other';
}

// 打开文件预览
// 序号令牌：readText/readWord/extractText/getBase64 均为异步 IPC，快速切换预览文件时
// 旧文件的响应可能晚于新文件返回而覆盖界面。每次打开自增，仅最新一次允许写回状态。
let previewOpenSeq = 0;

async function openFilePreview(fileInfo: FileInfo) {
  const seq = ++previewOpenSeq;
  // 重置状态
  fileSrc.value = '';
  error.value = '';
  textContent.value = '';
  embeddedImages.value = [];
  loading.value = true;

  if (fileInfo.fileType === 'text') {
    try {
      const res = await window.api.screenshot.readText({ filePath: fileInfo.path });
      if (seq !== previewOpenSeq) return;
      if (res.success && res.data) {
        textContent.value = res.data.content;
      } else {
        error.value = '无法读取文本文件';
      }
    } catch {
      if (seq !== previewOpenSeq) return;
      error.value = '无法读取文本文件';
    } finally {
      if (seq === previewOpenSeq) loading.value = false;
    }
    return;
  }

  if (fileInfo.fileType === 'word') {
    try {
      const res = await window.api.screenshot.readWord({ filePath: fileInfo.path });
      if (seq !== previewOpenSeq) return;
      if (res.success && res.data) {
        textContent.value = res.data.content;
      } else {
        error.value = res.error?.message || '无法读取Word文档';
      }
    } catch (err: any) {
      if (seq !== previewOpenSeq) return;
      error.value = err.message || '无法读取Word文档';
    } finally {
      if (seq === previewOpenSeq) loading.value = false;
    }
    // 内嵌图片单独取：与文字预览解耦，图片抽取失败也不影响正文展示。
    // 复用 document:extractText 的抽取结果（落盘到受管目录），再走截图 base64 链路显示。
    if (fileInfo.fileType === 'word' && fileInfo.path.toLowerCase().endsWith('.docx')) {
      const requestedPath = fileInfo.path;
      try {
        const docRes = await window.api.document.extractText({ filePaths: [requestedPath] });
        if (seq !== previewOpenSeq) return;
        const paths = docRes.success && docRes.data ? (docRes.data[0]?.images || []) : [];
        const srcs: string[] = [];
        for (const imgPath of paths) {
          try {
            const b64Res = await window.api.screenshot.getBase64({ filePath: imgPath });
            if (b64Res.success && b64Res.data?.base64) {
              srcs.push(`data:${b64Res.data.mimeType || 'image/png'};base64,${b64Res.data.base64}`);
            }
          } catch { /* 单张失败不影响其余 */ }
        }
        // 竞态守卫：加载期间用户可能已切换到别的文件，旧结果不能覆盖新预览
        if (seq === previewOpenSeq && props.file?.path === requestedPath) embeddedImages.value = srcs;
      } catch { /* 抽取失败静默降级：正文仍可预览 */ }
    }
    return;
  }

  try {
    const res = await window.api.screenshot.getBase64({ filePath: fileInfo.path });
    if (seq !== previewOpenSeq) return;
    if (res.success && res.data?.base64) {
      const mimeType = res.data.mimeType || (fileInfo.fileType === 'pdf' ? 'application/pdf' : 'image/png');
      fileSrc.value = `data:${mimeType};base64,${res.data.base64}`;
    } else {
      error.value = '无法加载文件';
    }
  } catch (err: any) {
    if (seq !== previewOpenSeq) return;
    error.value = '文件加载失败：' + (err.message || '未知错误');
  } finally {
    if (seq === previewOpenSeq) loading.value = false;
  }
}

// 使用系统程序打开文件
function handleOpenExternal() {
  if (!props.file?.path) return;
  try {
    if (window.api?.shell?.openPath) {
      window.api.shell.openPath(props.file.path);
    } else {
      ElMessage.warning('无法打开文件');
    }
  } catch {
    ElMessage.warning('无法打开文件');
  }
}

// 合并为单一 watch，避免父组件同时设置 file 与 visible 时两个 watcher 各自触发导致重复加载预览
watch(
  [() => props.file, () => props.visible],
  ([newFile, newVisible]) => {
    if (newFile && newVisible) {
      openFilePreview(newFile);
    }
  },
  { immediate: true }
);

// 暴露方法给父组件
defineExpose({
  openFilePreview,
  getFileType
});
</script>

<style scoped>
.file-preview-container {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  overflow: auto;
}

.preview-loading,
.preview-error {
  padding: 40px;
  text-align: center;
  color: #6B7280;
}

.preview-error {
  color: #DC2626;
}

.preview-image-wrapper {
  width: 100%;
  text-align: center;
}

.preview-image {
  max-width: 100%;
  max-height: 60vh;
  width: auto;
  height: auto;
  object-fit: contain;
  border-radius: var(--radius-sm);
  box-shadow: 0 2px 12px rgba(0, 0, 0, 0.15);
}

.preview-pdf-wrapper {
  width: 100%;
  height: 70vh;
}

.preview-pdf {
  width: 100%;
  height: 100%;
  border: none;
  border-radius: var(--radius-sm);
}

.preview-word-wrapper {
  padding: 40px;
  text-align: center;
  width: 100%;
}

.word-placeholder svg {
  margin-bottom: 16px;
}

.word-title {
  font-size: 16px;
  font-weight: 600;
  color: #1F2937;
  margin: 0 0 8px;
  word-break: break-all;
}

.word-desc {
  font-size: 14px;
  color: #6B7280;
  margin: 0 0 20px;
}

.preview-unsupported {
  padding: 40px;
  text-align: center;
  color: #6B7280;
}

.preview-text-wrapper {
  width: 100%;
  height: 70vh;
  overflow: auto;
  background: #1F2937;
  border-radius: var(--radius-sm);
}

.preview-text-content {
  margin: 0;
  padding: 20px;
  color: #E5E7EB;
  font-family: 'Menlo', 'Monaco', 'Courier New', monospace;
  font-size: 13px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-all;
  text-align: left;
}

.preview-embedded-images {
  padding: 0 20px 20px;
  border-top: 1px solid rgba(255, 255, 255, 0.12);
}

.embedded-images-title {
  color: #9CA3AF;
  font-size: 12px;
  padding: 12px 0 8px;
}

.embedded-images-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
}

.embedded-image {
  max-width: 100%;
  max-height: 260px;
  object-fit: contain;
  border-radius: var(--radius-sm);
  background: rgba(255, 255, 255, 0.06);
}
</style>
