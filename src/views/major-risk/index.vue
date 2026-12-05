<template>
  <div class="page-container">
    <!-- 项目上下文栏 -->
    <div class="project-context-bar">
      <div class="breadcrumb">
        <el-icon class="back-btn" @click="goBack"><ArrowLeft /></el-icon>
        <el-icon><HomeFilled /></el-icon>
        <span class="customer-name">{{ project?.name || '未选择项目' }}</span>
        <el-icon><DArrowRight /></el-icon>
        <span class="current-page">重大风险隐患识别与分析</span>
      </div>
      <div class="phase-indicators">
        <div class="phase-pill" @click="goToPhase('assets')"><span class="pill-num">1</span>系统构成</div>
        <div class="phase-pill" @click="goToPhase('assessment')"><span class="pill-num">2</span>现场核查</div>
        <div class="phase-pill" @click="goToPhase('risk-analysis')"><span class="pill-num">3</span>风险分析</div>
        <div class="phase-pill" @click="goToPhase('issues')"><span class="pill-num">4</span>整改建议</div>
        <div class="phase-pill active"><span class="pill-num">5</span>重大风险隐患</div>
        <div class="phase-pill" @click="goToPhase('report')"><span class="pill-num">6</span>项目报告</div>
      </div>
    </div>

    <div class="page-header">
      <div>
        <div class="page-header-title">重大风险隐患识别与分析</div>
        <div class="page-header-desc">分两步完成：先 AI 识别命中清单的问题，再对命中问题做三要素分析并人工确认</div>
      </div>
      <div class="page-header-actions">
        <el-button class="action-btn action-secondary" :icon="Collection" @click="openCatalog">清单管理</el-button>
        <el-button class="action-btn action-primary" type="primary" data-guide="major-risk-batch" :icon="MagicStick" :loading="matchStarting" @click="handleRunMatch">
          AI识别重大风险隐患
        </el-button>
        <el-button class="action-btn action-secondary" :icon="MagicStick" :loading="analyzingStarting" @click="handleRunAnalysis">
          批量三要素分析
        </el-button>
        <el-button class="action-btn action-secondary" :icon="Download" :loading="exporting" @click="handleExport">导出</el-button>
      </div>
    </div>

    <PageHint
      hint-key="major-risk"
      title="第一次做重大风险隐患识别？看这三点"
      :tips="[
        '先在「清单管理」导入或编辑你提供的《重大风险隐患清单》，启用需要参与判定的条目。',
        '第一步点「AI识别重大风险隐患」：系统逐条比对清单与现场记录，识别完成后页面只保留命中问题，并记录每条的匹配依据。',
        '第二步点「批量三要素分析」或逐条分析：按相关性、严重性、高发性给出判定，人工复核保存后纳入项目报告「重大风险隐患识别与分析」章节。',
      ]"
    />

    <div class="stat-cards-row">
      <div class="stat-card"><div class="stat-icon stat-total"><el-icon><Document /></el-icon></div><div class="stat-body"><div class="stat-label">问题总数</div><div class="stat-value">{{ summary.total }}</div></div></div>
      <div class="stat-card"><div class="stat-icon stat-total"><el-icon><CircleCheck /></el-icon></div><div class="stat-body"><div class="stat-label">已识别</div><div class="stat-value">{{ summary.identified }}</div></div></div>
      <div class="stat-card"><div class="stat-icon stat-major"><el-icon><Warning /></el-icon></div><div class="stat-body"><div class="stat-label">命中问题</div><div class="stat-value">{{ summary.matched }}</div></div></div>
      <div class="stat-card"><div class="stat-icon stat-major"><el-icon><Warning /></el-icon></div><div class="stat-body"><div class="stat-label">属于重大隐患</div><div class="stat-value">{{ summary.major }}</div></div></div>
      <div class="stat-card"><div class="stat-icon stat-none"><el-icon><CircleCheck /></el-icon></div><div class="stat-body"><div class="stat-label">不属于</div><div class="stat-value">{{ summary.nonMajor }}</div></div></div>
      <div class="stat-card"><div class="stat-icon stat-pending"><el-icon><Clock /></el-icon></div><div class="stat-body"><div class="stat-label">待判定</div><div class="stat-value">{{ summary.pending }}</div></div></div>
      <div class="stat-card"><div class="stat-icon stat-catalog"><el-icon><Collection /></el-icon></div><div class="stat-body"><div class="stat-label">清单条目</div><div class="stat-value">{{ summary.catalogCount }}</div></div></div>
    </div>

    <div class="table-section">
      <div class="table-toolbar">
        <div class="toolbar-left">
          <el-form :inline="true" class="filter-form">
            <el-form-item>
              <el-input v-model="filterForm.keyword" placeholder="搜索问题描述 / 命中清单" clearable :prefix-icon="Search" style="width: 260px" />
            </el-form-item>
            <el-form-item>
              <el-select v-model="filterForm.verdict" placeholder="判定结论" clearable style="width: 160px">
                <el-option label="属于重大隐患" value="major" />
                <el-option label="不属于" value="non_major" />
                <el-option label="待判定" value="pending" />
              </el-select>
            </el-form-item>
          </el-form>
          <div class="stage-switch">
            <el-switch v-model="matchedOnly" :disabled="summary.identified === 0" active-text="仅显示匹配问题" />
            <span class="toolbar-tip">识别完成后默认只显示命中问题；关闭可查看全部问题并重新识别</span>
          </div>
          <div class="toolbar-tip">问题描述来自「风险分析」页，问题在这里与其共用同一份数据</div>
        </div>
        <div class="toolbar-right">
          <el-pagination
            v-model:current-page="pagination.page"
            v-model:page-size="pagination.pageSize"
            :total="filteredRows.length"
            :page-sizes="[10, 20, 50, 100]"
            layout="prev, pager, next, total"
            background
            @size-change="onPageSizeChange"
            @current-change="onPageChange"
          />
        </div>
      </div>

      <el-table :data="pagedRows" v-loading="loading" border stripe>
        <el-table-column label="序号" width="60" align="center">
          <template #default="{ $index }">{{ (pagination.page - 1) * pagination.pageSize + $index + 1 }}</template>
        </el-table-column>
        <el-table-column prop="issueDescription" label="问题描述" min-width="220" show-overflow-tooltip />
        <el-table-column prop="assetName" label="测评对象" width="130" show-overflow-tooltip />
        <el-table-column prop="controlPoint" label="控制点" width="120" show-overflow-tooltip />
        <el-table-column label="风险等级" width="90" align="center">
          <template #default="{ row }"><el-tag :type="riskTagType(row.riskLevel)" effect="dark">{{ riskLabel(row.riskLevel) }}</el-tag></template>
        </el-table-column>
        <el-table-column label="命中清单" width="180" show-overflow-tooltip>
          <template #default="{ row }"><span :class="{ 'hit-none': !row.catalogTitle }">{{ row.catalogTitle || '未命中/未识别' }}</span></template>
        </el-table-column>
        <el-table-column label="匹配依据" min-width="240" show-overflow-tooltip>
          <template #default="{ row }"><span :class="{ 'hit-none': !row.matchReason }">{{ row.matchReason || '—' }}</span></template>
        </el-table-column>
        <el-table-column label="判定结论" width="130" align="center">
          <template #default="{ row }">
            <el-tag :type="verdictTag(row.verdict)" effect="dark">{{ verdictLabel(row.verdict) }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="复核人" width="110" show-overflow-tooltip>
          <template #default="{ row }">{{ row.analyst || '—' }}</template>
        </el-table-column>
        <el-table-column label="操作" width="200" fixed="right" align="center">
          <template #default="{ row }">
            <el-tooltip content="AI三要素分析（第二阶段）" placement="top" :show-after="500">
              <el-button link type="primary" size="small" :icon="MagicStick" :disabled="row.matchStatus === 'unmatched'" @click="handleAnalyze(row)" />
            </el-tooltip>
            <el-tooltip content="人工复核 / 编辑" placement="top" :show-after="500">
              <el-button link type="success" size="small" :icon="EditPen" @click="handleEdit(row)" />
            </el-tooltip>
            <el-tooltip content="清空分析结果" placement="top" :show-after="500">
              <el-button link type="danger" size="small" :icon="Delete" @click="handleClear(row)" />
            </el-tooltip>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <!-- 人工复核 / 编辑弹窗 -->
    <el-dialog v-model="editVisible" title="重大风险隐患三要素分析 · 人工复核（第二阶段）" width="820px" :close-on-click-modal="false" append-to-body>
      <div v-if="editRow" class="review-context">
        <div class="review-item"><span class="review-label">问题描述</span><span class="review-text">{{ editRow.issueDescription }}</span></div>
        <div class="review-meta">
          <span>安全域：{{ editRow.securityDomain || '—' }}</span>
          <span>测评对象：{{ editRow.assetName || '—' }}</span>
          <span>控制点：{{ editRow.controlPoint || '—' }}</span>
          <span>初判等级：{{ riskLabel(editRow.riskLevel) }}</span>
        </div>
        <div class="review-item" v-if="editRow.matchReason">
          <span class="review-label">识别依据</span>
          <span class="review-text">{{ editRow.matchReason }}</span>
        </div>
        <div class="review-item">
          <span class="review-label">命中清单</span>
          <el-select v-model="editForm.catalogId" placeholder="未命中清单条目" clearable filterable style="flex: 1" @change="onCatalogChange">
            <el-option v-for="c in catalogOptions" :key="c.id" :label="c.code ? `${c.code} · ${c.title}` : c.title" :value="c.id" />
          </el-select>
        </div>
      </div>

      <el-form label-position="top" class="review-form">
        <el-form-item label="相关性（该问题与清单条目的关联程度）">
          <el-input v-model="editForm.relevance" type="textarea" :rows="3" placeholder="说明问题事实是否与清单条目的判定要点实质吻合，命中/未命中哪个条目" />
        </el-form-item>
        <el-form-item label="严重性（危害后果的严重程度）">
          <el-input v-model="editForm.severity" type="textarea" :rows="3" placeholder="结合测评对象重要性、影响范围、可能后果分析" />
        </el-form-item>
        <el-form-item label="高发性（问题反复出现的可能性）">
          <el-input v-model="editForm.frequency" type="textarea" :rows="3" placeholder="结合现场测评记录中同类问题的出现次数、覆盖面分析" />
        </el-form-item>
        <el-form-item label="最终判定">
          <el-radio-group v-model="editForm.verdict">
            <el-radio value="major">属于重大风险隐患</el-radio>
            <el-radio value="non_major">不属于</el-radio>
            <el-radio value="pending">待判定</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="综合结论">
          <el-input v-model="editForm.conclusion" type="textarea" :rows="2" placeholder="综合三要素说明判定理由" />
        </el-form-item>
        <el-form-item label="复核人">
          <el-input v-model="editForm.analyst" placeholder="填写复核人姓名" style="width: 240px" />
        </el-form-item>
      </el-form>

      <template #footer>
        <el-button @click="editVisible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="handleSave">保存</el-button>
      </template>
    </el-dialog>

    <!-- 清单管理弹窗 -->
    <el-dialog v-model="catalogVisible" title="重大风险隐患清单管理" width="900px" :close-on-click-modal="false" append-to-body>
      <div class="catalog-toolbar">
        <div class="toolbar-tip">清单为用户提供的全局参考数据，跨项目共用；AI 识别时从启用条目中召回判定依据。</div>
        <div class="catalog-actions">
          <el-button type="primary" size="small" :icon="Plus" @click="openCatalogEdit()">新增条目</el-button>
          <el-button size="small" :icon="Upload" @click="importVisible = true">导入</el-button>
        </div>
      </div>
      <el-table :data="catalogList" v-loading="catalogLoading" border stripe max-height="420">
        <el-table-column label="序号" width="55" align="center"><template #default="{ $index }">{{ $index + 1 }}</template></el-table-column>
        <el-table-column prop="code" label="编号" width="110" show-overflow-tooltip />
        <el-table-column prop="title" label="隐患名称" min-width="200" show-overflow-tooltip />
        <el-table-column prop="category" label="分类" width="120" show-overflow-tooltip />
        <el-table-column label="启用" width="80" align="center">
          <template #default="{ row }"><el-tag :type="row.enabled ? 'success' : 'info'" effect="plain">{{ row.enabled ? '启用' : '停用' }}</el-tag></template>
        </el-table-column>
        <el-table-column label="操作" width="150" align="center">
          <template #default="{ row }">
            <el-button link type="primary" size="small" :icon="Edit" @click="openCatalogEdit(row)" />
            <el-button link type="danger" size="small" :icon="Delete" @click="handleCatalogRemove(row)" />
          </template>
        </el-table-column>
      </el-table>
      <template #footer><el-button @click="catalogVisible = false">关闭</el-button></template>
    </el-dialog>

    <!-- 清单条目编辑 -->
    <el-dialog v-model="catalogEditVisible" :title="catalogEditForm.id ? '编辑清单条目' : '新增清单条目'" width="640px" append-to-body>
      <el-form label-position="top">
        <el-form-item label="隐患名称"><el-input v-model="catalogEditForm.title" placeholder="如：机房出入口访问控制措施缺失" /></el-form-item>
        <el-form-item label="编号"><el-input v-model="catalogEditForm.code" placeholder="清单编号（可选）" /></el-form-item>
        <el-form-item label="分类 / 安全域"><el-input v-model="catalogEditForm.category" placeholder="如：安全物理环境" /></el-form-item>
        <el-form-item label="判定要点"><el-input v-model="catalogEditForm.criteria" type="textarea" :rows="3" placeholder="满足什么情形认定为该重大风险隐患" /></el-form-item>
        <el-form-item label="匹配关键词"><el-input v-model="catalogEditForm.keywords" placeholder="逗号或换行分隔，用于与问题描述自动召回" /></el-form-item>
        <el-form-item label="来源"><el-input v-model="catalogEditForm.source" placeholder="出处（可选）" /></el-form-item>
        <el-form-item><el-checkbox v-model="catalogEditForm.enabled">启用该条目</el-checkbox></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="catalogEditVisible = false">取消</el-button>
        <el-button type="primary" :loading="catalogSaving" @click="handleCatalogSave">保存</el-button>
      </template>
    </el-dialog>

    <!-- 清单导入 -->
    <el-dialog v-model="importVisible" title="导入重大风险隐患清单" width="680px" append-to-body>
      <el-alert type="info" :closable="false" show-icon style="margin-bottom: 12px">
        <template #title>粘贴清单内容，每行一条。支持制表符分隔：名称 / 编号 / 分类 / 判定要点 / 关键词；导入将替换现有清单。</template>
      </el-alert>
      <el-input v-model="importText" type="textarea" :rows="14" placeholder="机房出入口访问控制措施缺失&#9;6.1.1.1&#9;安全物理环境&#9;机房出入口未配置访问控制措施&#9;机房,出入口,访问控制" />
      <template #footer>
        <el-button @click="importVisible = false">取消</el-button>
        <el-button type="primary" :loading="importing" @click="handleImport">导入并替换</el-button>
      </template>
    </el-dialog>

    <MajorRiskAi
      ref="aiRef"
      @draft="onAiDraft"
      @match-done="onMatchDone"
      @batch-done="onBatchDone"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, computed, watch, onMounted } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  ArrowLeft, HomeFilled, DArrowRight, Collection, MagicStick, Download,
  Document, Warning, CircleCheck, Clock, Search, EditPen, Delete, Edit, Plus, Upload,
} from '@element-plus/icons-vue';
import type {
  MajorRiskRow, MajorRiskSummary, MajorRiskCatalogItem, MajorRiskAiDraft,
  MajorRiskAiParams, MajorRiskMatchResult, MajorRiskVerdict,
} from '../../../shared/types';
import PageHint from '@/components/PageHint/index.vue';
import { useProjectNav } from '@/composables/useProjectNav';
import MajorRiskAi from './components/major-risk-ai.vue';

const route = useRoute();
const projectId = computed(() => route.params.id as string);
const { goToPhase, goBack } = useProjectNav(projectId);
const project = ref<any>(null);

const loading = ref(false);
const saving = ref(false);
const exporting = ref(false);
const matchStarting = ref(false);
const analyzingStarting = ref(false);
const rows = ref<MajorRiskRow[]>([]);
// 第一阶段识别完成后默认只看命中问题；历史数据（未跑识别）仍显示全部
const matchedOnly = ref(true);
// 分页：与风险分析 / 整改建议页保持一致（默认每页 10 条）
const pagination = reactive({ page: 1, pageSize: 10 });
const summary = ref<MajorRiskSummary>({
  total: 0, analyzed: 0, pending: 0, major: 0, nonMajor: 0, catalogCount: 0,
  identified: 0, matched: 0, unmatched: 0,
});
const filterForm = reactive({ keyword: '', verdict: '' });
const aiRef = ref<InstanceType<typeof MajorRiskAi> | null>(null);

const filteredRows = computed(() => {
  const kw = filterForm.keyword.trim().toLowerCase();
  return rows.value.filter(r => {
    if (matchedOnly.value && summary.value.identified > 0 && r.matchStatus !== 'matched') return false;
    if (filterForm.verdict && r.verdict !== filterForm.verdict) return false;
    if (kw && !`${r.issueDescription} ${r.catalogTitle || ''} ${r.matchReason || ''} ${r.assetName || ''}`.toLowerCase().includes(kw)) return false;
    return true;
  });
});
// 前端分页切片：数据一次加载，按当前页/每页条数截取（与另两页的每页 10 条口径一致）
const pagedRows = computed(() => {
  const start = (pagination.page - 1) * pagination.pageSize;
  return filteredRows.value.slice(start, start + pagination.pageSize);
});
// 筛选条件变化回到第一页，避免停在第 N 页却因结果变少而显示空白
watch(() => [filterForm.keyword, filterForm.verdict, matchedOnly.value], () => { pagination.page = 1; });
// 删除/清空导致当前页无数据时回退一页，避免空页
watch(() => filteredRows.value.length, (len) => {
  const maxPage = Math.max(1, Math.ceil(len / pagination.pageSize));
  if (pagination.page > maxPage) pagination.page = maxPage;
});
function onPageChange(page: number) { pagination.page = page; }
function onPageSizeChange(size: number) { pagination.pageSize = size; pagination.page = 1; }

function riskLabel(level: string): string { return level === 'high' ? '高' : level === 'medium' ? '中' : '低'; }
function riskTagType(level: string): 'danger' | 'warning' | 'info' { return level === 'high' ? 'danger' : level === 'medium' ? 'warning' : 'info'; }
function verdictLabel(v: MajorRiskVerdict): string { return v === 'major' ? '属于重大隐患' : v === 'non_major' ? '不属于' : '待判定'; }
function verdictTag(v: MajorRiskVerdict): 'danger' | 'success' | 'info' { return v === 'major' ? 'danger' : v === 'non_major' ? 'success' : 'info'; }

async function loadProject(): Promise<void> {
  const pid = projectId.value;
  if (!pid || !window.api) return;
  try {
    const res = await window.api.project.get(pid);
    if (res.success && res.data) project.value = res.data;
  } catch (e) { console.error('加载项目信息失败:', e); }
}

async function loadData(): Promise<void> {
  const pid = projectId.value;
  if (!pid || !window.api) return;
  loading.value = true;
  try {
    const res = await window.api.majorRisk.list({ projectId: pid });
    if (res.success && res.data) {
      rows.value = res.data.list;
      summary.value = res.data.summary;
    } else {
      ElMessage.error(res.error?.message || '加载失败');
    }
  } catch (e: any) {
    ElMessage.error(e?.message || '加载失败');
  } finally {
    loading.value = false;
  }
}

function toAiParams(row: MajorRiskRow): MajorRiskAiParams {
  return {
    issueId: row.issueId,
    projectId: row.projectId,
    issueTitle: row.issueTitle,
    issueDescription: row.issueDescription,
    securityDomain: row.securityDomain,
    controlPoint: row.controlPoint,
    controlName: row.controlName,
    assetName: row.assetName,
    riskLevel: row.riskLevel,
    rectificationSuggestion: undefined,
  };
}

async function handleAnalyze(row: MajorRiskRow): Promise<void> {
  await aiRef.value?.analyzeOne(toAiParams(row));
}

/** 第一阶段：对全部问题做 AI 识别，与清单逐条比对，不做三要素 */
async function handleRunMatch(): Promise<void> {
  const targets = rows.value;
  if (!targets.length) { ElMessage.warning('没有可识别的问题'); return; }
  try {
    await ElMessageBox.confirm(
      `将对全部 ${targets.length} 条问题做 AI 识别（与《重大风险隐患清单》逐条比对，每批最多5条）。识别结果会覆盖已有的三要素与判定，页面随后只显示命中问题。是否继续？`,
      'AI识别重大风险隐患',
      { confirmButtonText: '开始识别', cancelButtonText: '取消', type: 'info' }
    );
  } catch { return; }
  matchStarting.value = true;
  try {
    await aiRef.value?.matchBatch(targets.map(toAiParams));
  } finally {
    matchStarting.value = false;
  }
}

/** 第一阶段完成：落库命中结论，并切换到"只看命中问题" */
async function onMatchDone(results: MajorRiskMatchResult[], canceled = false): Promise<void> {
  if (canceled) {
    ElMessage.warning('识别已中止，已完成的部分未应用');
    await loadData();
    return;
  }
  const usable = results.filter(r => r.success);
  const failed = results.length - usable.length;
  if (!usable.length) {
    ElMessage.error('AI 识别未返回可用结果，请检查 AI 配置后重试');
    await loadData();
    return;
  }
  try {
    const res = await window.api.majorRisk.applyMatch({
      projectId: projectId.value,
      results: usable.map(r => ({
        issueId: r.issueId,
        matched: r.matched,
        catalogId: r.catalogId,
        catalogTitle: r.catalogTitle,
        reason: r.reason,
      })),
    });
    if (!res.success || !res.data) throw new Error(res.error?.message || '保存识别结果失败');
    matchedOnly.value = true;
    if (failed > 0) {
      ElMessage.warning(`识别完成：命中 ${res.data.matched} 条，未命中 ${res.data.unmatched} 条；${failed} 条识别失败未更新`);
    } else {
      ElMessage.success(`识别完成：命中 ${res.data.matched} 条，未命中 ${res.data.unmatched} 条；页面已切换到命中问题`);
    }
  } catch (e: any) {
    ElMessage.error(e?.message || '保存识别结果失败');
  }
  await loadData();
}

/** 第二阶段：仅对命中问题做三要素分析 */
async function handleRunAnalysis(): Promise<void> {
  const targets = filteredRows.value;
  if (!targets.length) {
    ElMessage.warning(summary.value.matched === 0 ? '请先完成 AI 识别并命中问题' : '当前筛选下没有可分析的问题');
    return;
  }
  try {
    await ElMessageBox.confirm(
      `将对当前匹配出的 ${targets.length} 条问题做 AI 三要素分析（每批最多5条），结果先保存为 AI 草稿，仍需逐条人工复核。是否继续？`,
      '批量三要素分析',
      { confirmButtonText: '开始分析', cancelButtonText: '取消', type: 'info' }
    );
  } catch { return; }
  analyzingStarting.value = true;
  try {
    await aiRef.value?.analyzeBatch(targets.map(toAiParams));
  } finally {
    analyzingStarting.value = false;
  }
}

// ---- 编辑 / 人工复核 ----
const editVisible = ref(false);
const editRow = ref<MajorRiskRow | null>(null);
const editForm = reactive({
  catalogId: '' as string,
  catalogTitle: '' as string,
  relevance: '', severity: '', frequency: '',
  verdict: 'pending' as MajorRiskVerdict,
  conclusion: '', analyst: '',
});
const catalogOptions = ref<MajorRiskCatalogItem[]>([]);

function fillEditForm(row: MajorRiskRow, draft?: MajorRiskAiDraft): void {
  editForm.catalogId = draft?.catalogId || row.catalogId || '';
  editForm.catalogTitle = draft?.catalogTitle || row.catalogTitle || '';
  editForm.relevance = draft?.relevance ?? row.relevance ?? '';
  editForm.severity = draft?.severity ?? row.severity ?? '';
  editForm.frequency = draft?.frequency ?? row.frequency ?? '';
  editForm.verdict = draft?.verdict ?? row.verdict ?? 'pending';
  editForm.conclusion = draft?.conclusion ?? row.conclusion ?? '';
  editForm.analyst = row.analyst || '';
}

function handleEdit(row: MajorRiskRow): void {
  editRow.value = row;
  fillEditForm(row);
  editVisible.value = true;
}

/** AI 单条草稿回填：打开复核弹窗，不直接落库 */
function onAiDraft(draft: MajorRiskAiDraft, params: MajorRiskAiParams): void {
  const row = rows.value.find(r => r.issueId === params.issueId) || null;
  editRow.value = row;
  fillEditForm(row || ({
    issueId: params.issueId, projectId: params.projectId,
    issueDescription: params.issueDescription, securityDomain: params.securityDomain,
    assetName: params.assetName, controlPoint: params.controlPoint,
    riskLevel: params.riskLevel, verdict: 'pending', source: 'ai',
  } as MajorRiskRow), draft);
  editVisible.value = true;
}

function onCatalogChange(id: string): void {
  const item = catalogOptions.value.find(c => c.id === id);
  editForm.catalogTitle = item ? item.title : '';
}

async function handleSave(): Promise<void> {
  if (!editRow.value) return;
  saving.value = true;
  try {
    const res = await window.api.majorRisk.save({
      issueId: editRow.value.issueId,
      projectId: editRow.value.projectId,
      catalogId: editForm.catalogId,
      catalogTitle: editForm.catalogTitle,
      relevance: editForm.relevance,
      severity: editForm.severity,
      frequency: editForm.frequency,
      verdict: editForm.verdict,
      conclusion: editForm.conclusion,
      analyst: editForm.analyst,
      source: 'manual',
    });
    if (!res.success) throw new Error(res.error?.message || '保存失败');
    editVisible.value = false;
    ElMessage.success('已保存分析结果');
    await loadData();
  } catch (e: any) {
    ElMessage.error(e?.message || '保存失败');
  } finally {
    saving.value = false;
  }
}

/** 批量完成：把成功草稿直接落库为 AI 草稿，用户随后逐条人工复核 */
async function onBatchDone(results: Array<{ issueId: string; draft?: MajorRiskAiDraft; success: boolean; error?: string }>, canceled = false): Promise<void> {
  // S6：用户中止后不落库已产出的半成品草稿——"中止"意味着不要应用结果
  if (canceled) {
    ElMessage.warning('批量识别已中止，已完成的部分未保存；如需应用请重新完整执行');
    await loadData();
    return;
  }
  let saved = 0;
  let failed = 0;
  for (const r of results) {
    if (!r.success || !r.draft || !r.issueId) { failed++; continue; }
    const row = rows.value.find(x => x.issueId === r.issueId);
    if (!row) { failed++; continue; }
    try {
      const res = await window.api.majorRisk.save({
        issueId: r.issueId, projectId: row.projectId,
        catalogId: r.draft.catalogId, catalogTitle: r.draft.catalogTitle,
        relevance: r.draft.relevance, severity: r.draft.severity, frequency: r.draft.frequency,
        verdict: r.draft.verdict, conclusion: r.draft.conclusion,
        analyst: '', source: 'ai',
      });
      if (res.success) saved++;
      else failed++;
    } catch {
      // 单条落库失败不阻断其余条目，但必须计入失败数，不能全报成功
      failed++;
    }
  }
  if (saved === 0) {
    ElMessage.error(`批量识别未保存任何草稿（失败 ${failed} 条），请检查 AI 配置后重试`);
  } else if (failed > 0) {
    ElMessage.warning(`批量识别完成：保存 ${saved} 条，失败 ${failed} 条，请逐条人工复核`);
  } else {
    ElMessage.success(`批量识别完成，已保存 ${saved} 条 AI 草稿，请逐条人工复核`);
  }
  await loadData();
}

async function handleClear(row: MajorRiskRow): Promise<void> {
  try {
    await ElMessageBox.confirm(`确认清空「${row.issueTitle || '该问题'}」的识别与三要素分析结果？`, '提示', { type: 'warning' });
  } catch { return; }
  try {
    const res = await window.api.majorRisk.clear({ issueId: row.issueId, projectId: row.projectId || projectId.value });
    if (!res.success) throw new Error(res.error?.message || '清空失败');
    ElMessage.success('已清空');
    await loadData();
  } catch (e: any) { ElMessage.error(e?.message || '清空失败'); }
}

async function handleExport(): Promise<void> {
  const pid = projectId.value;
  if (!pid) return;
  exporting.value = true;
  try {
    const res = await window.api.majorRisk.exportExcel(pid);
    if (!res.success) throw new Error(res.error?.message || '导出失败');
    ElMessage.success('已导出 Excel');
  } catch (e: any) {
    if (e?.message !== '用户取消') ElMessage.error(e?.message || '导出失败');
  } finally { exporting.value = false; }
}

// ---- 清单管理 ----
const catalogVisible = ref(false);
const catalogLoading = ref(false);
const catalogList = ref<MajorRiskCatalogItem[]>([]);
async function openCatalog(): Promise<void> {
  catalogVisible.value = true;
  await loadCatalog();
}
async function loadCatalog(): Promise<void> {
  catalogLoading.value = true;
  try {
    const res = await window.api.majorRisk.catalogList();
    if (res.success && res.data) {
      catalogList.value = res.data;
      catalogOptions.value = res.data.filter(c => c.enabled);
    }
  } catch (e) { console.error(e); }
  finally { catalogLoading.value = false; }
}
async function handleCatalogRemove(item: MajorRiskCatalogItem): Promise<void> {
  try {
    await ElMessageBox.confirm(`确认删除清单条目「${item.title}」？`, '提示', { type: 'warning' });
  } catch { return; }
  try {
    const res = await window.api.majorRisk.catalogRemove(item.id);
    if (!res.success) throw new Error(res.error?.message || '删除失败');
    ElMessage.success('已删除');
    await loadCatalog();
  } catch (e: any) { ElMessage.error(e?.message || '删除失败'); }
}

const catalogEditVisible = ref(false);
const catalogSaving = ref(false);
const catalogEditForm = reactive({
  id: '', title: '', code: '', category: '', criteria: '', keywords: '', source: '', enabled: true,
});
function openCatalogEdit(item?: MajorRiskCatalogItem): void {
  Object.assign(catalogEditForm, {
    id: item?.id || '', title: item?.title || '', code: item?.code || '',
    category: item?.category || '', criteria: item?.criteria || '', keywords: item?.keywords || '',
    source: item?.source || '', enabled: item ? item.enabled : true,
  });
  catalogEditVisible.value = true;
}
async function handleCatalogSave(): Promise<void> {
  catalogSaving.value = true;
  try {
    const res = await window.api.majorRisk.catalogSave({
      id: catalogEditForm.id || undefined,
      title: catalogEditForm.title, code: catalogEditForm.code, category: catalogEditForm.category,
      criteria: catalogEditForm.criteria, keywords: catalogEditForm.keywords,
      source: catalogEditForm.source, enabled: catalogEditForm.enabled,
    });
    if (!res.success) throw new Error(res.error?.message || '保存失败');
    catalogEditVisible.value = false;
    ElMessage.success('已保存清单条目');
    await loadCatalog();
    await loadData();
  } catch (e: any) { ElMessage.error(e?.message || '保存失败'); }
  finally { catalogSaving.value = false; }
}

const importVisible = ref(false);
const importing = ref(false);
const importText = ref('');
async function handleImport(): Promise<void> {
  const lines = importText.value.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  if (!lines.length) { ElMessage.warning('请先粘贴清单内容'); return; }
  const items = lines.map((line, i) => {
    const parts = line.split(/\t|，(?=.*\t)|,/).map(s => s.trim());
    const title = parts[0] || '';
    return {
      title,
      code: parts[1] || '',
      category: parts[2] || '',
      criteria: parts[3] || '',
      keywords: parts[4] || '',
      sortOrder: i,
      enabled: true,
    };
  }).filter(it => !!it.title);
  importing.value = true;
  try {
    const res = await window.api.majorRisk.catalogImport(items);
    if (!res.success) throw new Error(res.error?.message || '导入失败');
    importVisible.value = false;
    importText.value = '';
    ElMessage.success(`已导入 ${res.data?.count || 0} 条清单条目`);
    await loadCatalog();
    await loadData();
  } catch (e: any) { ElMessage.error(e?.message || '导入失败'); }
  finally { importing.value = false; }
}

onMounted(async () => {
  await Promise.all([loadProject(), loadData(), loadCatalog()]);
});
</script>

<style scoped lang="scss">
.page-container { padding: 20px; }
// 顶部上下文栏：与风险分析页 / 整改建议页一致——面包屑一行、阶段按钮一行（上下堆叠），
// 而不是把两者挤在同一行左右分布。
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
// 阶段导航胶囊：与风险分析页 / 整改建议页保持一致（padding、底色、序号尺寸统一）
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

      .pill-num {
        background: rgba(255, 255, 255, 0.25);
        color: #fff;
      }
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
  display: flex;
  align-items: center;
  gap: 8px;

  // 三个操作按钮统一尺寸与圆角，形成「一个主操作 + 两个次要操作」的协调层次
  .action-btn {
    height: 34px;
    padding: 0 15px;
    border-radius: 6px;
    font-size: 13px;
    font-weight: 500;
    margin: 0;

    :deep(.el-icon) { margin-right: 5px; font-size: 15px; }
  }

  // 主操作：品牌蓝 + 细微阴影，视觉重心
  .action-primary {
    background: var(--color-primary, #1B5FD9);
    border-color: var(--color-primary, #1B5FD9);
    box-shadow: 0 2px 6px rgba(27, 95, 217, 0.22);

    &:hover, &:focus {
      background: var(--color-primary-hover, #1550B8);
      border-color: var(--color-primary-hover, #1550B8);
    }
  }

  // 次要操作：中性描边，hover 淡蓝高亮，避免绿/白/蓝三色块并排的杂乱感
  .action-secondary {
    background: var(--color-bg-card);
    border: 1px solid var(--color-border-default, #E5E7EB);
    color: var(--color-text-regular, #4B5563);

    &:hover, &:focus {
      background: var(--color-primary-light, #EFF6FF);
      border-color: var(--color-primary, #1B5FD9);
      color: var(--color-primary, #1B5FD9);
    }
  }
}
.stat-cards-row { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin-bottom: 16px; }
.stat-card { display: flex; align-items: center; gap: 12px; padding: 16px; background: var(--color-bg-card); border: 1px solid var(--color-border-light); border-radius: 8px; }
.stat-icon { width: 42px; height: 42px; border-radius: 10px; display: flex; align-items: center; justify-content: center; font-size: 20px; }
.stat-total { background: var(--color-primary-light); color: var(--color-primary); }
.stat-major { background: var(--color-danger-light); color: var(--color-danger); }
.stat-none { background: var(--color-success-light); color: var(--color-success); }
.stat-pending { background: var(--color-warning-light); color: var(--color-warning); }
.stat-catalog { background: var(--color-ai-light); color: var(--color-ai); }
.stat-label { font-size: 12px; color: var(--color-text-secondary); }
.stat-value { font-size: 24px; font-weight: 700; color: var(--color-text-primary); }
.table-section { background: var(--color-bg-card); border: 1px solid var(--color-border-light); border-radius: 8px; padding: 16px; }
.table-toolbar { display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px; gap: 12px; flex-wrap: wrap; }
.toolbar-left { display: flex; flex-direction: column; gap: 4px; }
.filter-form { display: flex; gap: 8px; flex-wrap: wrap; }
.toolbar-tip { font-size: 12px; color: var(--color-text-tertiary); }
.stage-switch { display: flex; align-items: center; gap: 10px; }
.hit-none { color: var(--color-text-placeholder); }
.review-context { background: var(--color-bg-page); border-radius: 6px; padding: 12px 14px; margin-bottom: 16px; }
.review-item { display: flex; align-items: flex-start; gap: 12px; margin-bottom: 8px; }
.review-label { flex: 0 0 72px; font-size: 13px; font-weight: 600; color: var(--color-text-tertiary); }
.review-text { flex: 1; font-size: 13px; color: var(--color-text); line-height: 1.6; }
.review-meta { display: flex; gap: 16px; flex-wrap: wrap; font-size: 12px; color: var(--color-text-secondary); margin: 8px 0 12px 84px; }
.catalog-toolbar { display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px; gap: 12px; }
.catalog-actions { display: flex; gap: 8px; }
</style>
