<template>
  <!-- 迷你AI进度条（批量分析最小化时显示） -->
  <div v-if="batchMinimized" class="mini-ai-progress" @click="batchProgress.visible = true; batchMinimized = false">
    <div class="mini-ai-progress-header">
      <span class="mini-ai-progress-title"><el-icon><EditPen /></el-icon> AI分析问题描述中</span>
      <span class="mini-ai-progress-percent">{{ batchPercentDisplay }}</span>
    </div>
    <div class="mini-ai-progress-bar-container">
      <div class="mini-ai-progress-bar" :style="{ width: batchProgress.percent + '%' }"></div>
    </div>
    <div class="mini-ai-progress-message">{{ batchProgress.message }}</div>
    <div class="mini-ai-progress-restore">点击展开详情</div>
  </div>

  <!-- AI单条分析弹窗 -->
  <el-dialog
    v-model="singleDialogVisible"
    width="720px"
    class="ai-issue-dialog"
    :close-on-click-modal="false"
    :show-close="false"
  >
    <template #header>
      <div class="ai-dialog-header">
        <span class="ai-dialog-title"><el-icon><EditPen /></el-icon> AI分析问题描述</span> <span class="ai-used-model-inline">实际使用：{{ usedModel || '模型待定' }}</span>
        <button class="ai-close-btn" @click="singleDialogVisible = false" title="关闭">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        </button>
      </div>
    </template>

    <!-- 5步流程指示器 -->
    <div v-if="singleLoading" class="flow-steps-container">
      <div class="flow-steps">
        <div class="flow-step" :class="{ active: singleStep >= 1, done: singleStep > 1 }">
          <div class="step-icon">{{ singleStep > 1 ? '✓' : '1' }}</div>
          <div class="step-label">读取配置</div>
        </div>
        <div class="step-connector" :class="{ active: singleStep > 1 }"></div>
        <div class="flow-step" :class="{ active: singleStep >= 2, done: singleStep > 2 }">
          <div class="step-icon">{{ singleStep > 2 ? '✓' : '2' }}</div>
          <div class="step-label">编码输入</div>
        </div>
        <div class="step-connector" :class="{ active: singleStep > 2 }"></div>
        <div class="flow-step" :class="{ active: singleStep >= 3, done: singleStep > 3 }">
          <div class="step-icon">{{ singleStep > 3 ? '✓' : '3' }}</div>
          <div class="step-label">提交AI</div>
        </div>
        <div class="step-connector" :class="{ active: singleStep > 3 }"></div>
        <div class="flow-step" :class="{ active: singleStep >= 4, done: singleStep > 4 }">
          <div class="step-icon">{{ singleStep > 4 ? '✓' : '4' }}</div>
          <div class="step-label">等待响应</div>
        </div>
        <div class="step-connector" :class="{ active: singleStep > 4 }"></div>
        <div class="flow-step" :class="{ active: singleStep >= 5, done: singleStep > 5 }">
          <div class="step-icon">{{ singleStep > 5 ? '✓' : '5' }}</div>
          <div class="step-label">生成描述</div>
        </div>
      </div>
    </div>

    <div v-if="singleLoading" class="ai-loading-area">
      <div class="loading-spinner"></div>
      <p class="loading-text">{{ singleLoadingText }}</p>
    </div>

    <div v-else-if="singleResult" class="ai-result-area">
      <div class="result-section">
        <div class="section-title">问题标题</div>
        <div class="section-content">{{ currentIssue?.issueTitle || '-' }}</div>
      </div>
      <div class="result-section">
        <div class="section-title">问题描述</div>
        <div class="section-content conclusion-text">{{ singleResult }}</div>
      </div>
    </div>

    <template #footer>
      <div class="dialog-footer">
        <el-button @click="singleDialogVisible = false" :disabled="singleLoading">取消</el-button>
        <el-button v-if="singleLoading" @click="cancelSingleIssueDescription" :loading="singleCanceling">中止分析</el-button>
        <el-button type="primary" :disabled="singleLoading || !singleResult" @click="applySingleResult">
          确认填入问题描述
        </el-button>
      </div>
    </template>
  </el-dialog>

  <!-- AI批量分析进度弹窗 -->
  <el-dialog v-model="batchProgress.visible" width="600px" :close-on-click-modal="false" :show-close="false" :close-on-press-escape="false" class="ai-batch-dialog">
    <template #header>
      <div class="ai-dialog-header">
        <span class="ai-dialog-title"><el-icon><EditPen /></el-icon> AI批量分析问题描述</span> <span class="ai-used-model-inline">实际使用：{{ usedModel || '模型待定' }}</span>
        <div class="ai-dialog-header-actions">
          <button class="ai-minimize-btn" @click="batchProgress.visible = false; batchMinimized = true" title="最小化">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="5" y1="12" x2="19" y2="12"/></svg>
          </button>
          <button class="ai-close-btn" @click="closeBatchDialog" title="关闭">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
          </button>
        </div>
      </div>
    </template>
    <div class="batch-progress-container">
      <!-- 总进度条 -->
      <div class="progress-info">
        <span class="stage-text">{{ batchProgress.message || '处理中...' }}</span>
        <span class="percent-text">{{ batchPercentDisplay }}</span>
      </div>
      <div class="ai-progress-bar" :class="{ 'stage-error': batchProgress.stage === 'error', 'stage-done': batchProgress.stage === 'done' }">
        <div class="ai-progress-fill" :style="{ width: batchProgress.percent + '%' }"></div>
      </div>

      <!-- 时间和统计信息 -->
      <div class="progress-meta">
        <div class="meta-item">
          <span class="meta-label">进度</span>
          <span class="meta-value">{{ batchProgress.current }} / {{ batchProgress.total }}</span>
        </div>
        <div class="meta-item" v-if="batchElapsedTime > 0">
          <span class="meta-label">已用时间</span>
          <span class="meta-value">{{ formatTime(batchElapsedTime) }}</span>
        </div>
        <div class="meta-item" v-if="batchEstimatedRemaining > 0 && batchProgress.percent < 100">
          <span class="meta-label">预计剩余</span>
          <span class="meta-value">{{ formatTime(batchEstimatedRemaining) }}</span>
        </div>
      </div>

      <!-- 问题列表进度 -->
      <div class="issue-list-progress" v-if="batchIssueList.length > 0">
        <div class="issue-list-header">分析进度列表</div>
        <div class="issue-list-container">
          <div
            v-for="(item, idx) in batchIssueList"
            :key="item.issueId"
            class="issue-list-item"
            :class="{
              pending: idx > batchProgress.current,
              processing: idx === batchProgress.current - 1 && batchProgress.percent < 100,
              done: idx < batchProgress.current - 1 || batchProgress.percent >= 100,
              failed: item.failed
            }"
          >
            <span class="issue-status-icon">
              <svg v-if="idx < batchProgress.current - 1 || batchProgress.percent >= 100" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"/></svg>
              <svg v-else-if="idx === batchProgress.current - 1 && batchProgress.percent < 100" class="spin-svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10" stroke-opacity="0.25"/><path d="M12 2a10 10 0 0 1 10 10"/></svg>
              <svg v-else-if="item.failed" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>
              <span v-else class="issue-dot"></span>
            </span>
            <span class="issue-name">{{ item.issueDescription }}</span>
          </div>
        </div>
      </div>

      <!-- 完成统计 -->
      <div v-if="batchProgress.stage === 'done'" class="batch-summary">
        <div class="summary-item success">
          <span class="summary-icon">✓</span>
          <span class="summary-text">成功 {{ batchSuccessCount }} 个</span>
        </div>
        <div class="summary-item failed" v-if="batchFailedCount > 0">
          <span class="summary-icon">✗</span>
          <span class="summary-text">失败 {{ batchFailedCount }} 个</span>
        </div>
      </div>

      <!-- Loading dots -->
      <div class="loading-hint" v-if="batchProgress.percent < 100 && batchProgress.stage !== 'error'">
        <span class="loading-dot"></span>
        <span class="loading-dot"></span>
        <span class="loading-dot"></span>
        <span class="loading-hint-text">AI正在分析生成问题描述，请耐心等待...</span>
      </div>
    </div>
    <template #footer>
      <div class="dialog-footer">
        <template v-if="batchProgress.stage === 'done' || batchProgress.stage === 'canceled' || batchProgress.stage === 'error'">
          <el-button
            :type="batchProgress.stage === 'done' ? 'success' : 'primary'"
            @click="batchProgress.visible = false"
          >
            {{ batchProgress.stage === 'canceled' ? '已中止，关闭' : batchProgress.stage === 'done' ? '完成' : '关闭' }}
          </el-button>
        </template>
        <template v-else>
          <el-button @click="batchProgress.visible = false; batchMinimized = true">最小化</el-button>
          <el-button type="danger" plain :loading="batchCanceling" @click="cancelBatchAnalysis">
            {{ batchCanceling ? '正在中止...' : '中止分析' }}
          </el-button>
        </template>
      </div>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { ref, computed, onBeforeUnmount } from 'vue';
import type { Issue } from '../../../../shared/types';
import { ElMessage } from 'element-plus';
import { EditPen } from '@element-plus/icons-vue';
import { formatDuration } from '@/utils/format';
import { stripIssueRiskTail } from '../../../../shared/issue-description';
import { extractUsedModel } from '@/utils/ai-used-model';
import { getSelectedModelName } from '@/utils/ai-selected-model';

const props = defineProps<{
  getIssueDomainId: (domainName: string) => string;
  // Phase 4 行标上下文注入
  projectId?: string;
  standardId?: string;
}>();

const emit = defineEmits<{
  (e: 'applyDescription', issueId: string, description: string): void;
}>();

// ==================== 单条分析状态 ====================
const singleDialogVisible = ref(false);
const singleLoading = ref(false);
const singleResult = ref<string | null>(null);
const usedModel = ref('');
const currentIssue = ref<Issue | null>(null);
const singleStep = ref(0);
const singleLoadingText = ref('正在读取配置...');

const singleStepTexts = [
  '正在读取配置...',
  '正在编码输入数据...',
  '正在提交给AI分析...',
  'AI正在分析中，请耐心等待...',
  '正在生成问题描述...',
];

// 单条分析的用户主动取消标记：取消不等于失败，置位后不弹错误、静默收尾
let singleCancelRequested = false;
const singleCanceling = ref(false);

// 主动中止单条「问题描述」分析：中断主进程底层云端请求，取消不算失败。
// 注：单条与批量共用 issueDescriptionAbortController，二者本不会并发，
// 单条取消只会停掉当前在跑的那条请求，不会误伤无法同时进行的其它任务。
async function cancelSingleIssueDescription() {
  if (!window.api) return;
  singleCanceling.value = true;
  singleCancelRequested = true;
  try {
    await window.api.ai.cancelIssueDescription();
  } catch (err: any) {
    console.warn('[issue-description-analysis.cancelSingleIssueDescription] 中止请求失败(可忽略):', err.message);
  } finally {
    singleCanceling.value = false;
  }
}

// ==================== 批量分析状态 ====================
const batchProgress = ref({
  visible: false,
  percent: 0,
  message: '',
  stage: '',
  current: 0,
  total: 0,
});
const batchMinimized = ref(false);
const batchCanceling = ref(false);
const batchElapsedTime = ref(0);
const batchEstimatedRemaining = ref(0);
const batchSuccessCount = ref(0);
const batchFailedCount = ref(0);
const batchIssueList = ref<Array<{ issueId: string; issueTitle: string; issueDescription: string; failed: boolean }>>([]);

function closeBatchDialog() {
  batchProgress.value.visible = false;
}

let batchStartTime = 0;
let batchTimerInterval: ReturnType<typeof setInterval> | null = null;

const batchPercentDisplay = computed(() => `${batchProgress.value.percent}%`);

function formatTime(seconds: number): string {
  return formatDuration(seconds);
}

// ==================== 单条分析 ====================
async function analyzeIssueDescription(issue: Issue) {
  if (!window.api) return;


  currentIssue.value = issue;
  singleDialogVisible.value = true;
  singleLoading.value = true;
  singleResult.value = null;
  usedModel.value = await getSelectedModelName();
  singleStep.value = 1;
  singleLoadingText.value = singleStepTexts[0];

  // 模拟步骤进度：本地动作只推进到第 4 步「等待响应」就停住。
  // 旧写法会自动走到第 5 步「正在生成问题描述」，但此时请求还在云端跑 ——
  // 进度条早早走满却迟迟不出结果，比不做进度更像卡死。
  // 等待期间显示真实秒数，让用户确认请求仍在进行。
  const startedAt = Date.now();
  const stepInterval = setInterval(() => {
    if (!singleLoading.value) return;
    if (singleStep.value < 4) {
      singleStep.value++;
      singleLoadingText.value = singleStepTexts[singleStep.value - 1];
    } else {
      singleLoadingText.value = `${singleStepTexts[3]}（已等待 ${Math.floor((Date.now() - startedAt) / 1000)}s）`;
    }
  }, 800);

  try {
    const params = {
      issueId: issue.id,
      issueTitle: issue.issueTitle,
      issueDescription: issue.issueDescription || '',
      securityDomain: props.getIssueDomainId(issue.securityDomain || ''),
      controlPoint: issue.controlPoint || '',
      controlName: issue.controlName || '',
      // Phase 4：注入标准上下文关联参数
      standardId: props.standardId,
      projectId: props.projectId,
      itemId: (issue as any).itemId,
    };

    const res = await window.api.ai.analyzeIssueDescription(params);


    singleStep.value = 5;
    singleLoadingText.value = singleStepTexts[4];

    if (res.success && res.data) {
      usedModel.value = extractUsedModel(res.data);
      // 兜底：剥掉 AI 偶尔带出的风险/后果尾巴，问题描述只保留客观现状
      singleResult.value = stripIssueRiskTail(res.data.content);
    } else if (singleCancelRequested) {
      // 取消不等于失败：静默复位，不弹"分析失败"
    } else {
      singleResult.value = null;
      console.error('[issue-description-analysis.analyzeIssueDescription] AI分析失败:', res.error);
      ElMessage.error('AI分析失败：' + (res.error?.message || '未知错误'));
    }
  } catch (err: any) {
    console.error('[issue-description-analysis.analyzeIssueDescription] IPC调用异常:', err.message);
    if (!singleCancelRequested) {
      singleResult.value = null;
    }
  } finally {
    clearInterval(stepInterval);
    if (singleCancelRequested) {
      singleDialogVisible.value = false;
      singleResult.value = null;
    }
    singleLoading.value = false;
    singleCancelRequested = false;
  }
}

function applySingleResult() {
  if (!singleResult.value || !currentIssue.value) return;
  emit('applyDescription', currentIssue.value.id, singleResult.value);
  singleDialogVisible.value = false;
}

// ==================== 批量分析 ====================
// 批量分析取消标志：组件卸载后置为 true，避免卸载后继续调用 AI 接口与更新已卸载组件状态
let batchCancelled = false;

/**
 * 主动中止批量分析：中断主进程底层云端请求 + 置本地取消标志停掉前端循环。
 * 取消不等于失败，不弹失败提示，静默收尾。
 */
async function cancelBatchAnalysis() {
  if (!window.api || !batchProgress.value.visible || batchProgress.value.stage === 'done' || batchProgress.value.stage === 'error' || batchProgress.value.stage === 'canceled') return;
  batchCanceling.value = true;
  batchCancelled = true; // 立即停掉前端循环，不再发下一条
  try {
    await window.api.ai.cancelIssueDescription();
    ElMessage.info('正在中止分析...');
  } catch (err: any) {
    console.warn('[issue-description-analysis.cancelBatchAnalysis] 中止请求失败(可忽略):', err.message);
  } finally {
    batchCanceling.value = false;
  }
}

async function batchAnalyzeIssueDescriptions(issues: Issue[]) {
  if (!window.api || issues.length === 0) return;
  // 并发守卫：上一批仍在分析中时拒绝新请求，避免两次调用竞争同一个 abort 控制器导致取消错乱
  if (batchProgress.value.visible && !['done', 'error', 'canceled'].includes(batchProgress.value.stage)) {
    ElMessage.warning('批量 AI 分析进行中，请稍候');
    return;
  }
  batchCancelled = false;
  usedModel.value = await getSelectedModelName();


  batchProgress.value = { visible: true, percent: 0, message: '准备中...', stage: 'init', current: 0, total: issues.length };
  batchMinimized.value = false;
  batchElapsedTime.value = 0;
  batchEstimatedRemaining.value = 0;
  batchSuccessCount.value = 0;
  batchFailedCount.value = 0;
  batchIssueList.value = issues.map(issue => ({
    issueId: issue.id,
    issueTitle: issue.issueTitle,
    issueDescription: issue.issueDescription || issue.issueTitle,
    failed: false,
  }));
  batchStartTime = Date.now();

  // 启动计时器
  batchTimerInterval = setInterval(() => {
    batchElapsedTime.value = Math.floor((Date.now() - batchStartTime) / 1000);
    if (batchProgress.value.percent > 0 && batchProgress.value.percent < 100) {
      const estimatedTotal = batchElapsedTime.value / (batchProgress.value.percent / 100);
      batchEstimatedRemaining.value = Math.max(0, Math.floor(estimatedTotal - batchElapsedTime.value));
    }
  }, 1000);

  // 进度订阅提到 try 外声明，确保异常/取消路径也能在 finally 中退订（避免监听器泄漏）
  let unsubProgress: (() => void) | null = null;
  try {
    // 分批量：一次提交多条给后端，后端按每批5条调用 AI（进度由专用通道推送）
    if ((window.api.ai as any).onBatchIssueDescProgress) {
      unsubProgress = (window.api.ai as any).onBatchIssueDescProgress((data: any) => {
        batchProgress.value = { ...batchProgress.value, ...data };
      });
    }
    const res = await window.api.ai.batchAnalyzeIssueDescriptions({
      issues: issues.map(issue => ({
        issueId: issue.id,
        issueTitle: issue.issueTitle,
        issueDescription: issue.issueDescription || '',
        securityDomain: props.getIssueDomainId(issue.securityDomain || ''),
        controlPoint: issue.controlPoint || '',
        controlName: issue.controlName || '',
      })),
    });

    const results: Array<{ issueId: string; description: string; success: boolean }> = [];
    if (res.success && res.data) usedModel.value = extractUsedModel(res.data);
    if (res.success && res.data) {
      for (const r of res.data.results) {
        results.push({ issueId: r.issueId, description: r.content, success: r.success });
        if (r.success) batchSuccessCount.value++;
        else {
          batchFailedCount.value++;
          const item = batchIssueList.value.find(x => x.issueId === r.issueId);
          if (item) item.failed = true;
        }
      }
    } else {
      // 后端整体失败：标记错误并停止，不能继续走到下面的"分析完成"分支误报成功
      batchFailedCount.value = issues.length;
      const errMsg = res.error?.message || 'AI批量分析失败，请稍后重试';
      console.error('[issue-description-analysis.batchAnalyzeIssueDescriptions] 批量失败:', errMsg);
      batchProgress.value = { ...batchProgress.value, percent: 100, message: errMsg, stage: 'error', current: 0 };
      ElMessage.error(errMsg);
      return;
    }

    const success = results.filter(r => r.success).length;
    if (batchCancelled || res.data?.canceled) {
      batchProgress.value = { ...batchProgress.value, percent: 100, message: `已中止，完成 ${success}/${issues.length}`, stage: 'canceled', current: results.length };
    } else {
      batchProgress.value = { ...batchProgress.value, percent: 100, message: '分析完成', stage: 'done', current: issues.length };
    }

    // 逐个回填结果（已完成的部分照常回填，未完成的保持原样）
    for (const result of results) {
      if (result.success && result.description) {
        // 兜底：剥掉 AI 偶尔带出的风险/后果尾巴，只回填客观问题描述
        emit('applyDescription', result.issueId, stripIssueRiskTail(result.description));
      }
    }
  } catch (err: any) {
    // 取消不等于失败：batchCancelled 为真时是用户主动中止，不弹错误
    if (!batchCancelled) {
      console.error('[issue-description-analysis.batchAnalyzeIssueDescriptions] 批量分析异常:', err.message);
      batchProgress.value = { ...batchProgress.value, stage: 'error', message: '分析过程中发生错误' };
    } else {
      batchProgress.value = { ...batchProgress.value, stage: 'canceled', message: '已中止分析', percent: 100 };
    }
  } finally {
    // 成功/失败/取消/异常四条路径统一退订进度监听
    if (unsubProgress) {
      unsubProgress();
      unsubProgress = null;
    }
    if (batchTimerInterval) {
      clearInterval(batchTimerInterval);
      batchTimerInterval = null;
    }
    batchCanceling.value = false;
  }
}

onBeforeUnmount(() => {
  batchCancelled = true;
  if (batchTimerInterval) {
    clearInterval(batchTimerInterval);
  }
});

defineExpose({
  analyzeIssueDescription,
  batchAnalyzeIssueDescriptions,
});
</script>

<style lang="scss">
.ai-issue-dialog {
  :deep(.el-dialog__header) {
    text-align: center;
    background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
    margin: 0;
    padding: 16px 20px;
  }

  .el-dialog__body {
    padding: 20px 24px;
  }
}

.ai-dialog-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-right: 4px;

  .ai-dialog-title {
    font-size: 16px;
    font-weight: 600;
    color: #fff;

    .el-icon {
      vertical-align: -2px;
      margin-right: 4px;
    }
  }

  .ai-close-btn {
    width: 28px;
    height: 28px;
    border: none;
    background: transparent;
    color: rgba(255, 255, 255, 0.8);
    border-radius: var(--radius-sm);
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: all 0.15s ease;

    &:hover {
      background: rgba(255, 255, 255, 0.2);
      color: #fff;
    }
  }
}

// ==================== 5步流程指示器 ====================
.flow-steps-container {
  padding: 16px 0 20px;
  border-bottom: 1px solid #E5E7EB;
  margin-bottom: 20px;
}

.flow-steps {
  display: flex;
  align-items: center;
  justify-content: center;
}

.flow-step {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  opacity: 0.4;
  transition: opacity 0.3s;

  .step-icon {
    width: 28px;
    height: 28px;
    border-radius: 50%;
    background: #E5E7EB;
    color: #9CA3AF;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 12px;
    font-weight: 600;
    transition: all 0.3s ease;
  }

  .step-label {
    font-size: 11px;
    color: #9CA3AF;
    white-space: nowrap;
    transition: color 0.3s;
  }

  &.active {
    opacity: 1;

    .step-icon {
      background: #1B5FD9;
      color: #fff;
      box-shadow: 0 0 0 4px rgba(27, 95, 217, 0.2);
      animation: stepPulse 1.5s ease infinite;
    }

    .step-label {
      color: #1B5FD9;
      font-weight: 600;
    }
  }

  &.done {
    opacity: 0.7;

    .step-icon {
      background: #10B981;
      color: #fff;
    }

    .step-label {
      color: #10B981;
    }
  }
}

.step-connector {
  width: 32px;
  height: 2px;
  background: #E5E7EB;
  margin: 0 4px;
  margin-bottom: 22px;
  transition: background 0.3s ease;

  &.active {
    background: #10B981;
  }
}

@keyframes stepPulse {
  0%, 100% { box-shadow: 0 0 0 4px rgba(27, 95, 217, 0.2); }
  50% { box-shadow: 0 0 0 8px rgba(27, 95, 217, 0.1); }
}

.ai-loading-area {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 40px 0;

  .loading-spinner {
    width: 48px;
    height: 48px;
    border: 3px solid #E5E7EB;
    border-top-color: var(--color-primary, #1B5FD9);
    border-radius: 50%;
    animation: spin 1s linear infinite;
  }

  .loading-text {
    margin-top: 16px;
    color: #6B7280;
    font-size: 14px;
  }
}

.ai-result-area {
  .result-section {
    margin-bottom: 16px;

    &:last-child {
      margin-bottom: 0;
    }

    .section-title {
      font-size: 13px;
      font-weight: 600;
      color: var(--color-text-secondary, #4B5563);
      margin-bottom: 6px;
    }

    .section-content {
      font-size: 13px;
      color: var(--color-text-primary, #1F2937);
      line-height: 1.6;
      background: var(--color-bg-page, #F5F6FA);
      padding: 10px 12px;
      border-radius: var(--radius-base);

      &.conclusion-text {
        line-height: 1.8;
        text-align: justify;
      }
    }
  }
}

.dialog-footer {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
}

.mini-ai-progress {
  position: fixed;
  bottom: 16px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 9999;
  min-width: 400px;
  max-width: 600px;
  width: auto;
  background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
  color: #fff;
  padding: 8px 16px;
  cursor: pointer;
  border-bottom: 1px solid rgba(255, 255, 255, 0.2);
  border-radius: var(--radius-md);
  box-shadow: 0 4px 20px rgba(102, 126, 234, 0.4);
  transition: all 0.2s ease;

  &:hover {
    box-shadow: 0 2px 8px rgba(27, 95, 217, 0.3);
  }

  .mini-ai-progress-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 6px;

    .mini-ai-progress-title {
      font-size: 13px;
      font-weight: 600;

      .el-icon {
        vertical-align: -2px;
        margin-right: 4px;
      }
    }

    .mini-ai-progress-percent {
      font-size: 14px;
      font-weight: 700;
    }
  }

  .mini-ai-progress-bar-container {
    height: 4px;
    background: rgba(255, 255, 255, 0.3);
    border-radius: var(--radius-xs);
    overflow: hidden;
    margin-bottom: 4px;

    .mini-ai-progress-bar {
      height: 100%;
      background: #fff;
      border-radius: var(--radius-xs);
      transition: width 0.3s ease;
    }
  }

  .mini-ai-progress-message {
    font-size: 11px;
    opacity: 0.9;
  }

  .mini-ai-progress-restore {
    font-size: 10px;
    opacity: 0.7;
    text-align: center;
    margin-top: 2px;
  }
}

.ai-batch-dialog {
  .ai-dialog-header {
    .ai-dialog-header-actions {
      display: flex;
      gap: 4px;
    }

    .ai-minimize-btn {
      width: 28px;
      height: 28px;
      border: none;
      background: transparent;
      color: rgba(255, 255, 255, 0.8);
      border-radius: var(--radius-sm);
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: all 0.15s ease;

      &:hover {
        background: rgba(255, 255, 255, 0.2);
        color: #fff;
      }
    }
  }
}

// 浅色模式下按钮颜色适配
html:not(.dark) .ai-batch-dialog,
html:not(.dark) .ai-issue-dialog {
  .ai-dialog-header {
    .ai-close-btn,
    .ai-minimize-btn {
      color: rgba(0, 0, 0, 0.6);

      &:hover {
        background: rgba(0, 0, 0, 0.08);
        color: rgba(0, 0, 0, 0.9);
      }
    }
  }
}

// 深色模式下批量分析弹窗适配
html.dark .ai-batch-dialog {
  .batch-progress-container {
    .progress-info {
      .stage-text {
        color: var(--color-text-primary);
      }

      .percent-text {
        color: var(--color-primary-hover);
      }
    }
  }

  .ai-progress-bar {
    background: var(--color-bg-hover);
  }

  .progress-meta {
    background: var(--color-bg-hover);
    border-color: var(--color-border-base);

    .meta-label {
      color: var(--color-text-tertiary);
    }

    .meta-value {
      color: var(--color-text-primary);
    }
  }

  .issue-list-progress {
    border-color: var(--color-border-base);
  }

  .issue-list-header {
    background: var(--color-bg-hover);
    color: var(--color-text-secondary);
    border-bottom-color: var(--color-border-base);
  }

  .issue-list-container {
    overflow-x: hidden;
  }

  .issue-list-item {
    &:hover {
      background: var(--color-bg-hover);
    }

    .issue-name {
      color: var(--color-text-primary);
    }

    &.processing {
      background: var(--color-primary-light);

      .issue-status-icon {
        color: var(--color-primary-hover);
      }

      .issue-name {
        color: var(--color-primary-hover);
      }
    }

    &.failed .issue-name {
      color: var(--color-danger, #DC2626);
    }

    &.pending .issue-name {
      color: var(--color-text-tertiary);
    }
  }

  .issue-dot {
    background: var(--color-text-tertiary);
  }

  .batch-summary {
    background: var(--color-success-light);
    border-color: rgba(24, 169, 87, 0.35);
  }

  .summary-item.success {
    color: var(--color-success, #10B981);
  }

  .summary-item.failed {
    color: var(--color-danger, #DC2626);
  }

  .loading-hint .loading-hint-text {
    color: var(--color-text-secondary);
  }
}

.batch-progress-container {
  padding: 16px 0;

  .progress-info {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 8px;

    .stage-text {
      font-size: 13px;
      color: #374151;
      font-weight: 500;
    }

    .percent-text {
      font-size: 13px;
      color: #1B5FD9;
      font-weight: 700;
    }
  }
}

.ai-progress-bar {
  height: 14px;
  background: #E5E7EB;
  border-radius: var(--radius-md);
  overflow: hidden;
}

.ai-progress-fill {
  height: 100%;
  background: linear-gradient(90deg, #1B5FD9 0%, #3B82F6 100%);
  border-radius: var(--radius-md);
  transition: width 0.3s ease;
}

.ai-progress-bar.stage-error .ai-progress-fill {
  background: #DC2626;
}

.ai-progress-bar.stage-done .ai-progress-fill {
  background: #10B981;
}

// ==================== 时间和统计信息 ====================
.progress-meta {
  display: flex;
  justify-content: center;
  gap: 24px;
  margin-top: 12px;
  padding: 10px 16px;
  background: #F9FAFB;
  border-radius: var(--radius-md);
  border: 1px solid #E5E7EB;
}

.meta-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
}

.meta-label {
  font-size: 11px;
  color: #9CA3AF;
}

.meta-value {
  font-size: 13px;
  color: #374151;
  font-weight: 600;
}

// ==================== 问题列表进度 ====================
.issue-list-progress {
  margin-top: 16px;
  border: 1px solid #E5E7EB;
  border-radius: var(--radius-md);
  overflow: hidden;
}

.issue-list-header {
  padding: 10px 16px;
  background: #F9FAFB;
  font-size: 12px;
  font-weight: 600;
  color: #374151;
  border-bottom: 1px solid #E5E7EB;
}

.issue-list-container {
  max-height: 200px;
  overflow-y: auto;
  padding: 8px 0;
}

.issue-list-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 16px;
  font-size: 12px;
  transition: background 0.2s;

  &:hover {
    background: #F9FAFB;
  }

  &.done {
    .issue-status-icon {
      color: #10B981;
    }
  }

  &.processing {
    background: #EFF6FF;

    .issue-status-icon {
      color: #1B5FD9;
    }

    .issue-name {
      color: #1B5FD9;
      font-weight: 500;
    }
  }

  &.failed {
    .issue-status-icon {
      color: #DC2626;
    }

    .issue-name {
      color: #DC2626;
      text-decoration: line-through;
    }
  }

  &.pending {
    .issue-name {
      color: #9CA3AF;
    }
  }
}

.issue-status-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  flex-shrink: 0;
}

.spin-svg {
  animation: spin 1s linear infinite;
}

.issue-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #D1D5DB;
}

.issue-name {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: #374151;
}

// ==================== 完成统计 ====================
.batch-summary {
  display: flex;
  justify-content: center;
  gap: 24px;
  margin-top: 16px;
  padding: 12px 16px;
  background: #F0FDF4;
  border-radius: var(--radius-md);
  border: 1px solid #BBF7D0;
}

.summary-item {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 600;

  &.success {
    color: #059669;
  }

  &.failed {
    color: #DC2626;
  }
}

.summary-icon {
  width: 18px;
  height: 18px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 11px;
  font-weight: 700;
}

.summary-item.success .summary-icon {
  background: #059669;
  color: #fff;
}

.summary-item.failed .summary-icon {
  background: #DC2626;
  color: #fff;
}

.loading-hint {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 12px 0;

  .loading-dot {
    display: inline-block;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: #1B5FD9;
    animation: dotBounce 1.4s ease-in-out infinite;

    &:nth-child(2) { animation-delay: 0.16s; }
    &:nth-child(3) { animation-delay: 0.32s; }
  }

  .loading-hint-text {
    font-size: 12px;
    color: #6B7280;
    margin-left: 8px;
  }
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

@keyframes dotBounce {
  0%, 80%, 100% { transform: scale(0.6); opacity: 0.5; }
  40% { transform: scale(1); opacity: 1; }
}
</style>
