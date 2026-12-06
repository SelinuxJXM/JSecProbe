<template>
  <div class="page-container">
    <!-- AI分析组件（包含所有AI相关弹窗） -->
    <AiAnalysis
      :table-rows="tableRows"
      :save-all-rows="saveAiAppliedRows"
      :load-screenshot-data-url="loadScreenshotDataUrl"
      :project-id="String($route.params.id || '')"
      :standard-id="standardInfo?.id"
      :domain-id="currentDomainId"
      :level="Number(project?.level) || 3"
      ref="aiAnalysisRef"
    />

    <!-- 项目上下文栏 -->
    <div class="project-context-bar">
      <div class="breadcrumb">
        <!-- 与另外两个项目页保持一致的返回入口（此前只有这个页面没有） -->
        <el-icon class="back-btn" @click="goBack"><ArrowLeft /></el-icon>
        <!-- 兜底文案此前是一个陌生的真实公司名（山西长治王庄煤业），
             加载失败时会让用户误以为进错了项目，改为中性占位 -->
        <span class="customer-name">{{ project?.name || '未选择项目' }}</span>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 18 15 12 9 6"/></svg>
        <span class="current-page">现场核查</span>
        <!-- 行业标识（仅行标项目显示） -->
        <span v-if="standardInfo?.standardType === 'industry'" class="industry-badge" :title="`行业标准：${standardInfo?.industry || ''}`">
          {{ standardInfo?.industry || '行业' }}
        </span>
      </div>
    </div>

    <!-- 顶部工具栏 -->
    <div class="top-toolbar">
      <div class="toolbar-left">
        <!-- 4-Step Phase Indicator -->
        <div class="phase-steps" data-guide="check-phase">
          <div class="phase-step completed" @click="goToPhase('assets')">
            <span class="step-num">1</span>
            <span class="step-text">系统构成</span>
          </div>
          <div class="step-connector" />
          <div class="phase-step active">
            <span class="step-num">2</span>
            <span class="step-text">现场核查</span>
          </div>
          <div class="step-connector" />
          <div class="phase-step" @click="goToPhase('risk-analysis')">
            <span class="step-num">3</span>
            <span class="step-text">风险分析</span>
          </div>
          <div class="step-connector" />
          <div class="phase-step" @click="goToPhase('issues')">
            <span class="step-num">4</span>
            <span class="step-text">整改建议</span>
          </div>
          <div class="step-connector" />
          <div class="phase-step" @click="goToPhase('major-risk')">
            <span class="step-num">5</span>
            <span class="step-text">重大风险隐患</span>
          </div>
          <div class="step-connector" />
          <div class="phase-step" @click="goToPhase('report')">
            <span class="step-num">6</span>
            <span class="step-text">项目报告</span>
          </div>
        </div>
      </div>
      <div class="toolbar-center">
        <div class="progress-stats">
          <span class="stat-item">
            <span class="stat-label">总项数</span>
            <span class="stat-value">{{ progress.total }}</span>
          </span>
          <span class="stat-divider" />
          <span class="stat-item">
            <span class="stat-label">已完成</span>
            <span class="stat-value completed">{{ progress.tested }}</span>
          </span>
          <span class="stat-divider" />
          <span class="stat-item">
            <span class="stat-label">符合</span>
            <span class="stat-value compliant">{{ progress.compliant }}</span>
          </span>
          <span class="stat-divider" />
          <span class="stat-item">
            <span class="stat-label">部分符合</span>
            <span class="stat-value partial">{{ progress.partial }}</span>
          </span>
          <span class="stat-divider" />
          <span class="stat-item">
            <span class="stat-label">不符合</span>
            <span class="stat-value nonCompliant">{{ progress.nonCompliant }}</span>
          </span>
          <span class="stat-divider" />
          <span class="stat-item">
            <span class="stat-label">不适用</span>
            <span class="stat-value na">{{ progress.na }}</span>
          </span>
          <span class="stat-divider" />
          <span class="stat-item">
            <span class="stat-label">符合率</span>
            <span class="stat-value rate">{{ Number(progress.complianceRate).toFixed(2) }}%</span>
          </span>
        </div>
      </div>
      <div class="toolbar-right">
        <!-- 保存状态指示器 -->
        <div class="save-status-indicator" data-guide="check-autosave" :class="autoSave.saveStatus.value" v-if="autoSave.saveStatus.value !== 'idle'">
          <span class="save-status-icon">
            <svg v-if="autoSave.saveStatus.value === 'saving'" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" class="spin"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>
            <svg v-else-if="autoSave.saveStatus.value === 'saved'" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg>
            <svg v-else-if="autoSave.saveStatus.value === 'error'" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>
            <svg v-else-if="autoSave.saveStatus.value === 'unsaved'" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="3"/></svg>
          </span>
          <span class="save-status-text">
            {{ autoSave.saveStatus.value === 'saving' ? '保存中...' : autoSave.saveStatus.value === 'saved' ? '已自动保存' : autoSave.saveStatus.value === 'error' ? '保存失败' : '未保存' }}
          </span>
          <span class="save-status-time" v-if="autoSave.lastSavedTime.value && (autoSave.saveStatus.value === 'saved')">
            {{ autoSave.formatSaveTime(autoSave.lastSavedTime.value) }}
          </span>
        </div>

        <!-- 导入导出组件 -->
        <ImportExport
          :tree-data="treeData"
          :project-id="route.params.id as string"
          @refresh="handleImportRefresh"
        />

        <el-button class="toolbar-btn" :loading="syncingIssues" :disabled="syncingIssues" @click="syncIssues">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
          <span>{{ syncingIssues ? '同步中...' : '同步问题' }}</span>
        </el-button>
        <el-button type="primary" class="toolbar-btn primary" @click="autoSave.triggerManualSave()" :loading="autoSave.saveStatus.value === 'saving'">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/></svg>
          <span>保存</span>
        </el-button>
      </div>
    </div>

    <!-- 首访提示：只在第一次进入该页面时出现，关闭后不再打扰 -->
    <PageHint
      hint-key="onsite-verification"
      title="第一次做现场核查？看这三点"
      :tips="[
        '左侧选测评对象（按资产或安全层面分类），中间表格逐条填结果，「不适用」的项要显式标记才会被排除出符合率。',
        '改动会自动保存，右上角显示「已自动保存 / 未保存」；需要立刻落盘可按 Ctrl+S 或点「保存」。',
        '取证截图可以批量上传后用「AI分析」自动生成现状描述与整改建议，再人工校订。',
      ]"
    />

    <!-- 三栏布局 -->
    <div class="three-columns">
      <!-- 左栏：测评项树 -->
      <div class="left-panel" :class="{ collapsed: leftCollapsed }">
        <div class="panel-search">
          <svg class="search-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
          <input v-model="treeSearch" type="text" placeholder="搜索..." class="search-input" />
        </div>
        <div class="tree-container">
          <div v-for="domain in filteredTreeData" :key="domain.id" class="tree-group">
            <!-- 全局层面（无子节点，直接点击选中） -->
            <div v-if="GLOBAL_DOMAINS.includes(domain.id)"
                 class="tree-parent global-domain"
                 :class="{ active: currentDomainId === domain.id }"
                 @click="selectGlobalDomain(domain.id)">
              <svg class="tree-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
                <template v-if="domain.icon === 'wifi'"><path d="M5 12.55a11 11 0 0 1 14.08 0"/><path d="M1.42 9a16 16 0 0 1 21.16 0"/><path d="M8.53 16.11a6 6 0 0 1 6.95 0"/><circle cx="12" cy="20" r="1" fill="currentColor"/></template>
                <template v-else-if="domain.icon === 'settings'"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></template>
                <template v-else-if="domain.icon === 'file-text'"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></template>
                <template v-else-if="domain.icon === 'users'"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></template>
                <template v-else-if="domain.icon === 'user'"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></template>
                <template v-else-if="domain.icon === 'book'"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></template>
                <template v-else><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></template>
              </svg>
              <span class="tree-label">{{ domain.label }}</span>
            </div>
            <!-- 资产层面（有子节点，可展开收起） -->
            <div v-else>
              <div class="tree-parent" @click="toggleDomain(domain.id)">
                <svg class="tree-chevron" :class="{ expanded: expandedDomains.includes(domain.id) }" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="6 9 12 15 18 9"/></svg>
                <svg class="tree-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
                  <template v-if="domain.icon === 'building'"><path d="M3 21h18"/><path d="M5 21V7l7-4 7 4v14"/><path d="M9 21v-4h6v4"/></template>
                  <template v-else-if="domain.icon === 'layers'"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/></template>
                  <template v-else-if="domain.icon === 'server'"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></template>
                </svg>
                <span class="tree-label">{{ domain.label }}</span>
              </div>
              <div v-show="expandedDomains.includes(domain.id)" class="tree-children">
                <div v-for="item in domain.children" :key="item.id"
                     class="tree-item"
                     :class="{ active: currentAsset?.id === item.id }"
                     @click="selectAsset(item)">
                  <svg class="item-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="2" y="2" width="20" height="8" rx="2"/><rect x="2" y="14" width="20" height="8" rx="2"/></svg>
                  <span class="tree-label">{{ item.label }}</span>
                  <span class="tree-count" :class="{ 'count-complete': item.testedCount && item.testedCount === item.totalCount }">{{ item.testedCount || 0 }}/{{ item.totalCount || 0 }}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- 左面板折叠按钮 -->
      <button class="toggle-btn-left" :style="leftToggleStyle" @click="leftCollapsed = !leftCollapsed">
        {{ leftCollapsed ? '›' : '‹' }}
      </button>

      <!-- 中栏：Excel风格表格 -->
      <div class="center-panel">
        <!-- 标题栏 -->
        <div class="section-title-bar">
          <span class="section-title">{{ sectionTitle }}</span>
          <div class="section-actions">
            <button class="section-btn" @click="aiAnalysisRef?.handleBatchUpload()">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
              <span>上传文件</span>
            </button>
            <button class="section-btn primary" :disabled="!aiAnalysisRef?.batchFiles?.length || aiAnalysisRef?.batchAiLoading" @click="aiAnalysisRef?.batchAiAnalyze()">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2a4 4 0 0 1 4 4v2a4 4 0 0 1-8 0V6a4 4 0 0 1 4-4z"/><path d="M16 14H8a6 6 0 0 0-6 6v1h20v-1a6 6 0 0 0-6-6z"/></svg>
              <span>{{ aiAnalysisRef?.batchAiLoading ? '分析中...' : `AI分析 (${aiAnalysisRef?.batchFiles?.length || 0}个)` }}</span>
            </button>
          </div>
        </div>

        <!-- 批量文件管理区域 -->
        <div v-if="aiAnalysisRef?.batchFiles?.length && aiAnalysisRef?.showBatchScreenshots" class="batch-screenshot-bar">
          <div class="batch-screenshot-header">
            <span class="batch-screenshot-title">待分析文件 ({{ aiAnalysisRef?.batchFiles?.length }}个)</span>
            <div class="batch-screenshot-actions">
              <button class="mini-btn" @click="aiAnalysisRef?.clearBatchFiles()" title="清空全部">清空</button>
              <button class="mini-btn" @click="aiAnalysisRef!.showBatchScreenshots = false" title="收起">收起</button>
            </div>
          </div>
          <div class="batch-screenshot-list">
            <div v-for="file in aiAnalysisRef?.batchFiles" :key="file.id" class="batch-screenshot-item" @click="openFilePreview(file)" style="cursor: pointer">
              <template v-if="file.fileType === 'image'">
                <img :src="file.dataUrl" :alt="file.name" class="batch-thumb" />
              </template>
              <template v-else>
                <div class="batch-file-icon">
                  <svg v-if="file.fileType === 'pdf'" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#E74C3C" stroke-width="1.5"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/></svg>
                  <svg v-else-if="file.fileType === 'word'" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#2B5797" stroke-width="1.5"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>
                  <svg v-else-if="file.fileType === 'text'" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#10B981" stroke-width="1.5"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" fill="#10B981" fill-opacity="0.1"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><line x1="12" y1="9" x2="8" y2="9"/></svg>
                  <svg v-else width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#4B5563" stroke-width="1.5"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>
                  <div class="batch-file-ext">{{ file.fileType === 'pdf' ? 'PDF' : (file.fileType === 'word' ? 'DOCX' : (file.fileType === 'text' ? 'TXT' : 'FILE')) }}</div>
                </div>
              </template>
              <button class="batch-screenshot-del" @click.stop="aiAnalysisRef?.removeBatchFile(file.id)" title="删除">×</button>
              <span class="batch-screenshot-name">{{ file.name }}</span>
            </div>
          </div>
        </div>
        <div v-else-if="aiAnalysisRef?.batchFiles?.length && !aiAnalysisRef?.showBatchScreenshots" class="batch-screenshot-bar collapsed" @click="aiAnalysisRef!.showBatchScreenshots = true">
          <span>展开文件 ({{ aiAnalysisRef?.batchFiles?.length }}个)</span>
        </div>

        <!-- Excel表格 -->
        <div class="table-container" v-loading="pageLoading" element-loading-text="正在加载测评数据..." @click="tableCellSelection.handleTableContainerClick($event)">
          <table class="excel-table">
            <colgroup>
              <col style="width: 130px">
              <col style="width: 320px">
              <col style="width: 400px">
              <col style="width: 110px">
              <col style="width: 280px">
              <col style="width: 64px">
            </colgroup>
            <thead>
              <tr>
                <th style="text-align: center;">安全控制点</th>
                <th style="text-align: center;">测评项（标准条款）</th>
                <th style="text-align: center;">测评结论</th>
                <th style="text-align: center;">符合性</th>
                <th style="text-align: center;">关键证据点</th>
                <th style="text-align: center;">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(row, index) in tableRows" :key="row.itemId || index" :class="{ active: currentRowIndex === index, 'extension-divider': isExtensionDivider(index) }" @click="currentRowIndex = index">
                <td v-if="!row.controlPointHidden" class="cell-control" :rowspan="row.controlPointRowSpan || 1">{{ row.controlPoint }}</td>
                <td class="cell-requirement">{{ row.requirement }}</td>
                <td class="cell-conclusion" :class="{ selected: tableCellSelection.isCellSelected(index, 'conclusion'), 'selection-anchor': tableCellSelection.isSelectionAnchor(index, 'conclusion') }" @click="tableCellSelection.handleCellClick($event, index, 'conclusion')" @mousedown="tableCellSelection.handleCellMouseDown($event)" @paste="clipboardHandler.handleConclusionPaste($event, index)">
                  <textarea v-model="row.conclusion" class="cell-textarea conclusion-box" placeholder="填写测评结论..." @input="adjustConclusionHeight($event); autoSave.debounceAutoSave(row)" @mousedown="tableCellSelection.handleCellMouseDown($event)" :class="{ 'cell-selected': tableCellSelection.isCellSelected(index, 'conclusion') }" />
                </td>
                <td class="cell-compliance" :class="{ selected: tableCellSelection.isCellSelected(index, 'compliance'), 'selection-anchor': tableCellSelection.isSelectionAnchor(index, 'compliance') }" @click="tableCellSelection.handleCellClick($event, index, 'compliance')" @mousedown="tableCellSelection.handleCellMouseDown($event)">
                  <select v-model="row.compliance" class="compliance-select" :class="row.compliance" @change="autoSave.debounceAutoSave(row)" @paste="clipboardHandler.handleCompliancePaste($event, index)" @mousedown="tableCellSelection.handleCellMouseDown($event)">
                    <option value="">待判定</option>
                    <option value="conform">符合</option>
                    <option value="partial">部分符合</option>
                    <option value="nonconform">不符合</option>
                    <option value="na">不适用</option>
                  </select>
                </td>
                <td class="cell-evidence" :class="{ selected: tableCellSelection.isCellSelected(index, 'evidence'), 'selection-anchor': tableCellSelection.isSelectionAnchor(index, 'evidence') }" @click="tableCellSelection.handleCellClick($event, index, 'evidence')" @mousedown="tableCellSelection.handleCellMouseDown($event)">
                  <textarea v-model="row.evidence" class="cell-textarea evidence-box mono" placeholder="粘贴执行结果、截图，或填写关键证据点..." @input="adjustEvidenceHeight($event); autoSave.debounceAutoSave(row)" @mousedown="tableCellSelection.handleCellMouseDown($event)" :class="{ 'cell-selected': tableCellSelection.isCellSelected(index, 'evidence') }" />
                  <!-- 截图管理组件 -->
                  <ScreenshotManager
                    :row="row"
                    :project-id="route.params.id as string"
                    @update:row="handleRowUpdate"
                    @auto-save="handleScreenshotAutoSave($event)"
                  />
                </td>
                <td class="cell-actions">
                  <button class="action-btn ai" @click.stop="aiAnalysisRef?.aiAnalyze(row)" title="AI分析此行">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2a4 4 0 0 1 4 4v2a4 4 0 0 1-8 0V6a4 4 0 0 1 4-4z"/><path d="M16 14H8a6 6 0 0 0-6 6v1h20v-1a6 6 0 0 0-6-6z"/></svg>
                  </button>
                </td>
              </tr>
            </tbody>
            <tbody v-if="!pageLoading && tableRows.length === 0">
              <tr>
                <td colspan="6" class="empty-cell">
                  <el-empty v-if="!hasAnyAsset" description="项目还没有测评资产，请先在「系统构成」中录入">
                    <el-button type="primary" @click="goToPhase('assets')">前往系统构成</el-button>
                  </el-empty>
                  <el-empty v-else description="当前对象暂无测评项，请在左侧选择其他测评对象" />
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <!-- 底部栏 -->
        <div class="table-footer">
          <span class="row-count">共 {{ tableRows.length }} 项</span>
        </div>
      </div>

      <!-- 右栏：知识库 -->
      <KnowledgePanel
        :current-asset="currentAsset"
        :current-domain-id="currentDomainId"
        :table-rows="tableRows"
        :current-row-index="currentRowIndex"
        :collapsed="rightCollapsed"
        :project-standard-id="projectStandardIdCache || undefined"
        @quote="handleQuoteCommand"
        @update:collapsed="rightCollapsed = $event"
      />

      <!-- 右面板折叠按钮：与左侧镜像对称，始终显示在边缘 -->
      <button class="toggle-btn-right" :style="rightToggleStyle" @click="rightCollapsed = !rightCollapsed">
        {{ rightCollapsed ? '‹' : '›' }}
      </button>
    </div>

    <!-- 文件预览弹窗 -->
    <FilePreview
      :visible="previewDialogVisible"
      :file="previewFile"
      @update:visible="previewDialogVisible = $event"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUpdated, onBeforeUnmount, provide } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { ArrowLeft } from '@element-plus/icons-vue';

// 导入 composables
import { useAutoSave } from './composables/useAutoSave';
import { createTableCellSelection } from './utils/table-cell-selection';
import { createClipboardHandler } from './utils/clipboard-handler';

// 导入子组件
import FilePreview from './components/file-preview.vue';
import ScreenshotManager from './components/screenshot-manager.vue';
import KnowledgePanel from './components/knowledge-panel.vue';
import ImportExport from './components/import-export.vue';
import AiAnalysis from './components/ai-analysis.vue';
import PageHint from '@/components/PageHint/index.vue';
import { useProjectNav } from '@/composables/useProjectNav';
import { screenshotsFromRecord } from './utils/screenshots';
import { saveAppliedRows } from './utils/ai-result-save';
import { toUiCompliance } from '../../../shared/assessment-result';

// ==================== 路由和基础状态 ====================
const route = useRoute();
const router = useRouter();
const { goToPhase } = useProjectNav();

// 返回：本页是项目子页面，退回项目列表。离开前先把当前对象的编辑落盘，
// 否则最后一段 1.5s 防抖窗口内的修改会随路由切换一起丢掉。
async function goBack() {
  try {
    await autoSave.saveAllRows();
  } catch {
    // 保存失败也允许用户离开，至少不会把人卡在这一页
  }
  router.push('/projects/list');
}

// ==================== 核心状态 ====================
const project = ref<any>(null);
// 页面初始加载状态（项目/标准域/资产树全部就绪前显示表格加载遮罩）
const pageLoading = ref(true);
const treeSearch = ref('');
const expandedDomains = ref<string[]>([]);

const progress = ref({
  total: 0,
  tested: 0,
  compliant: 0,
  partial: 0,
  nonCompliant: 0,
  na: 0,
  complianceRate: 0,
  untested: 0,
});

// 面板折叠状态
const leftCollapsed = ref(false);
// 知识库默认折叠：折叠态与左侧栏一致，用细长的边缘小按钮，而非蓝色浮动按钮
const rightCollapsed = ref(true);

// 测评项树
const treeData = ref<any[]>([]);

// Phase 4 · 任务 30：项目标准 ID（提供给 knowledge-panel 用于按行业过滤命令）
const projectStandardIdCache = computed(() => project.value?.standardId || '');

const filteredTreeData = computed(() => {
  if (!treeSearch.value) return treeData.value;
  const keyword = treeSearch.value.toLowerCase();
  return treeData.value.filter(domain => {
    if (GLOBAL_DOMAINS.value.includes(domain.id)) {
      return domain.label.toLowerCase().includes(keyword);
    }
    return domain.children?.some((item: any) => item.label.toLowerCase().includes(keyword));
  }).map(domain => {
    if (GLOBAL_DOMAINS.value.includes(domain.id)) {
      return domain;
    }
    return {
      ...domain,
      children: domain.children?.filter((item: any) =>
        item.label.toLowerCase().includes(keyword)
      )
    };
  });
});

// 十大安全层面定义（ID与数据库一致）
// 改造：从 standard:getDomains 动态加载，fallback 为国标十域
const FALLBACK_DOMAINS = [
  { id: 'secure_physical', name: '安全物理环境', icon: 'building', domainType: 'national' },
  { id: 'secure_communication', name: '安全通信网络', icon: 'wifi', domainType: 'national' },
  { id: 'secure_boundary', name: '安全区域边界', icon: 'layers', domainType: 'national' },
  { id: 'secure_computing', name: '安全计算环境', icon: 'server', domainType: 'national' },
  { id: 'secure_management', name: '安全管理中心', icon: 'settings', domainType: 'national' },
  { id: 'security_management', name: '安全管理制度', icon: 'file-text', domainType: 'national' },
  { id: 'security_organization', name: '安全管理机构', icon: 'users', domainType: 'national' },
  { id: 'security_personnel', name: '安全管理人员', icon: 'user', domainType: 'national' },
  { id: 'security_construction', name: '安全建设管理', icon: 'book', domainType: 'national' },
  { id: 'security_maintenance', name: '安全运维管理', icon: 'shield', domainType: 'national' },
];

// 后端 Element Plus 图标名 → 前端模板 kebab-case 图标名映射
const ICON_NAME_MAP: Record<string, string> = {
  'OfficeBuilding': 'building',
  'Connection': 'wifi',
  'Grid': 'layers',
  'Monitor': 'server',
  'Setting': 'settings',
  'Document': 'file-text',
  'Briefcase': 'users',
  'User': 'user',
  'Tools': 'book',
  'Box': 'shield',
};

// 动态域列表（由 standard:getDomains 加载，空时回退 FALLBACK_DOMAINS）
const TEN_DOMAINS = ref<any[]>([...FALLBACK_DOMAINS]);

// 标准信息（用于行业标识）
const standardInfo = ref<any>(null);

// 资产类别到安全层面的映射
const CATEGORY_TO_DOMAIN: Record<string, string> = {
  machine_room: 'secure_physical',
  network_boundary: 'secure_boundary',
  network_device: 'secure_computing',
  security_device: 'secure_computing',
  server_storage: 'secure_computing',
  sys_doc: 'secure_computing',
  business_app: 'secure_computing',
  terminal: 'secure_computing',
  data_resource: 'secure_computing',
  management_platform: 'secure_computing',
};

// 资产类别排序顺序
const CATEGORY_ORDER: Record<string, number> = {
  network_device: 1,
  security_device: 2,
  server_storage: 3,
  management_platform: 4,
  sys_doc: 5,
  terminal: 6,
  business_app: 7,
  data_resource: 8,
};

// 全局层面（不需要对应资产，直接显示该层面所有测评项）
// 动态计算：不在 CATEGORY_TO_DOMAIN 值集合中的域即为全局层面
const GLOBAL_DOMAINS = computed(() => {
  const assetDomainIds = new Set(Object.values(CATEGORY_TO_DOMAIN));
  return TEN_DOMAINS.value
    .filter(d => !assetDomainIds.has(d.id))
    .map(d => d.id);
});

// 当前选中
const currentAsset = ref<any>(null);
const currentDomainId = ref('');
const currentRowIndex = ref(0);
// 测评对象/全局域切换序号：selectAsset 与 selectGlobalDomain 互斥重建 tableRows，
// 快速连点时先发后回的加载不得用旧对象数据覆盖当前表格（否则数据与被选对象错配，
// 且后续自动保存会把错行写进新对象）。每次切换自增，await 后仅最新序号可提交。
let viewSwitchSeq = 0;
const sectionTitle = computed(() => {
  if (currentAsset.value) {
    const domain = TEN_DOMAINS.value.find(d => d.id === currentAsset.value.domainId);
    return `${domain?.name || ''} — ${currentAsset.value.label}`;
  }
  if (currentDomainId.value) {
    const domain = TEN_DOMAINS.value.find(d => d.id === currentDomainId.value);
    return domain?.name || '';
  }
  return '请选择测评对象';
});

// 项目是否已有任意测评资产（空态引导用）
const hasAnyAsset = computed(() =>
  treeData.value.some((d: any) => d.children && d.children.length > 0)
);

// 表格数据
const tableRows = ref<any[]>([]);

// 折叠按钮动态定位样式
const leftToggleStyle = computed(() => ({
  left: leftCollapsed.value ? '0' : '180px',
}));
const rightToggleStyle = computed(() => ({
  right: rightCollapsed.value ? '0' : '240px',
}));

// 文件预览状态
const previewDialogVisible = ref(false);
const previewFile = ref<{ name: string; path: string; fileType: string } | null>(null);

// ==================== 资产类型与不适用测评项映射表 ====================
const ASSET_NA_MAPPING: Record<string, { controlPoint: string; requirement: string }[]> = {
  network_device: [
    { controlPoint: '入侵防范', requirement: 'd）应提供数据有效性检验功能，保证通过人机接口输入或通过通信接口输入的内容符合系统设定要求；' },
    { controlPoint: '恶意代码防范', requirement: 'a）应安装防恶意代码软件或配置具有相应功能的软件，并定期进行升级和更新防恶意代码库。' },
    { controlPoint: '剩余信息保护', requirement: 'a）应保证鉴别信息所在的存储空间被释放或重新分配前得到完全清除。' },
    { controlPoint: '个人信息保护', requirement: 'a）应仅采集和保存业务必需的用户个人信息；' },
    { controlPoint: '个人信息保护', requirement: 'b）应禁止未授权访问和非法使用用户个人信息。' },
  ],
  security_device: [
    { controlPoint: '入侵防范', requirement: 'd）应提供数据有效性检验功能，保证通过人机接口输入或通过通信接口输入的内容符合系统设定要求；' },
    { controlPoint: '恶意代码防范', requirement: 'a）应安装防恶意代码软件或配置具有相应功能的软件，并定期进行升级和更新防恶意代码库。' },
    { controlPoint: '剩余信息保护', requirement: 'a）应保证鉴别信息所在的存储空间被释放或重新分配前得到完全清除。' },
    { controlPoint: '个人信息保护', requirement: 'a）应仅采集和保存业务必需的用户个人信息；' },
    { controlPoint: '个人信息保护', requirement: 'b）应禁止未授权访问和非法使用用户个人信息。' },
  ],
  server_storage: [
    { controlPoint: '入侵防范', requirement: 'd）应提供数据有效性检验功能，保证通过人机接口输入或通过通信接口输入的内容符合系统设定要求；' },
    { controlPoint: '个人信息保护', requirement: 'a）应仅采集和保存业务必需的用户个人信息；' },
    { controlPoint: '个人信息保护', requirement: 'b）应禁止未授权访问和非法使用用户个人信息。' },
  ],
  sys_doc: [
    { controlPoint: '入侵防范', requirement: 'a）应遵循最小安装的原则，仅安装需要的组件和应用程序；' },
    { controlPoint: '入侵防范', requirement: 'b）应关闭不需要的系统服务、默认共享和高危端口；' },
    { controlPoint: '入侵防范', requirement: 'c）应通过设定终端接入方式或网络地址范围对通过网络进行管理的管理终端进行限制；' },
    { controlPoint: '入侵防范', requirement: 'd）应提供数据有效性检验功能，保证通过人机接口输入或通过通信接口输入的内容符合系统设定要求；' },
    { controlPoint: '恶意代码防范', requirement: 'a）应安装防恶意代码软件或配置具有相应功能的软件，并定期进行升级和更新防恶意代码库。' },
  ],
  management_platform: [
    { controlPoint: '入侵防范', requirement: 'a）应遵循最小安装的原则，仅安装需要的组件和应用程序；' },
    { controlPoint: '入侵防范', requirement: 'b）应关闭不需要的系统服务、默认共享和高危端口；' },
    { controlPoint: '入侵防范', requirement: 'c）应通过设定终端接入方式或网络地址范围对通过网络进行管理的管理终端进行限制；' },
    { controlPoint: '恶意代码防范', requirement: 'a）应安装防恶意代码软件或配置具有相应功能的软件，并定期进行升级和更新防恶意代码库。' },
    { controlPoint: '个人信息保护', requirement: 'a）应仅采集和保存业务必需的用户个人信息；' },
    { controlPoint: '个人信息保护', requirement: 'b）应禁止未授权访问和非法使用用户个人信息。' },
  ],
  business_app: [
    { controlPoint: '入侵防范', requirement: 'a）应遵循最小安装的原则，仅安装需要的组件和应用程序；' },
    { controlPoint: '入侵防范', requirement: 'b）应关闭不需要的系统服务、默认共享和高危端口；' },
    { controlPoint: '入侵防范', requirement: 'c）应通过设定终端接入方式或网络地址范围对通过网络进行管理的管理终端进行限制；' },
    { controlPoint: '恶意代码防范', requirement: 'a）应安装防恶意代码软件或配置具有相应功能的软件，并定期进行升级和更新防恶意代码库。' },
  ],
  terminal: [
    { controlPoint: '入侵防范', requirement: 'd）应提供数据有效性检验功能，保证通过人机接口输入或通过通信接口输入的内容符合系统设定要求；' },
    { controlPoint: '个人信息保护', requirement: 'a）应仅采集和保存业务必需的用户个人信息；' },
    { controlPoint: '个人信息保护', requirement: 'b）应禁止未授权访问和非法使用用户个人信息。' },
  ],
};

// ==================== 扩展类型映射 ====================
const EXTENSION_TYPE_MAP: Record<string, string> = {
  '安全通用要求': 'general',
  '云计算安全扩展要求': 'cloud',
  '移动互联安全扩展要求': 'mobile',
  '物联网安全扩展要求': 'iot',
  '工业控制系统安全扩展要求': 'industrial',
  '大数据安全扩展要求（国标附录）': 'bigdata',
  '大数据安全扩展要求': 'bigdata',
  '关键信息基础设施安全扩展要求': 'cii',
};

function getExtensionTypeCodes(extType: string | string[] | undefined): string[] {
  if (!extType) return [];
  let types: string[];
  if (Array.isArray(extType)) {
    types = extType;
  } else if (typeof extType === 'string') {
    types = extType.split(',').filter(Boolean);
  } else {
    return [];
  }
  const result: string[] = [];
  for (const t of types) {
    if (EXTENSION_TYPE_MAP[t]) {
      result.push(EXTENSION_TYPE_MAP[t]);
    } else if (['general', 'cloud', 'mobile', 'iot', 'industrial', 'bigdata', 'cii'].includes(t)) {
      result.push(t);
    }
  }
  return result;
}

// ==================== Composables 初始化 ====================

// 自动保存 composable
const autoSave = useAutoSave({
  currentAsset,
  currentDomainId,
  tableRows,
  route,
  updateAssetProgress,
  loadProgress,
});

/**
 * AI 单条 / 批量分析回填后的保存入口。
 *
 * 回填改的是内存里的行对象，必须先把这些行标脏再立即同步落库。
 * 历史 bug：这里原先直接把 autoSave.saveAllRows 传给 AI 组件，而 saveAllRows
 * 走「脏行快照」机制，dirtyMap 为空时直接 return false —— 一次 IPC 都不发，
 * 界面上看着填好了，切换测评对象后整表从数据库重建，回填内容全部消失。
 */
async function saveAiAppliedRows(rows: any[] = []): Promise<boolean> {
  return saveAppliedRows(rows, {
    markDirty: (row) => autoSave.markDirty(row),
    saveAllRows: () => autoSave.saveAllRows(),
    hasUnsavedChanges: () => autoSave.hasUnsavedChanges.value,
  });
}

/**
 * 切换测评对象前的落盘守卫：返回 true 表示可以安全切换，false 表示必须阻断。
 *
 * 竞态：saveAllRows() 的 IPC 往返期间用户可能又敲了字，debounceAutoSave 会把
 * 新改动标进 dirtyMap（版本号自增）。此时首次 flush 返回 true 只代表"快照内
 * 的行已落库"，hasUnsavedChanges 却已再次变 true。旧代码仅判断
 * `!flushed && hasUnsavedChanges`，flushed=true 时直接穿过，走到 markClean()
 * 无条件清空 dirtyMap —— 这段新改动既没进库又被抹掉，静默丢失。
 * 这里在首次 flush 后复查脏标记：仍有改动就再 flush 一轮；仍不干净则阻断切换。
 */
async function flushBeforeSwitch(): Promise<boolean> {
  if (!autoSave.hasUnsavedChanges?.value) return true;
  let flushed = await autoSave.saveAllRows();
  // 保存往返期间的新改动：再落一轮，避免 markClean 抹掉尚未入库的内容
  if (autoSave.hasUnsavedChanges?.value) {
    flushed = (await autoSave.saveAllRows()) || flushed;
  }
  if (autoSave.hasUnsavedChanges?.value) {
    ElMessage.error('存在未保存的修改且自动保存失败，改动已保留，请重试保存后再切换');
    return false;
  }
  void flushed; // 状态以脏标记是否清空为准，flushed 仅保留作语义说明
  return true;
}

// AI 分析 composable
const aiAnalysisRef = ref<InstanceType<typeof AiAnalysis> | null>(null);

// 表格单元格选区
const tableCellSelection = createTableCellSelection({
  tableRows,
  markDirty: (row: any) => autoSave.markDirty(row),
  triggerSave: () => autoSave.saveAllRows(),
  onClearSuccess: (count: number) => {
    ElMessage.success(`已清空 ${count} 个单元格`);
  },
  onCopySuccess: (count: number) => {
    ElMessage.success(`已复制 ${count} 个单元格`);
  },
  onBatchComplianceSuccess: (count: number) => {
    ElMessage.success(`已批量设置 ${count} 个符合性`);
  },
});

// 剪贴板处理
const clipboardHandler = createClipboardHandler({
  tableRows,
  currentRowIndex,
  saveStatus: autoSave.saveStatus,
  loadScreenshotDataUrl,
  debounceAutoSave: (row: any) => autoSave.debounceAutoSave(row),
  route,
  api: window.api as any,
});

// ==================== Provide/Inject ====================
provide('tableRows', tableRows);
provide('currentRowIndex', currentRowIndex);
provide('currentAsset', currentAsset);
provide('currentDomainId', currentDomainId);
provide('route', route);

// ==================== 核心函数 ====================

// 判断当前行是否是扩展要求部分的第一行
function isExtensionDivider(index: number): boolean {
  if (index <= 0 || index >= tableRows.value.length) return false;
  const prevRow = tableRows.value[index - 1];
  const currRow = tableRows.value[index];
  return prevRow?.extensionType !== currRow?.extensionType;
}

// 自动调整textarea高度
function adjustHeight(el: HTMLTextAreaElement) {
  el.style.height = 'auto';
  el.style.height = el.scrollHeight + 2 + 'px';
}

function adjustConclusionHeight(event: Event) {
  const el = event.target as HTMLTextAreaElement;
  el.style.overflowY = 'hidden';
  adjustHeight(el);
}

function adjustEvidenceHeight(event: Event) {
  const el = event.target as HTMLTextAreaElement;
  el.style.overflowY = 'hidden';
  adjustHeight(el);
}

// 根据 controlPoint 合并单元格（仅在同一扩展类型内合并）
function calculateControlPointRowSpans() {
  const rows = tableRows.value;
  if (!rows || rows.length === 0) return;

  let i = 0;
  while (i < rows.length) {
    const cp = rows[i].controlPoint;
    const extType = rows[i].extensionType;
    let j = i + 1;
    while (j < rows.length && rows[j].controlPoint === cp && rows[j].extensionType === extType) {
      j++;
    }
    const span = j - i;
    if (span > 1) {
      rows[i].controlPointRowSpan = span;
      rows[i].controlPointHidden = false;
      for (let k = i + 1; k < j; k++) {
        rows[k].controlPointRowSpan = 1;
        rows[k].controlPointHidden = true;
      }
    } else {
      rows[i].controlPointRowSpan = 1;
      rows[i].controlPointHidden = false;
    }
    i = j;
  }
}

// 项目标准 ID 缓存（优先项目绑定 standardId，没有则从 DB 默认标准动态推断，彻底移除硬编码 gb-t-22239-2019-l3）
// 设计：抽取统一 fallback，避免行标项目被硬编码国标 ID 错误处理；
//       将来所有项目都会有 standardId（project:create 强制传入），届时可直接去掉 fallback
const standardListCache = ref<any[] | null>(null);
const projectStandardIdResolved = ref<string>('');
async function ensureStandardListCache(): Promise<any[]> {
  if (standardListCache.value) return standardListCache.value;
  if (!window.api) return [];
  const res = await window.api.standard.list();
  standardListCache.value = res.success && Array.isArray(res.data) ? res.data : [];
  return standardListCache.value;
}
function pickDefaultStandardId(list: any[]): string {
  if (!list || list.length === 0) return '';
  // ⚠️ 与后端 resolveStandardIdForProject 保持完全一致：同等级 → 默认标准 → 第一条
  //    否则项目 standardId 为空时，前后端会解析到不同标准，导致预置 records 和 getItems 查询的标准错位，itemId 匹配不上
  const projectLevel = Number(project.value?.level) || 3;
  const sameGrade = list.find((s: any) => Number(s.grade) === projectLevel);
  if (sameGrade?.id) return String(sameGrade.id);
  const def = list.find((s: any) => Number(s.isDefault) === 1);
  if (def?.id) return String(def.id);
  return String(list[0]?.id || '');
}
async function resolveProjectStandardId(): Promise<string> {
  // 1) 项目本身有值（非空字符串 / 非全空格）优先用它
  const raw = typeof project.value?.standardId === 'string' ? project.value.standardId.trim() : '';
  if (raw) {
    projectStandardIdResolved.value = raw;
    return raw;
  }
  // 2) 若项目无 standardId（老项目或标准被删除），从默认标准库列表解析，避免硬编码 gb-t-22239-2019-l3
  const list = await ensureStandardListCache();
  const fallbackId = pickDefaultStandardId(list);
  if (!fallbackId) {
    console.warn('[onsite-verification] 项目缺失 standardId 且数据库无任何可用标准，后续测评功能可能受限。');
    projectStandardIdResolved.value = '';
    return '';
  }
  console.warn(`[onsite-verification] 项目缺失 standardId，已回退到默认标准库 ${fallbackId}。建议进入系统设置重新关联标准。`);
  projectStandardIdResolved.value = fallbackId;
  return fallbackId;
}
// 兼容同步调用（resolve 未完成前先返回缓存；首帧用空串，后续 await 后再更新 load）
async function getProjectStandardId(): Promise<string> {
  try {
    const projectId = route.params.id as string;
    const res = await window.api.project.resolveStandardId(projectId);
    if (res.success && res.data && typeof res.data === 'string' && res.data.length > 0) {
      projectStandardIdResolved.value = res.data;
      return res.data;
    }
  } catch (e) { /* fallback below */ }
  const raw = typeof project.value?.standardId === 'string' ? project.value.standardId.trim() : '';
  return raw || projectStandardIdResolved.value || '';
}

// 选择全局层面
async function selectGlobalDomain(domainId: string) {
  const seq = ++viewSwitchSeq;
  // 先把上一个对象的待保存编辑落盘：1.5 秒防抖里的 saveAllRows 读到的是
  // 切换后的 currentAsset / tableRows，不 flush 会把旧对象的填写内容丢失或串到新视图。
  // flushBeforeSwitch 还会复查往返期间的新改动，未落干净则阻断切换。
  if (!(await flushBeforeSwitch())) return;
  if (seq !== viewSwitchSeq) return; // 期间又发生切换：本次放弃，交给最新序号
  currentAsset.value = null;
  currentDomainId.value = domainId;

  if (!window.api) return;

  try {
    const projectLevel = project.value?.level || 3;
    const projectStandardId = await getProjectStandardId();
    if (seq !== viewSwitchSeq) return;
    const extensionTypes = getExtensionTypeCodes(project.value?.extensionType);

    const itemsRes = await window.api.assessment.getItems(projectStandardId, domainId, projectLevel, extensionTypes);
    if (seq !== viewSwitchSeq) return;
    if (!itemsRes.success || !itemsRes.data) {
      // 表格作废：脏标记随旧行一起失效（进入此处前的编辑已在调用方 flush 过）
      autoSave.markClean();
      tableRows.value = [];
      return;
    }

    const items = itemsRes.data;

    // 全局视图：以标准库默认预置（assessment_items.preset_*）为默认值，合并已保存的项目级记录（assetId=null）
    const projectId = route.params.id as string;
    const savedRes = await window.api.assessment.getProjectRecords(projectId);
    if (seq !== viewSwitchSeq) return;
    const savedMap = new Map<string, any>();
    if (savedRes.success && savedRes.data) {
      for (const rec of savedRes.data) {
        savedMap.set(rec.itemId, rec);
      }
    }

    // 整表重建前作废旧脏标记：新行的 key 与旧行无关，留着会拿旧 key 去写新行
    autoSave.markClean();
    tableRows.value = items.map((item: any, index: number) => {
      const itemLabel = String.fromCharCode(97 + index) + ')';

      // 默认取标准库默认预置（assessment_items.preset_*），已保存的项目级记录则覆盖默认值
      const saved = savedMap.get(item.id);
      const presetResult = saved?.result || item.presetResult || '';
      const presetRecord = saved?.findings ?? item.presetRecord ?? '';

      const complianceValue = toUiCompliance(presetResult);
      let conclusionText = presetRecord;

      if (complianceValue === 'na' && !conclusionText) {
        conclusionText = '根据《测评要求》测评单元中测评对象适用性描述，此类对象针对此控制项不适用。';
      }

      return {
        id: saved?.id || '',
        itemLabel,
        itemId: item.id,
        assetId: '',
        isGlobal: true,
        // S3：全局视图也要带 domain，供 AI 测评点精确召回（当前选中的安全层面）
        domainId: currentDomainId.value || '',
        extensionType: item.extensionType || 'general',
        controlPoint: item.controlPoint || item.requirement,
        requirement: item.requirement,
        method: saved?.method === 'test' ? '测试' : saved?.method === 'interview' ? '访谈' : '核查',
        compliance: complianceValue,
        conclusion: conclusionText,
        evidence: saved?.evidence ?? '',
        // 项目级记录里同样存着证据文件路径，必须像资产视图那样读回来。
        // 此前硬编码空数组：全局层面上传的文件一离开再回来就"消失"，
        // 而随后任何一次自动保存又会把 screenshot_paths 写成 [] —— 引用被抹掉，
        // 设置页的孤儿文件清理还会据此把磁盘上的原件删掉，变成不可逆丢失。
        screenshots: screenshotsFromRecord(saved),
      };
    });

    for (const row of tableRows.value) {
      if (row.screenshots) {
        for (const shot of row.screenshots) {
          loadScreenshotDataUrl(row, shot);
        }
      }
    }

    calculateControlPointRowSpans();
    loadProgress();
  } catch (error) {
    if (seq !== viewSwitchSeq) return; // 已被后续切换取代，旧请求失败不打扰用户
    // 原先只 console.error：表格保持空白或旧数据，用户分不清"加载失败"还是"本来就没这项"
    console.error('加载全局测评项失败:', error);
    ElMessage.error('测评项加载失败，请重试或检查项目所选标准');
  }
}

// 选择资产
async function selectAsset(asset: any) {
  const seq = ++viewSwitchSeq;
  // 同上：切换测评对象前先把当前对象的编辑保存掉，避免丢失/串数据
  if (!(await flushBeforeSwitch())) return;
  if (seq !== viewSwitchSeq) return; // 期间又发生切换：本次放弃，交给最新序号
  currentAsset.value = asset;
  // S3：资产视图同步当前域，避免沿用上一个全局域导致 AI 测评点召回串味
  if (asset.domainId) currentDomainId.value = asset.domainId;

  if (!window.api) return;

  try {
    const projectId = route.params.id as string;
    const domainId = asset.domainId;
    const projectLevel = project.value?.level || 3;
    const projectStandardId = await getProjectStandardId();
    if (seq !== viewSwitchSeq) return;
    const extensionTypes = getExtensionTypeCodes(project.value?.extensionType);

    const itemsRes = await window.api.assessment.getItems(projectStandardId, domainId, projectLevel, extensionTypes);
    if (seq !== viewSwitchSeq) return;
    if (!itemsRes.success || !itemsRes.data) {
      // 表格作废：脏标记随旧行一起失效（进入此处前的编辑已在调用方 flush 过）
      autoSave.markClean();
      tableRows.value = [];
      return;
    }

    const items = itemsRes.data;

    const recordsRes = await window.api.assessment.getRecordsByAsset(projectId, asset.id);
    if (seq !== viewSwitchSeq) return;
    const existingRecords: any[] = recordsRes.success && recordsRes.data ? recordsRes.data : [];

    const recordMap = new Map<string, any>();
    for (const record of existingRecords) {
      recordMap.set(record.itemId, record);
    }

    const methodMap: Record<string, string> = {
      'check': '核查',
      'interview': '访谈',
      'test': '测试',
    };

    // 同上：切换测评对象后旧脏标记必须作废
    autoSave.markClean();
    tableRows.value = items.map((item: any, index: number) => {
      const record = recordMap.get(item.id);
      const itemLabel = String.fromCharCode(97 + index) + ')';

      let evidenceText = record?.evidence || '';
      if (!evidenceText && record?.commandOutput) {
        evidenceText = record.commandOutput;
      }
      if (!evidenceText && record?.command) {
        evidenceText = `命令: ${record.command}`;
      }

      const assetCategory = asset.category;
      let initialCompliance = record ? toUiCompliance(record.result) : '';
      let initialConclusion = record?.findings || '';

      if (!record && assetCategory && ASSET_NA_MAPPING[assetCategory]) {
        const naItems = ASSET_NA_MAPPING[assetCategory];
        const naItem = naItems.find(na =>
          na.controlPoint === item.controlPoint &&
          na.requirement === item.requirement
        );
        if (naItem) {
          initialCompliance = 'na';
          initialConclusion = (naItem as any).conclusion || '根据《测评要求》测评单元中测评对象适用性描述，此类对象针对此控制项不适用。';
        }
      }

      return {
        id: record?.id || '',
        itemLabel,
        itemId: item.id,
        assetId: asset.id,
        extensionType: item.extensionType || 'general',
        // S2/S3：AI 测评点召回需要资产类别 + 操作系统 + 域，此前全部缺失导致设备维度召回失效
        assetCategory: asset.category || '',
        assetOs: asset.os || '',
        // 测评记录须以「系统构成」中填写的资产名称为主语，随行透传给 AI
        assetName: asset.name || '',
        domainId: asset.domainId || currentDomainId.value || '',
        controlPoint: item.controlPoint || item.requirement,
        requirement: item.requirement,
        method: record ? (methodMap[record.method] || '核查') : '核查',
        compliance: initialCompliance,
        conclusion: initialConclusion,
        evidence: evidenceText,
        screenshots: screenshotsFromRecord(record),
      };
    });

    for (const row of tableRows.value) {
      if (row.screenshots) {
        for (const shot of row.screenshots) {
          loadScreenshotDataUrl(row, shot);
        }
      }
    }

    calculateControlPointRowSpans();
    updateAssetProgress(asset.id, tableRows.value);
    loadProgress();
  } catch (error) {
    if (seq !== viewSwitchSeq) return; // 已被后续切换取代，旧请求失败不打扰用户
    console.error('加载测评项失败:', error);
    ElMessage.error('该测评对象的测评项加载失败，请重试');
  }
}

// 更新资产的进度计数
function updateAssetProgress(assetId: string, rows: any[]) {
  const tested = rows.filter(r => r.compliance !== '').length;
  const total = rows.length;

  for (const domainNode of treeData.value) {
    const assetNode = domainNode.children?.find((c: any) => c.id === assetId);
    if (assetNode) {
      assetNode.testedCount = tested;
      assetNode.totalCount = total;
      break;
    }
  }
}

// 切换域展开/收起
function toggleDomain(id: string) {
  if (GLOBAL_DOMAINS.value.includes(id)) {
    selectGlobalDomain(id);
    return;
  }
  const index = expandedDomains.value.indexOf(id);
  if (index >= 0) {
    expandedDomains.value.splice(index, 1);
  } else {
    expandedDomains.value.push(id);
  }
}

// 加载截图 DataURL
async function loadScreenshotDataUrl(row: any, filePath: string): Promise<string | null> {
  if (!filePath) return null;
  if (row.screenshotUrls?.[filePath] && row.screenshotUrls[filePath].startsWith('data:image/')) return row.screenshotUrls[filePath];

  if (!window.api) {
    console.warn('[loadScreenshotDataUrl] window.api 不可用');
    return null;
  }

  try {
    const res = await window.api.screenshot.getBase64({ filePath });
    if (res.success && res.data && res.data.base64) {
      const dataUrl = `data:${res.data.mimeType || 'image/png'};base64,${res.data.base64}`;
      row.screenshotUrls = Object.assign({}, row.screenshotUrls, { [filePath]: dataUrl });
      tableRows.value = [...tableRows.value];
      return dataUrl;
    } else {
      row.screenshotUrls = Object.assign({}, row.screenshotUrls, { [filePath]: 'error' });
      return 'error';
    }
  } catch (error) {
    console.error('[loadScreenshotDataUrl] 读取截图失败:', filePath, error);
    row.screenshotUrls = Object.assign({}, row.screenshotUrls, { [filePath]: 'error' });
    return null;
  }
}

// 打开文件预览
function openFilePreview(fileInfo: { name: string; path: string; fileType: string }) {
  previewFile.value = fileInfo;
  previewDialogVisible.value = true;
}

// 处理行更新（来自 ScreenshotManager）
function handleRowUpdate(updatedRow: any) {
  const index = tableRows.value.findIndex(r => r.itemId === updatedRow.itemId);
  if (index >= 0) {
    tableRows.value[index] = updatedRow;
    tableRows.value = [...tableRows.value];
  }
}

/**
 * 证据文件上传 / 删除后的保存入口。
 *
 * 子组件 emit 出来的 nextRow 才是带新路径的那一行，模板 v-for 里的 row
 * 可能仍是替换前的旧对象。直接拿旧 row 标脏虽然 key 一样，
 * 但会出现「界面已显示文件、防抖窗口内切页却还没落库」的丢数据窗口：
 * 证据上传是显式重操作，不该跟文本输入共用 1.5s 防抖。
 */
function handleScreenshotAutoSave(nextRow: any) {
  if (!nextRow) return;
  handleRowUpdate(nextRow);
  autoSave.debounceAutoSave(nextRow, 300);
}

// 处理引用命令（来自 KnowledgePanel）
function handleQuoteCommand(cmd: any) {
  const currentRow = tableRows.value[currentRowIndex.value];
  // currentRowIndex 可能指向分隔行/空表，或尚未选中（-1），必须校验是有效测评行
  if (!currentRow?.itemId) {
    ElMessage.warning('请先选中一条有效的测评行');
    return;
  }
  const cmdText = `命令: ${cmd.command}`;
  if (currentRow.evidence) {
    currentRow.evidence += '\n' + cmdText;
  } else {
    currentRow.evidence = cmdText;
  }
  // 直接改内存不足以持久化：必须标脏触发自动保存，否则切页/刷新后引用内容全丢
  autoSave.debounceAutoSave(currentRow, 300);
  ElMessage.success('已引用命令到关键证据点');
}

// 处理导入刷新
async function handleImportRefresh() {
  // 导入直接写库，必须重建当前表格才能看到新数据。此前只刷新了项目/资产树/进度，
  // tableRows 仍是导入前的旧数据，用户以为导入没生效，要切走再切回才看得到。
  const activeAssetId = currentAsset.value?.id || '';
  const activeGlobalDomainId = !currentAsset.value ? currentDomainId.value : '';
  await loadProject();
  await loadAssetTree();
  await loadProgress();

  if (activeAssetId) {
    // loadAssetTree 已重建树，旧 currentAsset 引用失效，按 id 从新树里找回对应资产
    let freshAsset: any = null;
    for (const domain of treeData.value) {
      const found = (domain.children || []).find((a: any) => a.id === activeAssetId);
      if (found) { freshAsset = found; break; }
    }
    if (freshAsset) {
      await selectAsset(freshAsset);
    }
  } else if (activeGlobalDomainId) {
    await selectGlobalDomain(activeGlobalDomainId);
  }
}

// 同步问题
const syncingIssues = ref(false);

async function syncIssues() {
  const projectId = route.params.id as string;
  if (!projectId || !window.api) return;
  // 该操作要扫描全部测评记录，且没有 loading 时可被重复点击触发多次生成
  if (syncingIssues.value) return;

  syncingIssues.value = true;
  try {
    const res = await window.api.issue.generateFromRecords(projectId);
    if (res.success) {
      const count = res.data?.count || 0;
      if (count > 0) {
        ElMessage.success(`已同步 ${count} 个问题到整改建议（含不符合项和部分符合项）`);
      } else {
        ElMessage.info('没有新的问题需要同步');
      }
    } else {
      ElMessage.error(res.error?.message || '同步失败');
    }
  } catch (error) {
    ElMessage.error('同步失败');
  } finally {
    syncingIssues.value = false;
  }
}

// 加载进度
async function loadProgress() {
  const projectId = route.params.id as string;
  if (!projectId || !window.api) return;
  const res = await window.api.assessment.getProgress(projectId, await getProjectStandardId());
  if (res.success && res.data) {
    progress.value = res.data;
  }
}

// 加载项目
async function loadProject() {
  const projectId = route.params.id as string;
  if (!projectId || !window.api) return;
  const res = await window.api.project.get(projectId);
  if (res.success) {
    project.value = res.data;
  }
  // 兼容老项目：标准 ID 动态兜底（不再硬编码 gb-t-22239-2019-l3）
  await resolveProjectStandardId();
}

// 加载标准域列表（动态渲染域树，替代硬编码 TEN_DOMAINS）
async function loadStandardDomains() {
  if (!window.api) return;
  // 兼容老项目：standardId 缺失时先做一次解析（保证 synchronous fallback 有值）
  await resolveProjectStandardId();
  const standardId = await getProjectStandardId();
  if (!standardId) {
    // 双重兜底：无标准可用时用内置 fallback 十域占位，避免 UI 空
    TEN_DOMAINS.value = [...FALLBACK_DOMAINS];
    return;
  }
  try {
    const [domainsRes, standardsRes] = await Promise.all([
      window.api.standard.getDomains(standardId),
      window.api.standard.list(),
    ]);
    // 加载域列表
    if (domainsRes.success && domainsRes.data && domainsRes.data.length > 0) {
      TEN_DOMAINS.value = domainsRes.data.map((d: any) => ({
        id: d.id,
        name: d.name,
        // 图标名转换：后端 Element Plus PascalCase → 前端 kebab-case，未知则原样透传
        icon: ICON_NAME_MAP[d.icon] || d.icon || 'shield',
        domainType: d.domainType || 'national',
      }));
    } else {
      // 标准 domains 为空时回退国标十域（兼容空标准库）
      TEN_DOMAINS.value = [...FALLBACK_DOMAINS];
    }
    // 加载标准元信息（用于行业标识）
    if (standardsRes.success && standardsRes.data) {
      standardInfo.value = standardsRes.data.find((s: any) => s.id === standardId) || null;
    }
  } catch (err) {
    console.error('加载标准域列表失败:', err);
    TEN_DOMAINS.value = [...FALLBACK_DOMAINS];
  }
}

// 加载测评对象树
async function loadAssetTree() {
  if (!window.api) return;
  const projectId = route.params.id as string;
  if (!projectId) return;

  try {
    const res = await window.api.asset.list({
      projectId,
      page: 1,
      pageSize: 500,
    });

    if (res.success && res.data) {
      const assets = res.data.list.filter((a: any) => a.isAssessmentTarget);

      const domainMap = new Map<string, any[]>();
      for (const asset of assets) {
        const domainId = CATEGORY_TO_DOMAIN[asset.category] || 'secure_computing';
        if (!domainMap.has(domainId)) {
          domainMap.set(domainId, []);
        }
        domainMap.get(domainId)!.push({
          id: asset.id,
          label: asset.name,
          category: asset.category,
          os: asset.os,
          domainId,
          assetData: asset,
          testedCount: 0,
          totalCount: 0,
        });
      }

      treeData.value = TEN_DOMAINS.value.map(domain => {
        const children = (domainMap.get(domain.id) || []).sort((a: any, b: any) => {
          const orderA = CATEGORY_ORDER[a.category] || 999;
          const orderB = CATEGORY_ORDER[b.category] || 999;
          return orderA - orderB;
        });
        return {
          id: domain.id,
          label: domain.name,
          icon: domain.icon,
          children,
          totalAssets: children.length,
        };
      });

      const firstDomainWithAssets = treeData.value.find(d => d.children && d.children.length > 0);
      if (firstDomainWithAssets) {
        expandedDomains.value = [firstDomainWithAssets.id];
      }

      if (assets.length > 0 && !currentAsset.value) {
        const firstAsset = (firstDomainWithAssets?.children?.[0]) || assets[0];
        selectAsset(firstAsset);
      }
    }
  } catch (error) {
    console.error('加载测评对象失败:', error);
  }
}

// 跳转到其他阶段
// goToPhase 由 useProjectNav 提供（三处共用同一实现）。
// goBack 仍在本页实现：离开现场核查前必须先落盘，不能简单 router.back()。

// ==================== 生命周期钩子 ====================
const handleKeyDown = (e: KeyboardEvent) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 's') {
    e.preventDefault();
    autoSave.triggerManualSave();
  }
  if ((e.ctrlKey || e.metaKey) && e.key === 'c') {
    const activeEl = document.activeElement;
    const focusInEditable =
      !!activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.tagName === 'SELECT');
    // 输入框内是否存在真实选中的文本（光标未拖选时 selectionStart === selectionEnd）
    const hasTextSelection =
      activeEl instanceof HTMLTextAreaElement || activeEl instanceof HTMLInputElement
        ? activeEl.selectionStart !== activeEl.selectionEnd
        : false;
    const hasCellSelection = tableCellSelection.selectedCells.value.size > 0;

    if (focusInEditable && (hasTextSelection || !hasCellSelection)) {
      // 编辑态复制：仅当输入框内有真实选中文本，或没有任何选中单元格时才走此分支
      // （Ctrl+Click 框选会被 preventDefault 阻止焦点转移，焦点仍残留在原输入框内且无选中文本，
      //   此时若打 edit 标会导致什么都没复制、粘贴时命中剪贴板残留旧内容，故优先单元格复制）
      clipboardHandler.setCopyMode('edit');
    } else if (hasCellSelection) {
      e.preventDefault();
      // 单元格级复制整格内容（携带选中格数，供粘贴端区分多格拆行填充/单格整体替换）
      clipboardHandler.setCopyMode('cell', tableCellSelection.selectedCells.value.size);
      tableCellSelection.copySelectedCells();
    }
  }
  if ((e.key === 'Delete' || e.key === 'Backspace') && tableCellSelection.selectedCells.value.size > 0) {
    const activeEl = document.activeElement;
    if (activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.tagName === 'SELECT')) {
      const inputEl = activeEl as HTMLInputElement | HTMLTextAreaElement;
      if (inputEl.value && inputEl.value.length > 0) return;
    }
    e.preventDefault();
    tableCellSelection.clearSelectedCells();
  }
  if (e.key === 'Escape' && tableCellSelection.selectedCells.value.size > 0) {
    tableCellSelection.selectedCells.value.clear();
    tableCellSelection.selectionAnchor.value = null;
  }
};

const handleBeforeUnload = (e: BeforeUnloadEvent) => {
  if (autoSave.hasUnsavedChanges.value) {
    e.preventDefault();
    e.returnValue = '';
  }
};

// 保存 AI 进度订阅的退订函数，便于组件卸载时移除监听，避免泄漏
let removeAnalysisProgress: (() => void) | undefined;

/**
 * AI 批量分析进度轮询定时器句柄（P2-10）。
 * 原实现挂在 `window.__aiBatchPollTimer` 上：多实例或重复挂载会互相覆盖，
 * 被覆盖的那个句柄再也拿不到，卸载后仍在轮询。改为组件级变量后由 onBeforeUnmount 清理。
 */
let aiBatchPollTimer: number | null = null;

onMounted(async () => {
  try {
    await loadProject();
    await loadStandardDomains();
    await loadAssetTree();
    await loadProgress();
  } finally {
    pageLoading.value = false;
  }
  clipboardHandler.setupGlobalPasteHandler();

  removeAnalysisProgress = window.api?.ai.onAnalysisProgress((data: any) => {
    // 单条分析复用了 ai:progress 通道，但带 scope=single；批量弹窗不要消费它，
    // 否则单行分析等待时的心跳会把批量进度弹窗的状态覆盖掉。
    if (data?.scope === 'single') return;
    if (aiAnalysisRef.value) {
      aiAnalysisRef.value.batchAiProgress.percent = data.percent || 0;
      aiAnalysisRef.value.batchAiProgress.message = data.message || '';
      aiAnalysisRef.value.batchAiProgress.stage = data.stage || '';
      // 弹窗关闭不再由 IPC 进度事件驱动：批量已改为前端分批，单批 done 不代表整体完成。
      // 关闭统一由 useAiAnalysis 在所有批次回填、落库完成后执行，避免弹窗先关、按钮还在转圈的时序脱节。
    }
  });

  const pollProgress = async () => {
    if (!aiAnalysisRef.value?.batchAiProgress?.visible) return;
    try {
      const res = await window.api.ai.getProgress();
      if (res.success && res.data && aiAnalysisRef.value) {
        const current = aiAnalysisRef.value.batchAiProgress;
        // 只补不退：主进程已通过事件实时推送进度，轮询仅作推送丢失时的兜底。
        // 旧写法在 stage 不同时会把轮询读到的旧状态盖回刚推送的新状态，进度条会倒退闪烁。
        if ((res.data.percent || 0) > (current.percent || 0)) {
          current.percent = res.data.percent || 0;
          current.message = res.data.message || '';
          current.stage = res.data.stage || '';
        }
      }
    } catch (e) {
      // 轮询失败若完全静默，用户会误以为"AI 一直在跑"。这里只告警，不打断轮询。
      console.warn('[AI批量分析] 进度轮询失败:', e);
    }
  };
  // 1 秒兜底：正常情况走实时推送，这里只负责把「某次推送丢了」的进度补回来
  const pollTimer = window.setInterval(pollProgress, 1000);
  // 定时器句柄改为组件级变量（P2-10）：挂在 window 上会让多个实例/重复挂载互相覆盖，
  // 前一个定时器再也无法被清理，卸载后仍在轮询
  aiBatchPollTimer = pollTimer;

  autoSave.startPeriodicSave();

  document.addEventListener('keydown', handleKeyDown);
  window.addEventListener('beforeunload', handleBeforeUnload);
});

onBeforeUnmount(() => {
  // cleanup 而非 stopPeriodicSave：前者会先把防抖窗口内的编辑落盘再停定时器，
  // 后者直接丢弃 —— 用户填完立刻切页（或换项目）时那一下编辑就没了
  autoSave.cleanup();
  document.removeEventListener('keydown', handleKeyDown);
  window.removeEventListener('beforeunload', handleBeforeUnload);
  // 组件级定时器句柄（原实现挂在 window.__aiBatchPollTimer 上，多实例会互相覆盖）
  if (aiBatchPollTimer !== null) {
    clearInterval(aiBatchPollTimer);
    aiBatchPollTimer = null;
  }
  // 移除 AI 进度订阅与全局粘贴监听，避免组件卸载后监听器泄漏
  removeAnalysisProgress?.();
  removeAnalysisProgress = undefined;
  clipboardHandler.removeGlobalPasteHandler();
});

// 自适应行高（P2-8）。
// 原实现对全部 .cell-textarea 逐元素「读-写」style.height：每写一次布局就失效，下一个元素的
// 读取又要重新计算 —— 测评表常 100+ 行，敲每个字都会跑一遍强制同步布局。
// 这里改成「写-读-写」三段分离：先统一置 auto，再统一读 scrollHeight，最后统一写回，
// 整轮只触发一次强制布局；目标值与当前值相同则原样恢复，不做无谓写入。
onUpdated(() => {
  const textareas = Array.from(document.querySelectorAll<HTMLTextAreaElement>('.cell-textarea'));
  if (textareas.length === 0) return;

  // 关键：scrollHeight 只在 height 未被写死时才等于「真实内容高度」。
  // 若先读 scrollHeight 再置 auto，读到的是上一轮写死的高度（内容不足时 scrollHeight = clientHeight），
  // 算出的目标值每次都会 +2，行高逐次累加 —— 表现为「每点一下表格就长一点」。
  // 因此必须先统一置 auto，再统一读取，最后统一写回：写-读-写三段分离，整轮只触发一次强制布局。
  const prevHeights = textareas.map((ta) => ta.style.height);
  textareas.forEach((ta) => { ta.style.height = 'auto'; });

  const targets = textareas.map((ta) => `${ta.scrollHeight + 2}px`);

  textareas.forEach((ta, i) => {
    ta.style.height = prevHeights[i] === targets[i] ? prevHeights[i] : targets[i];
  });
});
</script>

<style lang="scss" scoped>
.page-container {
  display: flex;
  flex-direction: column;
  height: calc(100vh - var(--titlebar-height, 40px) - var(--header-height, 52px));
  background: var(--color-bg-page, #F5F6FA);
}

// 项目上下文栏
.project-context-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 36px;
  padding: 0 24px;
  background: var(--color-bg-card);
  border-bottom: 1px solid var(--color-border-default, #E5E7EB);

  .breadcrumb {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;

    .back-btn {
      cursor: pointer;
      color: var(--color-text-tertiary, #9CA3AF);
      transition: color 0.15s;

      &:hover {
        color: var(--color-primary, #1B5FD9);
      }
    }

    .customer-name {
      color: var(--color-text-tertiary, #9CA3AF);
    }

    .current-page {
      color: var(--color-text-primary, #111827);
      font-weight: 500;
    }

    // 行业标识徽章（仅行标项目显示）
    .industry-badge {
      margin-left: 6px;
      padding: 1px 8px;
      border-radius: var(--radius-lg);
      font-size: 11px;
      font-weight: 500;
      line-height: 18px;
      background: rgba(217, 119, 6, 0.12);
      color: #D97706;
      border: 1px solid rgba(217, 119, 6, 0.3);
    }
  }
}

// 阶段指示器
.phase-steps {
  display: flex;
  align-items: center;

  .phase-step {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 3px 8px;
    background: var(--color-border-light, #F0F0F3);
    color: var(--color-text-secondary, #4B5563);
    font-size: 11px;
    cursor: pointer;
    transition: all 0.15s;

    &:first-child {
      border-radius: var(--radius-base) 0 0 6px;
    }

    &:last-child {
      border-radius: 0 6px 6px 0;
    }

    &.active {
      background: var(--color-primary, #1B5FD9);
      color: #fff;
      font-weight: 500;

      .step-num {
        background: rgba(255, 255, 255, 0.25);
        color: #fff;
      }
    }

    &.completed {
      background: var(--color-border-light, #F0F0F3);

      &:hover {
        background: var(--color-bg-hover);
      }
    }

    &:hover:not(.active) {
      background: var(--color-bg-hover);
    }

    .step-num {
      width: 18px;
      height: 18px;
      border-radius: var(--radius-full);
      background: var(--color-border-default, #D1D5DB);
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 11px;
      font-weight: 600;
      color: var(--color-text-secondary, #4B5563);
    }

    .step-text {
      white-space: nowrap;
    }
  }

  .step-connector {
    width: 1px;
    height: 28px;
    background: var(--color-border-light, #F0F0F3);
  }
}

// 顶部工具栏：压缩间距与字号，让 5 步流程 + 7 项统计 + 右侧操作在常见窗口宽度下一行放下，不被挤压
.top-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 40px;
  padding: 0 16px;
  background: var(--color-bg-card);
  border-bottom: 1px solid var(--color-border-default, #E5E7EB);

  .toolbar-left, .toolbar-right {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }

  .save-status-indicator {
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 4px 10px;
    border-radius: var(--radius-base);
    font-size: 12px;
    transition: all 0.3s ease;
    background: var(--color-bg-base, #F9FAFB);
    border: 1px solid transparent;

    &.saving {
      color: #2563EB;
      background: #EFF6FF;
      border-color: #BFDBFE;
    }
    &.saved {
      color: #059669;
      background: #ECFDF5;
      border-color: #A7F3D0;
    }
    &.error {
      color: #DC2626;
      background: #FEF2F2;
      border-color: #FECACA;
    }
    &.unsaved {
      color: #D97706;
      background: #FFFBEB;
      border-color: #FDE68A;
    }

    .save-status-icon svg.spin {
      animation: spin 1s linear infinite;
    }
    .save-status-text {
      font-weight: 500;
    }
    .save-status-time {
      font-size: 11px;
      opacity: 0.7;
      margin-left: 2px;
    }
  }

  .toolbar-center {
    flex: 0 1 auto;
    display: flex;
    justify-content: center;
    min-width: 0;
  }

  .progress-stats {
    display: flex;
    align-items: center;
    gap: 6px;

    .stat-item {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 1px;

      .stat-label {
        font-size: 10px;
        color: var(--color-text-tertiary, #9CA3AF);
        white-space: nowrap;
      }

      .stat-value {
        font-size: 12px;
        font-weight: 600;
        color: var(--color-text-primary, #111827);

        &.completed {
          color: #6B7280;
        }

        &.compliant {
          color: #10B981;
        }

        &.partial {
          color: #F59E0B;
        }

        &.nonCompliant {
          color: #DC2626;
        }

        &.na {
          color: #6B7280;
        }

        &.rate {
          color: var(--color-primary, #1B5FD9);
        }
      }
    }

    .stat-divider {
      width: 1px;
      height: 24px;
      background: var(--color-border-default, #E5E7EB);
    }
  }

  .toolbar-btn {
    display: flex;
    align-items: center;
    gap: 4px;
    height: 32px;
    padding: 0 10px;
    border: 1px solid var(--color-border-default, #E5E7EB);
    border-radius: var(--radius-base);
    background: var(--color-bg-card);
    color: var(--color-text-secondary, #4B5563);
    font-size: 13px;
    cursor: pointer;
    font-family: var(--font-family);

    &.primary {
      border: none;
      background: var(--color-primary, #1B5FD9);
      color: #fff;
      font-weight: 500;

      &:hover {
        background: #1550B8;
      }
    }

    &.danger {
      border: none;
      background: #DC2626;
      color: #fff;
    }
  }
}

// 三栏布局
.three-columns {
  display: flex;
  flex: 1;
  position: relative;
  overflow: hidden;
}

// 左栏
.left-panel {
  width: 180px;
  flex-shrink: 0;
  background: var(--color-bg-card);
  border-right: 1px solid var(--color-border-default, #E5E7EB);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  transition: width 0.2s ease;

  &.collapsed {
    width: 0;
    border-right: none;

    .panel-search,
    .tree-container {
      opacity: 0;
      visibility: hidden;
      transition: opacity 0.1s ease, visibility 0.1s ease;
    }
  }

  .panel-search {
    padding: 12px 12px 8px;
    position: relative;
    flex-shrink: 0;
    transition: opacity 0.1s ease, visibility 0.1s ease;
    min-width: 156px;

    .search-icon {
      position: absolute;
      left: 22px;
      top: 50%;
      transform: translateY(-50%);
      color: var(--color-text-tertiary, #9CA3AF);
    }

    .search-input {
      width: 100%;
      height: 32px;
      padding: 0 10px 0 32px;
      border: 1px solid var(--color-border-default, #E5E7EB);
      border-radius: var(--radius-base);
      font-size: 12px;
      background: var(--color-bg-page, #F5F6FA);
      outline: none;
      box-sizing: border-box;
    }
  }

  .tree-container {
    flex: 1;
    overflow-y: auto;
    padding: 0 6px 12px;
  }

  .tree-group {
    margin-bottom: 2px;
  }

  .tree-parent {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 5px 8px;
    border-radius: var(--radius-sm);
    cursor: pointer;
    font-size: 13px;
    color: var(--color-text-primary, #111827);

    &:hover {
      background: var(--color-bg-page, #F5F6FA);
    }

    &.global-domain {
      padding-left: 22px;

      &.active {
        background: var(--color-primary-light, #EFF6FF);
        color: var(--color-primary, #1B5FD9);
        font-weight: 500;
      }
    }

    .tree-chevron {
      transition: transform 0.15s;
      flex-shrink: 0;

      &.expanded {
        transform: rotate(180deg);
      }
    }

    .tree-icon {
      flex-shrink: 0;
      color: var(--color-text-tertiary, #9CA3AF);
    }

    .tree-label {
      flex: 1;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  }

  .tree-children {
    padding-left: 12px;
  }

  .tree-item {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 5px 8px;
    border-radius: var(--radius-sm);
    cursor: pointer;
    font-size: 12px;
    color: var(--color-text-secondary, #4B5563);

    &:hover {
      background: var(--color-bg-page, #F5F6FA);
    }

    &.active {
      background: var(--color-primary-light, #EFF6FF);
      color: var(--color-primary, #1B5FD9);
      font-weight: 500;
    }

    .item-icon {
      flex-shrink: 0;
      color: var(--color-text-tertiary, #9CA3AF);
    }

    .tree-count {
      font-size: 11px;
      color: var(--color-text-tertiary, #9CA3AF);
      margin-left: auto;

      &.count-complete {
        color: #10B981;
      }
    }
  }
}

// 左面板折叠按钮
.toggle-btn-left {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  width: 20px;
  height: 48px;
  background: var(--color-bg-card);
  border: 1px solid var(--color-border-default, #E5E7EB);
  border-left: none;
  border-radius: 0 4px 4px 0;
  cursor: pointer;
  z-index: 10;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 14px;
  color: var(--color-text-tertiary, #9CA3AF);
  transition: left 0.2s ease, background 0.15s, color 0.15s;

  &:hover {
    background: var(--color-primary-light, #EFF6FF);
    color: var(--color-primary, #1B5FD9);
  }
}

// 中栏
.center-panel {
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--color-bg-card);
  padding: 12px 20px 0;
}

// 标题栏
.section-title-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0;
  border-bottom: none;
  flex-shrink: 0;
  margin-bottom: 8px;

  .section-title {
    font-size: 14px;
    font-weight: 600;
    color: var(--color-text-primary, #111827);
    white-space: nowrap;
  }

  .section-actions {
    display: flex;
    gap: 6px;
  }

  .section-btn {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 6px 12px;
    border: 1px solid var(--color-border-default, #E5E7EB);
    border-radius: var(--radius-xs);
    background: var(--color-bg-card);
    color: var(--color-text-secondary, #4B5563);
    font-size: 12px;
    cursor: pointer;
    height: 30px;

    &:hover {
      background: var(--color-bg-page, #F5F6FA);
    }

    &.primary {
      background: var(--color-primary, #1B5FD9);
      color: #fff;
      border-color: var(--color-primary, #1B5FD9);

      &:hover {
        background: #1550B8;
      }

      &:disabled {
        opacity: 0.5;
        cursor: not-allowed;
      }
    }
  }
}

// 批量文件栏
.batch-screenshot-bar {
  padding: 8px 16px;
  background: var(--color-bg-page, #F5F6FA);
  border-bottom: 1px solid var(--color-border-default, #E5E7EB);
  flex-shrink: 0;

  &.collapsed {
    cursor: pointer;
    text-align: center;
    font-size: 12px;
    color: var(--color-text-tertiary, #9CA3AF);

    &:hover {
      background: var(--color-bg-hover);
    }
  }

  .batch-screenshot-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 8px;
  }

  .batch-screenshot-title {
    font-size: 12px;
    font-weight: 500;
    color: var(--color-text-secondary, #4B5563);
  }

  .batch-screenshot-actions {
    display: flex;
    gap: 4px;
  }

  .mini-btn {
    padding: 2px 8px;
    border: 1px solid var(--color-border-default, #E5E7EB);
    border-radius: var(--radius-sm);
    background: var(--color-bg-card);
    font-size: 11px;
    cursor: pointer;
    color: var(--color-text-tertiary, #9CA3AF);

    &:hover {
      background: var(--color-bg-hover);
    }
  }

  .batch-screenshot-list {
    display: flex;
    gap: 8px;
    overflow-x: auto;
  }

  .batch-screenshot-item {
    position: relative;
    flex-shrink: 0;
    width: 60px;
    text-align: center;

    .batch-thumb {
      width: 60px;
      height: 60px;
      object-fit: cover;
      border-radius: var(--radius-sm);
      border: 1px solid var(--color-border-default, #E5E7EB);
    }

    .batch-file-icon {
      width: 60px;
      height: 60px;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      border: 1px solid var(--color-border-default, #E5E7EB);
      border-radius: var(--radius-sm);
      background: var(--color-bg-card);
    }

    .batch-file-ext {
      font-size: 11px;
      font-weight: 600;
      color: var(--color-text-tertiary, #9CA3AF);
      margin-top: 2px;
    }

    .batch-screenshot-del {
      position: absolute;
      top: -4px;
      right: -4px;
      width: 16px;
      height: 16px;
      border-radius: 50%;
      background: #DC2626;
      color: #fff;
      border: none;
      cursor: pointer;
      font-size: 11px;
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .batch-screenshot-name {
      display: block;
      font-size: 11px;
      color: var(--color-text-tertiary, #9CA3AF);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      margin-top: 2px;
    }
  }
}

// 表格容器
.table-container {
  flex: 1;
  overflow: auto;
  padding: 0;
  border: 1px solid var(--color-border-base, #D1D5DB);
  background: var(--color-bg-card);

  .empty-cell {
    padding: 48px 0;
    text-align: center;
  }
}

// Excel表格
.excel-table {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
  /* colgroup 六列合计 1304px。此前 min-width 1200px 会让 fixed 布局把各列等比压窄，
     操作列更被压到不足 50px，28px 的按钮放不下。对齐到列宽总和。 */
  min-width: 1304px;
  font-size: 13px;

  th {
    background: #F5F6FA;
    font-weight: 600;
    font-size: 13px;
    color: #111827;
    padding: 10px 12px;
    text-align: left;
    position: sticky;
    top: 0;
    z-index: 5;
    border: 1px solid #E5E7EB;
    border-bottom: 2px solid #D1D5DB;
    white-space: nowrap;
  }

  td {
    border: 1px solid #E5E7EB;
    padding: 10px 12px;
    vertical-align: top;
  }

  .cell-conclusion,
  .cell-compliance,
  .cell-evidence {
    cursor: pointer;
  }

  tbody tr {
    &:hover {
      background: #F0F5FF;
    }

    &.active {
      background: var(--color-primary-light, #EFF6FF);
    }

    &.extension-divider {
      td {
        border-top: 2px solid var(--color-primary, #1B5FD9);
      }
    }
  }

  .cell-control,
  .cell-requirement {
    cursor: default;
  }

  .cell-control {
    padding: 10px 12px;
    font-weight: 500;
    color: #111827;
    background: var(--color-bg-page, #F5F6FA);
    vertical-align: middle;
    text-align: center;
    font-size: 12px;
  }

  .cell-requirement {
    padding: 10px 12px;
    color: #4B5563;
    font-size: 12px;
    line-height: 1.5;
    background: #F5F6FA;
  }

  .cell-compliance {
    text-align: center;
    vertical-align: middle;
    padding: 10px 12px;
  }

  .cell-conclusion,
  .cell-evidence {
    padding: 0;
  }

  .cell-conclusion,
  .cell-compliance,
  .cell-evidence {
    &.selected {
      outline: 1.5px solid rgba(27, 95, 217, 0.35);
      outline-offset: -1.5px;
    }

    &.selection-anchor {
      outline: 1.5px solid rgba(245, 158, 11, 0.5);
      outline-offset: -1.5px;
    }
  }

  .cell-textarea {
    width: 100%;
    min-height: 60px;
    padding: 10px 12px;
    border: none;
    outline: none;
    resize: none;
    font-size: 12px;
    line-height: 1.5;
    background: transparent;
    font-family: inherit;
    display: block;

    &.mono {
      font-family: var(--font-family-mono, monospace);
      font-size: 11px;
    }

    &.cell-selected {
      background: transparent;
    }
  }

  .compliance-select {
    width: auto;
    min-width: 80px;
    padding: 3px 10px;
    border: none;
    outline: none;
    font-size: 12px;
    background: transparent;
    cursor: pointer;
    text-align: center;
    border-radius: var(--radius-xs);
    appearance: none;
    display: block;
    margin: 0 auto;

    &.conform {
      color: #fff;
      background: #16A34A;
      font-weight: 500;
    }

    &.partial {
      color: #fff;
      background: #F59E0B;
      font-weight: 500;
    }

    &.nonconform {
      color: #fff;
      background: #DC2626;
      font-weight: 500;
    }

    &.na {
      color: #fff;
      background: #6B7280;
      font-weight: 500;
    }
  }

  .cell-actions {
    padding: 10px 12px;
    text-align: center;
    vertical-align: middle;
  }

  .action-btn {
    width: 28px;
    height: 28px;
    border: 1px solid var(--color-border-default, #E5E7EB);
    border-radius: var(--radius-xs);
    background: var(--color-bg-card);
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--color-primary, #1B5FD9);
    vertical-align: middle;

    &:hover {
      background: var(--color-bg-page, #F5F6FA);
    }

    &.ai {
      &:hover {
        background: var(--color-primary-light, #EFF6FF);
        color: var(--color-primary, #1B5FD9);
      }
    }
  }
}

// 底部栏
.table-footer {
  padding: 6px 0;
  flex-shrink: 0;

  .row-count {
    font-size: 12px;
    color: var(--color-text-tertiary, #9CA3AF);
  }
}

// 右面板折叠按钮
.toggle-btn-right {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  width: 20px;
  height: 48px;
  background: var(--color-bg-card);
  border: 1px solid var(--color-border-default, #E5E7EB);
  border-right: none;
  border-radius: var(--radius-sm) 0 0 4px;
  cursor: pointer;
  z-index: 10;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 14px;
  color: var(--color-text-tertiary, #9CA3AF);
  transition: right 0.2s ease, background 0.15s, color 0.15s;

  &:hover {
    background: var(--color-primary-light, #EFF6FF);
    color: var(--color-primary, #1B5FD9);
  }
}

// 动画
@keyframes spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}

// 深色主题覆盖
:root.dark {
  .save-status-indicator {
    &.saving {
      color: #60A5FA;
      background: rgba(59, 130, 246, 0.15);
      border-color: rgba(59, 130, 246, 0.3);
    }
    &.saved {
      color: #34D399;
      background: rgba(24, 169, 87, 0.15);
      border-color: rgba(24, 169, 87, 0.3);
    }
    &.error {
      color: #F87171;
      background: rgba(229, 57, 53, 0.15);
      border-color: rgba(229, 57, 53, 0.3);
    }
    &.unsaved {
      color: #FBBF24;
      background: rgba(212, 136, 6, 0.15);
      border-color: rgba(212, 136, 6, 0.3);
    }
  }

  .stat-value {
    &.completed {
      color: var(--color-text-tertiary);
    }
    &.compliant {
      color: #34D399;
    }
    &.partial {
      color: #FBBF24;
    }
    &.nonCompliant {
      color: #F87171;
    }
    &.na {
      color: #9CA3AF;
    }
  }

  .toolbar-btn {
    &.primary {
      &:hover {
        background: var(--color-primary-hover);
      }
    }
    &.danger {
      background: var(--color-danger);
    }
  }

  .section-btn {
    &.primary {
      &:hover {
        background: var(--color-primary-hover);
      }
    }
  }

  .table-container {
    border-color: var(--color-border-base);
  }

  .excel-table {
    th {
      background: var(--color-bg-hover);
      color: var(--color-text-primary);
      border-color: var(--color-border-base);
      border-bottom-color: var(--color-border-base);
    }

    td {
      border-color: var(--color-border-base);
    }

    // 上面 td 的 border-color 简写特异性更高（:root.dark 前缀多出一个类），
    // 会把扩展项分隔线的 border-top-color 一并覆盖成普通网格线色，
    // 导致深色下分隔线只剩宽度没有颜色 —— 这里显式恢复主题色。
    tbody tr.extension-divider td {
      border-top-color: var(--color-primary);
    }

    tbody tr:hover {
      background: var(--color-bg-hover);
    }

    .cell-control {
      color: var(--color-text-primary);
      background: var(--color-bg-page);
    }

    .cell-requirement {
      color: var(--color-text-secondary);
      background: var(--color-bg-page);
    }

    .compliance-select {
      color-scheme: dark;

      &.conform {
        color: #fff;
        background: #16A34A;
      }
      &.partial {
        color: #fff;
        background: #F59E0B;
      }
      &.nonconform {
        color: #fff;
        background: #DC2626;
      }
      &.na {
        color: #fff;
        background: #6B7280;
      }

      option {
        background: var(--color-bg-card);
        color: var(--color-text-primary);
      }
    }

    .cell-conclusion,
    .cell-compliance,
    .cell-evidence {
      &.selected {
        outline-color: rgba(96, 165, 250, 0.6);
      }

      &.selection-anchor {
        outline-color: rgba(251, 191, 36, 0.7);
      }
    }
  }

  .toggle-fold-btn {
    &:hover {
      background: var(--color-primary-hover);
    }
  }
}
</style>

