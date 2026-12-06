<template>
  <div class="page-container">
    <div class="page-header">
      <div class="page-header-title">系统设置</div>
      <div class="page-header-desc">配置系统参数与偏好设置</div>
    </div>

    <div class="settings-tabs">
      <button
        v-for="tab in tabs"
        :key="tab.key"
        class="tab-btn"
        :class="{ active: activeTab === tab.key }"
        @click="activeTab = tab.key"
      >
        {{ tab.label }}
      </button>
    </div>

    <!-- 常规设置 -->
    <template v-if="activeTab === 'settings'">
      <el-row :gutter="16">
        <el-col :span="12">
          <div class="card p-md">
            <div class="settings-section-title">外观设置</div>
            
            <div class="settings-item">
              <div class="settings-item-info">
                <div class="settings-item-name">主题模式</div>
                <div class="settings-item-desc">选择浅色或深色主题</div>
              </div>
              <el-radio-group v-model="themeMode" @change="handleThemeChange">
                <el-radio-button value="light">浅色</el-radio-button>
                <el-radio-button value="dark">深色</el-radio-button>
                <el-radio-button value="auto">跟随系统</el-radio-button>
              </el-radio-group>
            </div>

            <div class="settings-item">
              <div class="settings-item-info">
                <div class="settings-item-name">主题色</div>
                <div class="settings-item-desc">设置主色调</div>
              </div>
              <el-color-picker v-model="primaryColor" @change="handlePrimaryColorChange" show-alpha />
            </div>
          </div>

          <div class="card p-md mt-md">
            <div class="settings-section-title">数据管理</div>
            
            <div class="settings-item">
              <div class="settings-item-info">
                <div class="settings-item-name">数据备份</div>
                <div class="settings-item-desc">将所有数据导出为备份文件</div>
              </div>
              <el-button type="primary" :icon="Download" @click="handleBackup">
                立即备份
              </el-button>
            </div>

            <div class="settings-item">
              <div class="settings-item-info">
                <div class="settings-item-name">数据恢复</div>
                <div class="settings-item-desc">从备份文件恢复数据（将覆盖现有数据）</div>
              </div>
              <el-button type="warning" :icon="Upload" @click="handleRestore">
                恢复数据
              </el-button>
            </div>

            <div class="settings-item">
              <div class="settings-item-info">
                <div class="settings-item-name">数据存储位置</div>
                <div class="settings-item-desc">数据库文件所在目录</div>
              </div>
              <div class="data-path-actions">
                <el-button text type="primary" @click="handleOpenDataFolder" class="path-display-btn">
                  {{ dataPath || '加载中...' }}
                </el-button>
                <el-button size="small" type="warning" @click="handleChangeDataPath">
                  更改
                </el-button>
              </div>
            </div>
          </div>
        </el-col>

        <el-col :span="12">
          <div class="card p-md">
            <div class="settings-section-title">系统信息</div>
            
            <div class="info-list">
              <div class="info-item">
                <span class="info-label">应用版本</span>
                <span class="info-value">
                  {{ systemInfo.appVersion || '-' }}
                  <el-button
                    text
                    type="primary"
                    size="small"
                    :loading="updateStatus.status === 'checking'"
                    @click="handleCheckUpdate"
                    style="margin-left: 8px"
                  >
                    检查更新
                  </el-button>
                </span>
              </div>
              <div class="info-item">
                <span class="info-label">更新状态</span>
                <span class="info-value">
                  <template v-if="updateStatus.status === 'idle'">未检查</template>
                  <template v-else-if="updateStatus.status === 'checking'">正在检查...</template>
                  <template v-else-if="updateStatus.status === 'notavailable'">
                    <el-tag type="success" size="small">已是最新版本</el-tag>
                  </template>
                  <template v-else-if="updateStatus.status === 'available'">
                    <el-tag type="warning" size="small">
                      发现新版本 v{{ updateStatus.version }}
                    </el-tag>
                    <el-button
                      type="primary"
                      size="small"
                      @click="handleDownloadUpdate"
                      style="margin-left: 8px"
                    >
                      立即更新
                    </el-button>
                  </template>
                  <template v-else-if="updateStatus.status === 'downloading'">
                    <el-progress
                      :percentage="updateStatus.downloadProgress || 0"
                      :stroke-width="6"
                      style="width: 120px"
                    />
                  </template>
                  <template v-else-if="updateStatus.status === 'downloaded'">
                    <el-tag type="success" size="small">下载完成</el-tag>
                    <el-button
                      type="primary"
                      size="small"
                      @click="handleInstallUpdate"
                      style="margin-left: 8px"
                    >
                      立即安装
                    </el-button>
                  </template>
                  <template v-else-if="updateStatus.status === 'error'">
                    <el-tag type="danger" size="small">{{ updateStatus.error }}</el-tag>
                  </template>
                </span>
              </div>
              <div class="info-item">
                <span class="info-label">Electron 版本</span>
                <span class="info-value">{{ systemInfo.electronVersion || '-' }}</span>
              </div>
              <div class="info-item">
                <span class="info-label">Node.js 版本</span>
                <span class="info-value">{{ systemInfo.nodeVersion || '-' }}</span>
              </div>
              <div class="info-item">
                <span class="info-label">运行平台</span>
                <span class="info-value">{{ systemInfo.platform || '-' }}</span>
              </div>
            </div>
          </div>

          <div class="card p-md mt-md">
            <div class="settings-section-title">关于</div>
            <div class="about-content">
              <p>
                <strong>JSecProbe</strong>
              </p>
              <p>
                本系统以《GB/T 22239-2019 信息安全技术 网络安全等级保护基本要求》等国家标准为基础，
                支持电力/金融等行业扩展标准的动态接入，用于辅助测评人员完成等级保护现场测评工作。
              </p>
              <p class="about-tip">
                <el-icon><InfoFilled /></el-icon>
                测评过程中请严格遵守相关法律法规和保密规定。
              </p>
            </div>
          </div>
        </el-col>
      </el-row>
    </template>

    <!-- 用户管理 -->
    <template v-if="activeTab === 'users'">
      <div class="card p-md">
        <div class="toolbar">
          <div class="toolbar-left">
            <div class="settings-section-title" style="margin-bottom: 0">用户列表</div>
          </div>
          <div class="toolbar-right">
            <el-button type="primary" :icon="Plus" @click="handleNewUser">
              新增用户
            </el-button>
          </div>
        </div>

        <el-table :data="userList" v-loading="userLoading" stripe>
          <el-table-column prop="username" label="用户名" width="140" />
          <el-table-column prop="realName" label="姓名" width="120" />
          <el-table-column prop="email" label="邮箱" min-width="180" />
          <el-table-column prop="phone" label="电话" width="140" />
          <el-table-column prop="role" label="角色" width="100">
            <template #default="{ row }">
              <el-tag :type="row.role === 'admin' ? 'danger' : 'primary'" size="small">
                {{ row.role === 'admin' ? '管理员' : '测评师' }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column prop="isActive" label="状态" width="80">
            <template #default="{ row }">
              <el-tag :type="row.isActive ? 'success' : 'info'" size="small">
                {{ row.isActive ? '启用' : '禁用' }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column prop="lastLoginAt" label="最后登录" width="160">
            <template #default="{ row }">
              {{ row.lastLoginAt ? new Date(row.lastLoginAt).toLocaleString('zh-CN') : '-' }}
            </template>
          </el-table-column>
          <el-table-column label="操作" width="180" fixed="right">
            <template #default="{ row }">
              <el-button type="primary" link size="small" @click="handleEditUser(row)">
                编辑
              </el-button>
              <el-button
                :type="row.isActive ? 'warning' : 'success'"
                link
                size="small"
                @click="handleToggleUser(row)"
              >
                {{ row.isActive ? '禁用' : '启用' }}
              </el-button>
              <el-button
                v-if="row.role !== 'admin'"
                type="danger"
                link
                size="small"
                @click="handleDeleteUser(row)"
              >
                删除
              </el-button>
            </template>
          </el-table-column>
        </el-table>
      </div>

      <el-dialog v-model="showUserDialog" :title="editingUser ? '编辑用户' : '新增用户'" width="460px" destroy-on-close>
        <el-form :model="userForm" label-width="90px">
          <el-form-item label="用户名" required>
            <el-input v-model="userForm.username" placeholder="请输入用户名" :disabled="!!editingUser" />
          </el-form-item>
          <el-form-item label="密码" :required="!editingUser">
            <el-input v-model="userForm.password" type="password" show-password :placeholder="editingUser ? '留空则不修改' : '请输入密码'" />
          </el-form-item>
          <el-form-item label="姓名" required>
            <el-input v-model="userForm.realName" placeholder="请输入真实姓名" />
          </el-form-item>
          <el-form-item label="邮箱">
            <el-input v-model="userForm.email" placeholder="请输入邮箱" />
          </el-form-item>
          <el-form-item label="电话">
            <el-input v-model="userForm.phone" placeholder="请输入电话" />
          </el-form-item>
          <el-form-item label="角色">
            <el-select v-model="userForm.role" style="width: 100%">
              <el-option label="管理员" value="admin" />
              <el-option label="测评师" value="assessor" />
            </el-select>
          </el-form-item>
        </el-form>
        <template #footer>
          <el-button @click="showUserDialog = false">取消</el-button>
          <el-button type="primary" @click="handleSaveUser" :loading="userSaving">保存</el-button>
        </template>
      </el-dialog>
    </template>

    <!-- 操作日志 -->
    <template v-if="activeTab === 'logs'">
      <div class="card p-md">
        <div class="toolbar">
          <div class="toolbar-left">
            <div class="settings-section-title" style="margin-bottom: 0">操作日志</div>
          </div>
          <div class="toolbar-right">
            <el-select v-model="logModule" style="width: 140px" placeholder="模块筛选" clearable @change="handleLogFilterChange">
              <el-option v-for="m in logModules" :key="m.value" :label="m.label" :value="m.value" />
            </el-select>
            <el-select v-model="logAction" style="width: 120px" placeholder="操作筛选" clearable @change="handleLogFilterChange">
              <el-option v-for="a in logActions" :key="a.value" :label="a.label" :value="a.value" />
            </el-select>
            <el-button :icon="Refresh" @click="loadLogs">刷新</el-button>
          </div>
        </div>

        <el-table :data="logList" v-loading="logLoading" stripe>
          <el-table-column prop="createdAt" label="时间" width="160">
            <template #default="{ row }">
              {{ new Date(row.createdAt).toLocaleString('zh-CN') }}
            </template>
          </el-table-column>
          <el-table-column prop="username" label="用户" width="100" />
          <el-table-column prop="module" label="模块" width="100" />
          <el-table-column prop="action" label="操作" width="100" />
          <el-table-column prop="targetName" label="目标" width="150" />
          <el-table-column prop="description" label="描述" min-width="200" show-overflow-tooltip />
        </el-table>

        <div class="pagination-wrapper">
          <span class="total-text">共 {{ logTotal }} 条</span>
          <el-pagination
            v-model:current-page="logPage"
            :total="logTotal"
            size="small"
            :page-size="30"
            layout="prev, pager, next"
            @current-change="loadLogs"
          />
        </div>
      </div>
    </template>

    <!-- 标准库管理（v-show：切 tab 不卸载，保留对照/合规分析状态，与拆分前行为一致） -->
    <StandardsTab v-show="activeTab === 'standards'" />

    <!-- 内置 / 自定义外链管理 -->
    <ExternalLinksTab v-show="activeTab === 'links'" />

    <!-- 测评点知识库（指导书导入，L8：v-if 避免非管理员挂载时拉 stats） -->
    <CheckpointsTab v-if="activeTab === 'checkpoints' && isAdmin" />

    <!-- 系统维护（方案 §九.496 可选：孤儿截图清理 + 其它） -->
    <template v-if="activeTab === 'maintenance'">
      <div class="card p-md" style="margin-bottom: 16px">
        <div class="toolbar" style="margin-bottom: 16px">
          <div class="toolbar-left">
            <div class="settings-section-title" style="margin-bottom: 0">孤儿截图 & 证据清理</div>
          </div>
          <div class="toolbar-right">
            <el-button :icon="Refresh" @click="runScreenshotCleanup(true)" :loading="screenshotCleanup.loading">
              扫描预览（dryRun）
            </el-button>
            <el-button
              type="danger"
              :disabled="!screenshotCleanup.result || !screenshotCleanup.result.orphanCount"
              :loading="screenshotCleanup.deleting"
              @click="confirmRunScreenshotDelete"
            >
              执行清理（永久删除，不可恢复）
            </el-button>
          </div>
        </div>
        <p class="muted" style="margin: 0 0 16px 0">
          扫描数据目录下 <code>screenshots/</code> 与 <code>evidence/</code> 目录，识别<strong>不被任何测评记录 screenshotPaths 引用</strong>的孤儿文件（含 screenshots/temp 下超过 24 小时的过期临时文件），可预览后再执行删除，确保不丢数据。
        </p>
        <div v-if="screenshotCleanup.loading" class="muted">正在扫描并计算引用，请稍候...</div>
        <el-row v-else-if="screenshotCleanup.result" :gutter="12" style="margin-bottom: 12px">
          <el-col :span="6">
            <el-card shadow="hover">
              <div class="overview-label">扫描文件总数</div>
              <div class="overview-value">{{ screenshotCleanup.result.totalScanned }}</div>
            </el-card>
          </el-col>
          <el-col :span="6">
            <el-card shadow="hover">
              <div class="overview-label">已被引用</div>
              <div class="overview-value" style="color:#67c23a">{{ screenshotCleanup.result.totalReferenced }}</div>
            </el-card>
          </el-col>
          <el-col :span="6">
            <el-card shadow="hover">
              <div class="overview-label">孤儿文件数量</div>
              <div class="overview-value" style="color:#e6a23c">{{ screenshotCleanup.result.orphanCount }}</div>
            </el-card>
          </el-col>
          <el-col :span="6">
            <el-card shadow="hover">
              <div class="overview-label">可释放空间</div>
              <div class="overview-value" style="color:#f56c6c">{{ formatBytes(screenshotCleanup.result.orphanSizeBytes) }}</div>
            </el-card>
          </el-col>
        </el-row>
        <div v-if="screenshotCleanup.result" style="color:#606266;font-size:13px;margin-bottom:12px">
          扫描目录：<code style="margin-right:8px">{{ screenshotCleanup.result.scannedDirs.join('；') }}</code>
          <span v-if="screenshotCleanup.result.tempCleanupCount"> · 过期 temp 文件 <b>{{ screenshotCleanup.result.tempCleanupCount }}</b> 个</span>
          <span v-if="screenshotCleanup.result.emptyDirsRemoved"> · 已清空目录 <b>{{ screenshotCleanup.result.emptyDirsRemoved }}</b> 个</span>
          <span v-if="screenshotCleanup.result.deleted && screenshotCleanup.result.deleted.length"> · 已删除 <b>{{ screenshotCleanup.result.deleted.length }}</b>，失败 <b>{{ screenshotCleanup.result.failed?.length || 0 }}</b></span>
        </div>
        <el-table
          v-if="screenshotCleanup.result && screenshotCleanup.result.orphans && screenshotCleanup.result.orphans.length"
          :data="screenshotCleanup.result.orphans"
          stripe
          size="small"
          max-height="50vh"
        >
          <el-table-column label="序号" type="index" width="60" align="center" />
          <el-table-column label="文件路径" min-width="420" show-overflow-tooltip>
            <template #default="{ row }">{{ row.absPath }}</template>
          </el-table-column>
          <el-table-column label="大小" width="110" align="right">
            <template #default="{ row }">{{ formatBytes(row.size) }}</template>
          </el-table-column>
          <el-table-column label="修改时间" width="180" align="center">
            <template #default="{ row }">{{ formatDate(row.mtime) }}</template>
          </el-table-column>
        </el-table>
        <el-empty v-else-if="screenshotCleanup.result && !screenshotCleanup.result.orphanCount" description="没有发现任何孤儿截图，您的数据目录很干净 ✅" style="padding: 40px 0" />
      </div>
    </template>

    <el-dialog
      v-model="showRestoreDialog"
      title="数据恢复"
      width="420px"
      :close-on-click-modal="false"
      @close="clearAllProjects"
    >
      <div class="restore-dialog-content">
        <div v-if="backupPreview" class="backup-preview-section">
          <div class="preview-time">备份时间: {{ formatBackupTime(backupPreview.manifest?.timestamp) }}</div>
          <div class="preview-summary">
            包含 {{ backupPreview.projects?.length || 0 }} 个项目，{{ backupPreview.totalRecords || 0 }} 条测评记录
          </div>
        </div>

        <div class="restore-mode-section">
          <el-radio-group v-model="restoreMode">
            <el-radio value="incremental">
              <span class="mode-name">增量恢复</span>
              <span class="mode-tag recommended">推荐</span>
            </el-radio>
            <el-radio value="full">
              <span class="mode-name">完全恢复</span>
              <span class="mode-tag dangerous">危险</span>
            </el-radio>
          </el-radio-group>
        </div>

        <div v-if="backupPreview?.projects?.length" class="project-selection">
          <div class="selection-title">选择项目:</div>
          <el-checkbox-group v-model="selectedProjectIds" class="project-checkboxes">
            <el-checkbox
              v-for="project in backupPreview.projects"
              :key="project.id"
              :label="project.id"
              :disabled="restoreMode === 'full'"
            >
              <span class="project-name">{{ project.name }}</span>
              <span class="project-level">({{ project.level }}级)</span>
              <span class="project-count">{{ project.recordCount }}条记录</span>
            </el-checkbox>
          </el-checkbox-group>
        </div>
      </div>

      <template #footer>
        <el-button @click="showRestoreDialog = false; clearAllProjects()">取消</el-button>
        <el-button
          type="primary"
          :disabled="restoreMode === 'incremental' && selectedProjectIds.length === 0"
          @click="confirmRestore"
        >
          确认恢复
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, onMounted, onUnmounted, watch, computed } from 'vue';
import { ElMessage, ElMessageBox, ElNotification } from 'element-plus';
import DOMPurify from 'dompurify';
import { formatDateTime } from '@/utils/format';
import { Download, Upload, InfoFilled, Plus, Refresh } from '@element-plus/icons-vue';
import { useUserStore } from '@/stores/user';
import { applyPrimaryColor, getSavedPrimaryColor, clearPrimaryColor, reapplyPrimaryColor, DEFAULT_PRIMARY_COLOR } from '@/utils/theme';
import type { UpdateStatus } from '../../../shared/types';
import StandardsTab from './components/StandardsTab.vue';
import ExternalLinksTab from './components/ExternalLinksTab.vue';
import CheckpointsTab from './components/CheckpointsTab.vue';

const allTabs = [
  { key: 'settings', label: '常规设置' },
  { key: 'users', label: '用户管理', adminOnly: true },
  { key: 'logs', label: '操作日志' },
  { key: 'standards', label: '标准库管理' },
  { key: 'links', label: '外链管理' },
  { key: 'checkpoints', label: '测评点知识库', adminOnly: true },
  { key: 'maintenance', label: '系统维护' },
];
const activeTab = ref('settings');

// 用户管理为管理员专属能力（后端 user:* 通道已强制 admin 角色）
const userStore = useUserStore();
const isAdmin = computed(() => userStore.user?.role === 'admin');
const tabs = computed(() => allTabs.filter(t => !t.adminOnly || isAdmin.value));

// 防止停留在无权限的标签页（如会话中角色被降权）
watch(isAdmin, (admin) => {
  // L8：测评点知识库同为 adminOnly，降权时也要退出
  if (!admin && (activeTab.value === 'users' || activeTab.value === 'checkpoints')) {
    activeTab.value = 'settings';
  }
}, { immediate: true });

const themeMode = ref('light');
const primaryColor = ref(DEFAULT_PRIMARY_COLOR);
const dataPath = ref('');
const systemInfo = reactive({
  appVersion: '',
  electronVersion: '',
  nodeVersion: '',
  platform: '',
  dataPath: '',
});

// User management
const userList = ref<any[]>([]);
const userLoading = ref(false);
const userSaving = ref(false);
const showUserDialog = ref(false);
const editingUser = ref<any>(null);
const userForm = reactive({
  username: '',
  password: '',
  realName: '',
  email: '',
  phone: '',
  role: 'assessor',
});

// Log management
const logList = ref<any[]>([]);
const logLoading = ref(false);
const logTotal = ref(0);
const logPage = ref(1);
const logModule = ref('');
const logAction = ref('');
const logModules = [
  { value: 'project', label: '项目管理' },
  { value: 'asset', label: '资产管理' },
  { value: 'assessment', label: '现场核查' },
  { value: 'issue', label: '问题管理' },
  { value: 'knowledge', label: '知识库' },
  { value: 'auth', label: '认证管理' },
  { value: 'system', label: '系统管理' },
];
const logActions = [
  { value: 'create', label: '创建' },
  { value: 'update', label: '更新' },
  { value: 'delete', label: '删除' },
  { value: 'login', label: '登录' },
  { value: 'logout', label: '登出' },
  { value: 'export', label: '导出' },
  { value: 'import', label: '导入' },
  { value: 'backup', label: '备份' },
  { value: 'restore', label: '恢复' },
];

function handleThemeChange(val: string) {
  localStorage.setItem('themeMode', val);
  applyTheme(val);
  ElMessage.success('主题设置已保存');
}

function handlePrimaryColorChange(val: string | null) {
  if (val) {
    const applied = applyPrimaryColor(val);
    if (!applied) {
      ElMessage.error('无法识别的颜色值');
      return;
    }
    localStorage.setItem('primaryColor', val);
    ElMessage.success('主题色已更新');
  } else {
    clearPrimaryColor();
    primaryColor.value = DEFAULT_PRIMARY_COLOR;
    ElMessage.success('主题色已恢复默认');
  }
}

function applyTheme(mode: string) {
  const html = document.documentElement;
  if (mode === 'dark') {
    html.classList.add('dark');
    html.setAttribute('data-theme', 'dark');
  } else if (mode === 'light') {
    html.classList.remove('dark');
    html.setAttribute('data-theme', 'light');
  } else {
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    if (prefersDark) {
      html.classList.add('dark');
      html.setAttribute('data-theme', 'dark');
    } else {
      html.classList.remove('dark');
      html.setAttribute('data-theme', 'light');
    }
  }
  // 自定义主题色的 light-* 派生色按当前深浅模式计算，主题切换后必须重算覆盖内联值
  reapplyPrimaryColor();
}

const backupPreview = ref<any>(null);
const showRestoreDialog = ref(false);
const selectedBackupPath = ref('');
const restoreMode = ref<'full' | 'incremental'>('full');
const selectedProjectIds = ref<string[]>([]);
/** 加密备份的解密口令（仅在恢复该备份期间存在于内存，不落盘） */
const restorePassword = ref('');

async function handleBackup() {
  try {
    const now = new Date();
    const defaultFileName = `JSecProbe_backup_${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}_${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}.zip`;
    
    const saveRes = await window.api.system.saveFile(defaultFileName, [
      { name: '备份文件', extensions: ['zip'] },
    ]);
    
    if (!saveRes.success || !saveRes.data) {
      return;
    }

    // 备份内含账号密码哈希、AI API Key、设备连接凭据。默认不加密以保持兼容，
    // 但明确询问一次——备份外发（迁移到另一台机器）时这等于全量凭据泄露。
    let password: string | undefined;
    try {
      const { value } = await ElMessageBox.prompt(
        '备份文件包含账号密码哈希、AI API Key 与设备连接凭据。若备份需要拷出本机，强烈建议设置密码（请妥善保管，丢失后无法恢复）。留空表示不加密。',
        '备份加密（可选）',
        {
          confirmButtonText: '开始备份',
          cancelButtonText: '取消',
          inputType: 'password',
          inputPlaceholder: '留空表示不加密',
          inputValidator: (v: string) =>
            !v || v.length >= 8 ? true : '密码至少需要 8 位',
        },
      );
      password = value && value.length >= 8 ? value : undefined;
    } catch {
      return; // 用户取消
    }
    
    const backupRes = await window.api.system.backupData(saveRes.data, password);
    if (backupRes.success && backupRes.data) {
      ElMessage.success(
        password
          ? `备份成功（已加密），文件已保存至: ${backupRes.data}`
          : `备份成功，文件已保存至: ${backupRes.data}`,
      );
    } else {
      ElMessage.error(backupRes.error?.message || '备份失败');
    }
  } catch (err: any) {
    ElMessage.error(err.message || '备份失败');
  }
}

async function handleRestore() {
  try {
    const fileRes = await window.api.system.selectFile([
      { name: '备份文件', extensions: ['zip', 'db', 'sqlite', 'sqlite3'] },
    ]);
    
    if (!fileRes.success || !fileRes.data) {
      return;
    }
    
    const filePath = String(fileRes.data);
    selectedBackupPath.value = filePath;
    backupPreview.value = null;
    selectedProjectIds.value = [];
    restoreMode.value = 'full';
    restorePassword.value = '';

    if (filePath.endsWith('.zip')) {
      // 加密备份必须先拿到口令才能预览/恢复
      const encRes = await window.api.system.isBackupEncrypted(filePath);
      if (encRes.success && encRes.data) {
        try {
          const { value } = await ElMessageBox.prompt(
            '该备份已加密，请输入备份密码。',
            '需要备份密码',
            {
              confirmButtonText: '确定',
              cancelButtonText: '取消',
              inputType: 'password',
              inputPlaceholder: '备份密码',
              inputValidator: (v: string) => (v && v.length > 0 ? true : '请输入备份密码'),
            },
          );
          restorePassword.value = value || '';
        } catch {
          return;
        }
      }

      const previewRes = await window.api.system.previewBackup(filePath, restorePassword.value || undefined);
      if (previewRes.success && previewRes.data) {
        backupPreview.value = previewRes.data;
      } else {
        ElMessage.error(previewRes.error?.message || '无法预览备份文件');
        return;
      }
    }
    
    showRestoreDialog.value = true;
  } catch {
    // User cancelled
  }
}

function formatBackupTime(timestamp?: string): string {
  if (!timestamp) return '未知';
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

watch(restoreMode, (newMode) => {
  if (!backupPreview.value?.projects) return;
  
  if (newMode === 'full') {
    selectedProjectIds.value = backupPreview.value.projects.map((p: any) => p.id);
  } else if (newMode === 'incremental' && selectedProjectIds.value.length === 0) {
    selectedProjectIds.value = backupPreview.value.projects.length > 0 
      ? [backupPreview.value.projects[0].id] 
      : [];
  }
});

async function confirmRestore() {
  try {
    const confirmMessage = restoreMode.value === 'full' 
      ? '完整恢复将覆盖当前所有数据，此操作不可撤销，确定继续吗？'
      : '增量恢复将合并备份中的项目数据，确定继续吗？';
    
    await ElMessageBox.confirm(confirmMessage, '确认恢复', {
      type: 'warning',
      confirmButtonText: '确定恢复',
      cancelButtonText: '取消',
    });
    
    const options: { incremental: boolean; projectIds?: string[]; password?: string } = {
      incremental: restoreMode.value === 'incremental',
    };
    if (restoreMode.value === 'incremental') {
      options.projectIds = selectedProjectIds.value.length > 0
        ? JSON.parse(JSON.stringify(selectedProjectIds.value))
        : undefined;
    }
    if (restorePassword.value) {
      options.password = restorePassword.value;
    }
    
    const backupPath = String(selectedBackupPath.value);
    
    const restoreRes = await window.api.system.restoreData(backupPath, options);
    if (restoreRes.success) {
      showRestoreDialog.value = false;
      ElMessage.success('恢复成功，应用即将重启...');
    } else {
      ElMessage.error(restoreRes.error?.message || '恢复失败');
    }
  } catch (err: any) {
    if (err !== 'cancel' && err?.message !== 'cancel') {
      console.error('Restore error:', err);
      ElMessage.error(err?.message || '恢复失败');
    }
  }
}

function clearAllProjects() {
  selectedProjectIds.value = [];
}

async function handleOpenDataFolder() {
  await window.api.system.openDataFolder();
}

async function handleChangeDataPath() {
  try {
    const dialogRes = await window.api.dialog.showOpenDialog({
      properties: ['openDirectory'],
      title: '选择数据存储目录',
    });

    if (!dialogRes.success) {
      ElMessage.error(dialogRes.error?.message || '打开选择对话框失败');
      return;
    }

    if (dialogRes.data?.canceled || !dialogRes.data?.filePaths?.length) {
      return;
    }

    const newPath = dialogRes.data.filePaths[0];

    await ElMessageBox.confirm(
      `确定将数据存储位置更改为:\n${newPath}\n\n系统将自动复制数据库文件并重启应用。`,
      '确认更改',
      {
        confirmButtonText: '确定',
        cancelButtonText: '取消',
        type: 'warning',
      }
    );

    const changeRes = await window.api.system.changeDataPath(newPath);
    if (changeRes.success) {
      ElMessage.success('数据存储位置已更改，应用即将重启...');
    } else {
      ElMessage.error(changeRes.error?.message || '更改失败');
    }
  } catch (err: any) {
    ElMessage.error(err.message || '更改数据存储位置时发生错误');
  }
}

async function loadSystemInfo() {
  if (!window.api) return;
  const res = await window.api.system.getInfo();
  if (res.success && res.data) {
    Object.assign(systemInfo, res.data);
    dataPath.value = res.data.dataPath;
  }
}

const updateStatus = reactive<UpdateStatus>({
  status: 'idle',
});

let removeStatusListener: (() => void) | null = null;

async function handleCheckUpdate() {
  if (!window.api?.update) return;
  try {
    await window.api.update.check();
  } catch (err: any) {
    ElMessage.error(err.message || '检查更新失败');
  }
}

async function handleDownloadUpdate() {
  if (!window.api?.update) return;
  try {
    await ElMessageBox.confirm(
      `发现新版本 v${updateStatus.version}，是否立即下载更新？`,
      '发现新版本',
      {
        type: 'info',
        confirmButtonText: '立即下载',
        cancelButtonText: '稍后再说',
      }
    );
    await window.api.update.download();
  } catch {
    // User cancelled
  }
}

async function handleInstallUpdate() {
  if (!window.api?.update) return;
  try {
    await ElMessageBox.confirm(
      '更新包已下载完成，是否立即安装并重启应用？',
      '安装更新',
      {
        type: 'success',
        confirmButtonText: '立即安装',
        cancelButtonText: '稍后安装',
      }
    );
    await window.api.update.install();
  } catch {
    // User cancelled
  }
}

function initUpdateListener() {
  if (!window.api?.update) return;
  removeStatusListener = window.api.update.onStatusChange((status: UpdateStatus) => {
    Object.assign(updateStatus, status);
    if (status.status === 'error') {
      ElMessage.error(status.error || '更新出错');
    } else if (status.status === 'notavailable') {
      ElMessage.success('当前已是最新版本');
    } else if (status.status === 'downloaded') {
      ElMessage.success('更新包下载完成');
    } else if (status.status === 'available') {
      const releaseNotesHtml = status.releaseNotes ? `<br/><br/>更新内容：<br/>${DOMPurify.sanitize(status.releaseNotes)}` : '';
      ElNotification({
        title: '发现新版本',
        message: `新版本 v${status.version} 已发布${releaseNotesHtml}`,
        type: 'info',
        duration: 10000,
        position: 'bottom-right',
        dangerouslyUseHTMLString: true,
      });
    }
  });
}

// User management
async function loadUsers() {
  if (!window.api) return;
  userLoading.value = true;
  try {
    const res = await window.api.user.list();
    if (res.success && res.data) {
      userList.value = res.data;
    }
  } finally {
    userLoading.value = false;
  }
}

function handleNewUser() {
  editingUser.value = null;
  userForm.username = '';
  userForm.password = '';
  userForm.realName = '';
  userForm.email = '';
  userForm.phone = '';
  userForm.role = 'assessor';
  showUserDialog.value = true;
}

function handleEditUser(user: any) {
  editingUser.value = user;
  Object.assign(userForm, {
    username: user.username,
    password: '',
    realName: user.realName,
    email: user.email || '',
    phone: user.phone || '',
    role: user.role,
  });
  showUserDialog.value = true;
}

async function handleSaveUser() {
  if (!userForm.username || !userForm.realName) {
    ElMessage.warning('请填写用户名和姓名');
    return;
  }
  if (!editingUser.value && !userForm.password) {
    ElMessage.warning('请填写密码');
    return;
  }
  userSaving.value = true;
  try {
    if (editingUser.value) {
      const updateData: any = {
        realName: userForm.realName,
        email: userForm.email || undefined,
        phone: userForm.phone || undefined,
        role: userForm.role,
      };
      if (userForm.password) updateData.password = userForm.password;
      const res = await window.api.user.update(editingUser.value.id, updateData);
      if (res.success) {
        ElMessage.success('更新成功');
        showUserDialog.value = false;
        loadUsers();
      } else {
        ElMessage.error(res.error?.message || '更新失败');
      }
    } else {
      const res = await window.api.user.create({
        username: userForm.username,
        password: userForm.password,
        realName: userForm.realName,
        email: userForm.email || undefined,
        phone: userForm.phone || undefined,
        role: userForm.role,
      });
      if (res.success) {
        ElMessage.success('创建成功');
        showUserDialog.value = false;
        loadUsers();
      } else {
        ElMessage.error(res.error?.message || '创建失败');
      }
    }
  } finally {
    userSaving.value = false;
  }
}

async function handleToggleUser(user: any) {
  const res = await window.api.user.update(user.id, { isActive: !user.isActive });
  if (res.success) {
    ElMessage.success(user.isActive ? '已禁用' : '已启用');
    loadUsers();
  } else {
    ElMessage.error(res.error?.message || '操作失败');
  }
}

async function handleDeleteUser(user: any) {
  try {
    await ElMessageBox.confirm(`确定要删除用户「${user.realName}」吗？`, '确认删除', {
      type: 'warning',
    });
  } catch {
    return;
  }
  const res = await window.api.user.delete(user.id);
  if (res.success) {
    ElMessage.success('删除成功');
    loadUsers();
  } else {
    ElMessage.error(res.error?.message || '删除失败');
  }
}

// Log management
async function loadLogs() {
  if (!window.api) return;
  logLoading.value = true;
  try {
    const params: any = { page: logPage.value, pageSize: 30 };
    if (logModule.value) params.module = logModule.value;
    if (logAction.value) params.action = logAction.value;
    const res = await window.api.log.list(params);
    if (res.success && res.data) {
      logList.value = res.data.list;
      logTotal.value = res.data.total;
    }
  } finally {
    logLoading.value = false;
  }
}

/**
 * 切换筛选条件必须回到第 1 页：否则停留在第 5 页时筛选，仍用 page=5 请求，
 * 返回空列表且 el-pagination 只钳制页码、不触发 current-change，列表会一直空白。
 */
function handleLogFilterChange() {
  logPage.value = 1;
  loadLogs();
}

function loadSettings() {
  const savedTheme = localStorage.getItem('themeMode');
  if (savedTheme) {
    themeMode.value = savedTheme;
    applyTheme(savedTheme);
  }
  
  const savedColor = getSavedPrimaryColor();
  if (savedColor) {
    primaryColor.value = savedColor;
    applyPrimaryColor(savedColor);
  }
}

// === 系统维护：孤儿截图清理（方案 §九.496）===
const screenshotCleanup = reactive<{
  loading: boolean;
  deleting: boolean;
  result: null | {
    dryRun: boolean;
    scannedDirs: string[];
    totalScanned: number;
    totalReferenced: number;
    orphanCount: number;
    orphanSizeBytes: number;
    orphans: Array<{ absPath: string; size: number; mtime: number }>;
    deleted?: Array<{ absPath: string; size: number }>;
    failed?: Array<{ absPath: string; error: string }>;
    emptyDirsRemoved: number;
    tempCleanupCount: number;
  };
}>({ loading: false, deleting: false, result: null });

function formatBytes(bytes: number): string {
  if (bytes === 0 || !Number.isFinite(bytes)) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(sizes.length - 1, Math.floor(Math.log(bytes) / Math.log(k)));
  return `${(bytes / Math.pow(k, i)).toFixed(i === 0 ? 0 : 2)} ${sizes[i]}`;
}
function formatDate(ms: number): string {
  return formatDateTime(ms);
}

async function runScreenshotCleanup(dryRun: boolean) {
  if (!window.api) return;
  screenshotCleanup.loading = true;
  screenshotCleanup.deleting = !dryRun;
  try {
    const res = await window.api.file.cleanupScreenshots({ dryRun });
    if (res.success && res.data) {
      screenshotCleanup.result = res.data as any;
      if (dryRun) {
        ElMessage.success(`扫描完成：发现 ${res.data.orphanCount} 个孤儿文件（${formatBytes(res.data.orphanSizeBytes)}）`);
      } else {
        ElMessage.success(`清理完成：已删除 ${res.data.deleted?.length || 0} 个文件，失败 ${res.data.failed?.length || 0} 个，已清空空目录 ${res.data.emptyDirsRemoved} 个`);
      }
    } else {
      ElMessage.error(res.error?.message || '扫描/清理失败');
    }
  } catch (e: any) {
    ElMessage.error(e?.message || String(e));
  } finally {
    screenshotCleanup.loading = false;
    screenshotCleanup.deleting = false;
  }
}
async function confirmRunScreenshotDelete() {
  if (!screenshotCleanup.result || !screenshotCleanup.result.orphanCount) return;
  try {
    await ElMessageBox.confirm(
      `确认永久删除 ${screenshotCleanup.result.orphanCount} 个孤儿文件（共 ${formatBytes(screenshotCleanup.result.orphanSizeBytes)}）？此操作不可撤销，删除前请确认当前没有正在进行的现场核查/截图保存。`,
      '请再次确认永久删除',
      { type: 'warning', confirmButtonText: '确认删除', cancelButtonText: '取消', dangerouslyUseHTMLString: false }
    );
    await runScreenshotCleanup(false);
  } catch {
    // 用户取消
  }
}

onMounted(() => {
  loadSystemInfo();
  loadUsers();
  loadLogs();
  loadSettings();
  initUpdateListener();
});

onUnmounted(() => {
  if (removeStatusListener) {
    removeStatusListener();
  }
});
</script>

<style scoped lang="scss">
.settings-tabs {
  display: flex;
  align-items: center;
  gap: 0;
  margin-bottom: var(--spacing-md);
  background: var(--color-bg-card);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-sm);
  padding: 4px 16px;

  .tab-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 8px 16px;
    border: none;
    background: transparent;
    cursor: pointer;
    font-size: var(--text-base, 13px);
    font-weight: 500;
    color: var(--color-text-tertiary);
    border-bottom: 2px solid transparent;
    margin-bottom: -1px;
    white-space: nowrap;
    font-family: var(--font-family);

    &.active {
      color: var(--color-primary);
      border-bottom-color: var(--color-primary);
    }
  }
}

.toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: var(--spacing-md);
  gap: 12px;

  &-left, &-right {
    display: flex;
    align-items: center;
    gap: 8px;
  }
}

.pagination-wrapper {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 0;
  margin-top: 12px;
  border-top: 1px solid var(--color-border-light);

  .total-text {
    font-size: var(--text-sm, 12px);
    color: var(--color-text-tertiary);
    white-space: nowrap;
  }
}

.settings-section-title {
  font-size: 16px;
  font-weight: 600;
  color: var(--text-primary);
  margin-bottom: 16px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--border-color);
}

.settings-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 14px 0;
  border-bottom: 1px solid var(--bg-hover);
  
  &:last-child {
    border-bottom: none;
  }
}

.settings-item-info {
  flex: 1;
}

.settings-item-name {
  font-size: 14px;
  font-weight: 500;
  color: var(--text-primary);
  margin-bottom: 4px;
}

.settings-item-desc {
  font-size: 12px;
  color: var(--text-secondary);
}

.data-path-actions {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
}

.path-display-btn {
  max-width: 300px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mt-md {
  margin-top: 16px;
}

.info-list {
  .info-item {
    display: flex;
    justify-content: space-between;
    padding: 12px 0;
    border-bottom: 1px solid var(--bg-hover);
    
    &:last-child {
      border-bottom: none;
    }
  }
  
  .info-label {
    font-size: 14px;
    color: var(--text-secondary);
  }
  
  .info-value {
    font-size: 14px;
    color: var(--text-primary);
    font-family: 'Consolas', monospace;
  }
}

.about-content {
  font-size: 14px;
  line-height: 1.8;
  color: var(--text-primary);
  
  p {
    margin-bottom: 12px;
  }
  
  .about-tip {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--text-secondary);
    font-size: 13px;
    margin-top: 16px;
    padding: 12px;
    background: var(--bg-hover);
    border-radius: var(--radius-base);
  }
}

.restore-dialog-content {
  padding: 8px 0;
}

.backup-preview-section {
  margin-bottom: 16px;
  padding-bottom: 16px;
  border-bottom: 1px solid var(--border-color);

  .preview-time {
    font-size: 14px;
    color: var(--text-primary);
    margin-bottom: 4px;
  }

  .preview-summary {
    font-size: 13px;
    color: var(--text-secondary);
  }
}

.restore-mode-section {
  margin-bottom: 16px;
  padding-bottom: 16px;
  border-bottom: 1px solid var(--border-color);

  :deep(.el-radio) {
    display: block;
    margin-bottom: 10px;

    .mode-name {
      font-size: 14px;
      color: var(--text-primary);
      margin-right: 8px;
    }

    .mode-tag {
      font-size: 11px;
      padding: 2px 6px;
      border-radius: var(--radius-sm);

      &.recommended {
        background: #f0f9ff;
        color: #3b82f6;
      }

      &.dangerous {
        background: #fef2f2;
        color: #ef4444;
      }
    }
  }
}

.project-selection {
  .selection-title {
    font-size: 13px;
    color: var(--text-primary);
    margin-bottom: 10px;
  }

  .project-checkboxes {
    display: flex;
    flex-direction: column;
    gap: 6px;
    max-height: 200px;
    overflow-y: auto;

    :deep(.el-checkbox) {
      .project-name {
        font-size: 14px;
        color: var(--text-primary);
        margin-right: 6px;
      }

      .project-level {
        font-size: 12px;
        color: var(--color-primary);
        margin-right: 8px;
      }

      .project-count {
        font-size: 12px;
        color: var(--text-secondary);
      }
    }
  }
}

/* Phase 4 · 任务 27：标准对照视图样式 */
.overview-label {
  font-size: 12px;
  color: #909399;
  margin-bottom: 4px;
}
.overview-value {
  font-size: 22px;
  font-weight: 600;
  color: #111827;
  line-height: 1.2;
}
.muted {
  color: #909399;
  font-size: 12px;
}
</style>
