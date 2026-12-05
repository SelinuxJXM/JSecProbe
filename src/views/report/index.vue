<template>
  <div class="page-container">
    <!-- 项目上下文栏：阶段胶囊与其它四个阶段页保持一致，本页为第 6 阶段 -->
    <div class="project-context-bar">
      <div class="breadcrumb">
        <el-icon class="back-btn" @click="goBack"><ArrowLeft /></el-icon>
        <el-icon><HomeFilled /></el-icon>
        <span class="customer-name">{{ project?.name || '未选择项目' }}</span>
        <el-icon><DArrowRight /></el-icon>
        <span class="current-page">项目报告</span>
      </div>
      <div class="phase-indicators">
        <div class="phase-pill" @click="goToPhase('assets')"><span class="pill-num">1</span>系统构成</div>
        <div class="phase-pill" @click="goToPhase('assessment')"><span class="pill-num">2</span>现场核查</div>
        <div class="phase-pill" @click="goToPhase('risk-analysis')"><span class="pill-num">3</span>风险分析</div>
        <div class="phase-pill" @click="goToPhase('issues')"><span class="pill-num">4</span>整改建议</div>
        <div class="phase-pill" @click="goToPhase('major-risk')"><span class="pill-num">5</span>重大风险隐患</div>
        <div class="phase-pill active"><span class="pill-num">6</span>项目报告</div>
      </div>
    </div>

    <div class="page-header">
      <div>
        <div class="page-header-title">项目报告</div>
        <div class="page-header-desc">汇总前五个阶段的测评成果，按配置的章节与模板生成 Word / PDF 报告</div>
      </div>
      <div class="page-header-actions">
        <el-button class="action-btn action-primary" type="primary" data-guide="report-generate" :icon="Document" :loading="loading" @click="openReport">
          生成项目报告
        </el-button>
      </div>
    </div>

    <PageHint
      hint-key="report"
      title="第一次生成报告？看这三点"
      :tips="[
        '报告会读取系统构成、现场核查、风险分析、整改建议与重大风险隐患五个阶段已保存的数据，生成前请确认各阶段内容已定稿。',
        '点击「生成项目报告」后可选择 Word 或 PDF、需要包含的章节，并可启用 AI 增强的总体分析评价与整改建议。',
        '重大影响结论来自「重大风险隐患」页第二阶段已人工复核的三要素判定；仅完成第一阶段识别的问题不会写入报告。',
      ]"
    />

    <div class="stat-cards-row">
      <div class="stat-card"><div class="stat-icon stat-total"><el-icon><Document /></el-icon></div><div class="stat-body"><div class="stat-label">问题总数</div><div class="stat-value">{{ stats.total }}</div></div></div>
      <div class="stat-card"><div class="stat-icon stat-done"><el-icon><CircleCheck /></el-icon></div><div class="stat-body"><div class="stat-label">已完成三要素判定</div><div class="stat-value">{{ stats.analyzed }}</div></div></div>
      <div class="stat-card"><div class="stat-icon stat-major"><el-icon><Warning /></el-icon></div><div class="stat-body"><div class="stat-label">属于重大隐患</div><div class="stat-value">{{ stats.major }}</div></div></div>
      <div class="stat-card"><div class="stat-icon stat-matched"><el-icon><Collection /></el-icon></div><div class="stat-body"><div class="stat-label">清单命中问题</div><div class="stat-value">{{ stats.matched }}</div></div></div>
    </div>

    <div class="report-panel">
      <div class="panel-title"><el-icon><InfoFilled /></el-icon> 生成前确认</div>
      <ul class="panel-list">
        <li>报告章节可在生成弹窗中勾选；未勾选的章节不会写入文件。</li>
        <li>「重大风险隐患识别与分析」章节只收录已完成三要素分析且判定为属于/不属于的问题。</li>
        <li>如需生成项目合册报告（项目综述 + 各系统分册），请回到项目列表页操作。</li>
      </ul>
      <el-alert v-if="stats.identified === 0 && stats.total > 0" type="warning" :closable="false" show-icon
        title="当前系统尚未进行重大风险隐患识别，报告将不包含该章节。如需补充，请先返回第 5 阶段。" />
    </div>

    <ReportConfigDialog ref="reportDialogRef" />
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, computed, onMounted } from 'vue';
import { useRoute } from 'vue-router';
import { ArrowLeft, HomeFilled, Document, CircleCheck, Warning, Collection, InfoFilled } from '@element-plus/icons-vue';
import PageHint from '@/components/PageHint/index.vue';
import { useProjectNav } from '@/composables/useProjectNav';
import ReportConfigDialog from './report-config-dialog.vue';

const route = useRoute();
const projectId = computed(() => route.params.id as string);
const { goToPhase, goBack } = useProjectNav(projectId);

const project = ref<any>(null);
const loading = ref(false);
const stats = reactive({ total: 0, analyzed: 0, major: 0, matched: 0, identified: 0 });
const reportDialogRef = ref<InstanceType<typeof ReportConfigDialog> | null>(null);

async function loadData(): Promise<void> {
  const pid = projectId.value;
  if (!pid || !window.api) return;
  loading.value = true;
  try {
    const [projectRes, riskRes] = await Promise.all([
      window.api.project.get(pid),
      window.api.majorRisk.list({ projectId: pid }),
    ]);
    if (projectRes.success && projectRes.data) project.value = projectRes.data;
    if (riskRes.success && riskRes.data) {
      const s = riskRes.data.summary;
      stats.total = s.total;
      stats.analyzed = s.analyzed;
      stats.major = s.major;
      stats.matched = s.matched;
      stats.identified = s.identified;
    }
  } finally {
    loading.value = false;
  }
}

function openReport(): void {
  reportDialogRef.value?.open(projectId.value, project.value?.name || '');
}

onMounted(loadData);
</script>

<style scoped lang="scss">
.page-container { padding: 20px; }
.project-context-bar {
  background: var(--color-bg-card);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-sm);
  padding: 16px 24px;
  margin-bottom: 10px;

  .breadcrumb {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    color: var(--color-text-tertiary);
    margin-bottom: 12px;

    .back-btn { cursor: pointer; &:hover { color: var(--color-primary); } }
    .customer-name { color: var(--color-text-secondary); }
    .current-page { color: var(--color-text-primary); font-weight: 500; }
  }
}
.phase-indicators {
  display: flex;
  align-items: center;
  gap: 4px;

  .phase-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 14px;
    border-radius: var(--radius-full);
    background: var(--color-bg-page);
    color: var(--color-text-tertiary);
    font-size: 13px;
    cursor: pointer;
    transition: background 0.15s, color 0.15s;

    &.active {
      background: var(--color-primary);
      color: #fff;

      .pill-num { background: rgba(255, 255, 255, 0.25); color: #fff; }
    }

    .pill-num {
      width: 20px;
      height: 20px;
      border-radius: 50%;
      background: var(--color-border-default);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 11px;
      font-weight: 600;
      color: var(--color-text-secondary);
    }
  }
}
.page-header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 16px; gap: 16px; }
.page-header-title { font-size: 20px; font-weight: 600; color: var(--color-text-primary); }
.page-header-desc { font-size: 13px; color: var(--color-text-secondary); margin-top: 4px; }
.page-header-actions {
  .action-btn {
    height: 34px;
    padding: 0 15px;
    border-radius: 6px;
    font-size: 13px;
    font-weight: 500;
    margin: 0;
    :deep(.el-icon) { margin-right: 5px; font-size: 15px; }
  }
  .action-primary {
    background: var(--color-primary, #1B5FD9);
    border-color: var(--color-primary, #1B5FD9);
    box-shadow: 0 2px 6px rgba(27, 95, 217, 0.22);
    &:hover, &:focus {
      background: var(--color-primary-hover, #1550B8);
      border-color: var(--color-primary-hover, #1550B8);
    }
  }
}
.stat-cards-row { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; margin-bottom: 16px; }
.stat-card { display: flex; align-items: center; gap: 12px; padding: 16px; background: var(--color-bg-card); border: 1px solid var(--color-border-light); border-radius: 8px; }
.stat-icon { width: 42px; height: 42px; border-radius: 10px; display: flex; align-items: center; justify-content: center; font-size: 20px; }
.stat-total { background: var(--color-primary-light); color: var(--color-primary); }
.stat-done { background: var(--color-success-light); color: var(--color-success); }
.stat-major { background: var(--color-danger-light); color: var(--color-danger); }
.stat-matched { background: var(--color-ai-light); color: var(--color-ai); }
.stat-label { font-size: 12px; color: var(--color-text-secondary); }
.stat-value { font-size: 24px; font-weight: 700; color: var(--color-text-primary); }
.report-panel {
  background: var(--color-bg-card);
  border: 1px solid var(--color-border-light);
  border-radius: 8px;
  padding: 16px 20px;
}
.panel-title { display: flex; align-items: center; gap: 6px; font-size: 15px; font-weight: 600; color: var(--color-text-primary); margin-bottom: 10px; }
.panel-list { margin: 0 0 12px; padding-left: 20px; color: var(--color-text-secondary); font-size: 13px; line-height: 2; }
</style>
