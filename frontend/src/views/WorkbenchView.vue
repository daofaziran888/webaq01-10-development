<template>
  <section class="page" :data-module="meta.key">
    <header class="page-head">
      <div>
        <h2>{{ meta.name }}</h2>
        <p class="page-desc">{{ meta.desc }}</p>
      </div>
      <div class="page-actions">
        <button class="btn primary" data-testid="open-create" type="button" @click="openCreate">
          登记{{ meta.entity }}
        </button>
        <button class="btn" data-testid="export" type="button" @click="exportRows">
          导出{{ meta.name }}清单
        </button>
        <button
          v-if="hasCrossModules"
          class="btn"
          data-testid="toggle-cross"
          type="button"
          @click="showCrossPanel = !showCrossPanel"
        >
          {{ showCrossPanel ? '收起' : '展开' }}关联数据
        </button>
      </div>
    </header>

    <div class="stat-row">
      <article v-for="item in stats" :key="item.label" class="stat-card">
        <span class="stat-label">{{ item.label }}</span>
        <strong class="stat-value">{{ item.value }}</strong>
      </article>
    </div>

    <p class="status-legend">
      <span v-for="item in statusSummary" :key="item.status" class="legend-item">
        {{ item.status }}：{{ item.count }}
      </span>
    </p>

    <!-- 跨模块关联面板 -->
    <div v-if="showCrossPanel && crossModules.length > 0" class="cross-panel" data-testid="cross-panel">
      <h4>跨模块关联数据</h4>
      <div v-for="mod in crossModules" :key="mod.moduleKey" class="cross-section">
        <h5>{{ mod.label }} ({{ mod.rows.length }} 条)</h5>
        <table v-if="mod.rows.length > 0" class="data-table compact">
          <thead>
            <tr>
              <th v-for="col in mod.columns" :key="col">{{ col }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(r, i) in mod.rows.slice(0, 5)" :key="i">
              <td v-for="col in mod.columns" :key="col">{{ r[col] ?? '—' }}</td>
            </tr>
          </tbody>
        </table>
        <p v-else class="cross-empty">暂无关联数据</p>
      </div>
    </div>

    <form class="filter-bar" @submit.prevent="reload">
      <label v-for="field in filterFields" :key="field" class="filter-item">
        <span>{{ field }}</span>
        <input v-model="filters[field]" :data-testid="`filter-${field}`" :placeholder="`按${field}检索`" />
      </label>
      <button class="btn" data-testid="query" type="submit">查询</button>
      <button class="btn ghost" data-testid="reset" type="button" @click="resetFilters">重置条件</button>
    </form>

    <!-- 整轮巡测：勾选本轮测定的采样单后整批提交，回执显示实际受理结果 -->
    <div v-if="isWater" class="round-panel" data-testid="round-panel">
      <div class="round-head">
        <label class="round-field">
          <span>本轮巡测批次</span>
          <input v-model="roundNo" data-testid="round-no" placeholder="如 北溪-20261209" />
        </label>
        <span class="round-count" data-testid="round-selected">已选 {{ selectedIds.length }} 笔</span>
        <button class="btn primary" type="button" data-testid="submit-round" :disabled="!selectedIds.length || !roundNo.trim()" @click="submitRound">
          提交整轮巡测
        </button>
        <button class="btn ghost" type="button" data-testid="clear-round" @click="selectedIds = []">清空勾选</button>
      </div>
      <div class="round-head">
        <label class="round-field">
          <span>查回执 / 报警</span>
          <input v-model="lookupNo" data-testid="round-lookup" placeholder="采样单号或报警编号" />
        </label>
        <button class="btn" type="button" data-testid="round-lookup-btn" @click="lookupReceipts">查受理结果</button>
      </div>
      <table v-if="roundReceipts.length" class="data-table compact round-table" data-testid="round-receipts">
        <thead>
          <tr><th>采样点位</th><th>采样单号</th><th>受理结果</th><th>未办原因</th><th>报警编号</th></tr>
        </thead>
        <tbody>
          <tr
            v-for="(item, index) in roundReceipts"
            :key="`${item.sampleNo}-${index}`"
            :data-testid="`receipt-${item.point}`"
            :data-accepted="String(item.accepted)"
            :data-sample="item.sampleNo"
          >
            <td>{{ item.point }}</td>
            <td>{{ item.sampleNo }}</td>
            <td>{{ item.status }}</td>
            <td>{{ item.accepted ? '—' : item.reason }}</td>
            <td>{{ item.alertNo || '—' }}</td>
          </tr>
        </tbody>
      </table>
      <p v-if="!roundReceipts.length && lookedUp" class="round-empty" data-testid="round-empty">{{ lookupHint }}</p>
      <p v-if="roundNote" class="round-note" data-testid="round-note">{{ roundNote }}</p>
    </div>

    <!-- 已提交批次的整体状态：受理 / 未受理 / 已受理报警 -->
    <div v-if="isHandover" class="round-panel" data-testid="round-state-panel">
      <div class="round-head">
        <span class="round-count" data-testid="round-state">
          {{ roundState.books.length ? `本轮巡测${roundState.complete ? '已齐备' : `未齐备，待补 ${roundState.pendingPoints.length} 项`}` : '尚未提交本轮巡测' }}
        </span>
      </div>
      <p v-if="roundState.alerts.length" class="round-note" data-testid="round-state-alerts">已受理报警：{{ roundState.alerts.join('、') }}</p>
    </div>

    <!-- 接班入口：领取交班里的待补巡测与已受理的低氧报警 -->
    <div v-if="isHandover" class="round-panel catchup-panel" data-testid="catchup-panel">
      <div class="round-head">
        <span class="round-count" data-testid="catchup-note">{{ catchUp.note }}</span>
        <button class="btn" type="button" data-testid="catchup-refresh" @click="refreshCatchUp">刷新交班事项</button>
      </div>
      <h4 class="catchup-title">待补巡测（{{ catchUp.pendingRounds.length }} 项）</h4>
      <table v-if="catchUp.pendingRounds.length" class="data-table compact" data-testid="catchup-rounds">
        <thead><tr><th>批次</th><th>采样点位</th><th>采样单号</th><th>未办原因</th><th>领取</th></tr></thead>
        <tbody>
          <tr v-for="item in catchUp.pendingRounds" :key="item.round + '/' + item.point" :data-testid="`catchup-round-${item.point}`">
            <td>{{ item.round }}</td>
            <td>{{ item.point }}</td>
            <td>{{ item.sampleNo }}</td>
            <td>{{ item.reason }}</td>
            <td><button class="link" type="button" :data-testid="`claim-round-${item.point}`" @click="claim('round', `${item.round}/${item.point}`)">领取待补巡测</button></td>
          </tr>
        </tbody>
      </table>
      <p v-else class="cross-empty">没有待补巡测</p>
      <h4 class="catchup-title">已受理低氧报警（{{ catchUp.acceptedAlerts.length }} 条）</h4>
      <table v-if="catchUp.acceptedAlerts.length" class="data-table compact" data-testid="catchup-alerts">
        <thead><tr><th>登记编号</th><th>监测项目</th><th>超标倍数</th><th>领取</th></tr></thead>
        <tbody>
          <tr v-for="item in catchUp.acceptedAlerts" :key="String(item['登记编号'])" :data-testid="`catchup-alert-${item['登记编号']}`">
            <td>{{ item['登记编号'] }}</td>
            <td>{{ item['监测项目'] }}</td>
            <td>{{ item['超标倍数'] }}</td>
            <td><button class="link" type="button" :data-testid="`claim-alert-${item['登记编号']}`" @click="claim('alert', String(item['登记编号']))">领取低氧处理</button></td>
          </tr>
        </tbody>
      </table>
      <p v-else class="cross-empty">没有已受理的低氧报警</p>
      <p v-if="claimNote" class="round-note" data-testid="claim-note">{{ claimNote }}</p>
      <p v-if="claims.length" class="round-empty" data-testid="claim-list">已领取：{{ claims.map((item) => item.kind === 'round' ? `待补 ${item.round}/${item.point}` : `低氧 ${item.alertNo}`).join('；') }}</p>
    </div>

    <div class="table-scroll"><table class="data-table">
      <thead>
        <tr>
          <th v-if="isWater" class="pick-col"><span class="sr-only">选择</span></th>
          <th v-for="column in meta.fields" :key="column">{{ column }}</th>
          <th>当前状态</th>
          <th>可执行动作</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="String(row.id)" :data-testid="`row-${row.id}`" :data-status="String(row.status)">
          <td v-if="isWater" class="pick-col">
            <input
              type="checkbox"
              :data-testid="`select-${row.id}`"
              :checked="selectedIds.includes(Number(row.id))"
              :disabled="String(row.status) !== '草稿'"
              @change="toggleSelected(Number(row.id), $event)"
            />
          </td>
          <td v-for="column in meta.fields" :key="column">{{ row[column] ?? '—' }}</td>
          <td>{{ row.status }}</td>
          <td class="row-actions">
            <button
              v-for="action in meta.actions"
              :key="action"
              class="link"
              type="button"
              :disabled="String(row.status) === '已撤回' && action !== '撤回记录'"
              :data-testid="`action-${row.id}-${action}`"
              @click="runActionWithSideEffect(action, row)"
            >
              {{ action }}
            </button>
          </td>
        </tr>
        <tr v-if="!rows.length">
          <td :colspan="meta.fields.length + (isWater ? 3 : 2)" class="empty-state">
            暂无{{ meta.name }}数据，可先登记{{ meta.entity }}
          </td>
        </tr>
      </tbody>
    </table></div>

    <div v-if="showCreate" class="modal-backdrop" data-testid="create-modal">
      <form class="modal" @submit.prevent="submitCreate">
        <h3>登记{{ meta.entity }}</h3>
        <label v-for="field in meta.fields" :key="field" class="create-field">
          <span>{{ field }}</span>
          <input v-model="createValues[field]" :data-testid="`create-${field}`" :required="meta.fields.slice(0, 3).includes(field)" />
        </label>
        <div class="page-actions">
          <button class="btn" type="button" @click="showCreate = false">取消</button>
          <button class="btn primary" data-testid="submit-create" type="submit" :disabled="creating">
            {{ creating ? '提交中…' : '确认登记' }}
          </button>
        </div>
      </form>
    </div>

    <footer class="page-foot">
      <span>共 {{ total }} 条{{ meta.name }}记录</span>
      <span v-if="sideEffectNote" class="side-effect-note">{{ sideEffectNote }}</span>
      <span v-if="errorMessage" class="error-text">{{ errorMessage }}</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'

import {
  createEntry,
  downloadEntries,
  listEntries,
  moduleMeta,
  runAction as applyAction,
} from '@/api/local-service'
import type { EntryRow } from '@/data/types'
import { allRows, refreshRows } from '@/data/local-store'

// 跨模块消费者：按页面惰性加载，未用到的领域不进入首载脚本。
import { submitWaterWithAlertCheck, submitWaterRound, receiptForAlertNo, receiptForSampleNo, roundReceipts as readRoundReceipts } from '@/domain/water'

const props = defineProps<{ moduleKey: string }>()
const meta = moduleMeta(props.moduleKey)
const rows = ref<EntryRow[]>([])
const total = ref(0)
const errorMessage = ref('')
const sideEffectNote = ref('')
const filters = ref<Record<string, string>>({})
const filterFields = meta.fields.slice(0, 3)
const showCreate = ref(false)
const creating = ref(false)
const createValues = ref<Record<string, string>>({})
const showCrossPanel = ref(false)

// 整轮巡测：草稿勾选、批次提交与回执查询
const isWater = computed(() => props.moduleKey === 'water')
const selectedIds = ref<number[]>([])
const roundNo = ref('')
const lookupNo = ref('')
const roundNote = ref('')
const roundReceipts = ref<Array<{ point: string; sampleNo: string; accepted: boolean; status: string; reason: string; alertNo: string }>>([])
const lookedUp = ref(false)
const lookupHint = ref('')

function toggleSelected(id: number, event: Event) {
  const box = event.target as HTMLInputElement
  if (box.checked && !selectedIds.value.includes(id)) {
    selectedIds.value = [...selectedIds.value, id]
  } else if (!box.checked) {
    selectedIds.value = selectedIds.value.filter((item) => item !== id)
  }
}

function showRoundReceipts(round: string, note: string) {
  roundReceipts.value = readRoundReceipts(round).map((item) => ({
    point: item.point, sampleNo: item.sampleNo, accepted: item.accepted,
    status: item.status, reason: item.reason, alertNo: item.alertNo,
  }))
  lookedUp.value = true
  lookupHint.value = `批次 ${round} 没有查到受理回执`
  roundNote.value = note
}

async function submitRound() {
  errorMessage.value = ''
  roundNote.value = ''
  try {
    const result = submitWaterRound(roundNo.value, selectedIds.value)
    // 同一采样单的重复提交只算一笔：按采样单号去重后再统计。
    const unique = result.receipts.filter((item, index, all) => all.findIndex((other) => other.sampleNo === item.sampleNo) === index)
    const accepted = unique.filter((item) => item.accepted).length
    const rejected = unique.length - accepted
    const alarms = [...new Set(unique.filter((item) => item.alertNo).map((item) => item.alertNo))]
    roundReceipts.value = result.batchReceipts
      .filter((item, index, all) => all.findIndex((other) => other.sampleNo === item.sampleNo) === index)
      .map((item) => ({
        point: item.point, sampleNo: item.sampleNo, accepted: item.accepted,
        status: item.status, reason: item.reason, alertNo: item.alertNo,
      }))
    lookedUp.value = true
    lookupHint.value = `批次 ${result.round} 没有查到受理回执`
    selectedIds.value = []
    // 回执里包含同一批次此前已受理/未受理的点位，本轮状态以整批为准。
    const roundStatusText = result.pendingPoints.length
      ? `本轮未齐备，待补：${result.pendingPoints.join('、')}`
      : '本轮已齐备'
    roundNote.value = `本次提交受理 ${accepted} 笔${rejected ? `，未受理 ${rejected} 笔` : ''}；${roundStatusText}${alarms.length ? `；报警编号 ${alarms.join('、')}` : ''}`
    sideEffectNote.value = roundNote.value
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '整轮提交失败'
  }
}

function lookupReceipts() {
  errorMessage.value = ''
  roundNote.value = ''
  // 先清空上一次的回执，避免查不到时还显示旧批次。
  roundReceipts.value = []
  const value = lookupNo.value.trim()
  if (!value) {
    lookedUp.value = true
    roundReceipts.value = []
    lookupHint.value = '请输入采样单号或报警编号'
    return
  }
  const byAlert = receiptForAlertNo(value)
  if (byAlert) {
    showRoundReceipts(byAlert.round, `报警 ${value} 对应采样单 ${byAlert.sampleNo}（${byAlert.status}）`)
    roundNote.value = `报警 ${value} 仍可凭登记号查回：采样点位 ${byAlert.point}，受理结果「${byAlert.status}」`
    return
  }
  const bySample = receiptForSampleNo(value)
  if (bySample) {
    showRoundReceipts(bySample.round, `采样单 ${value}：${bySample.status}${bySample.alertNo ? `，报警 ${bySample.alertNo}` : ''}`)
    return
  }
  lookedUp.value = true
  roundReceipts.value = []
  lookupHint.value = `没有查到 ${value} 对应的受理回执`
}

// 跨模块关联
const hasCrossModules = computed(() => {
  return ['station', 'patrol', 'flow', 'transfer', 'handover'].includes(props.moduleKey)
})

const crossModules = ref<Array<{ moduleKey: string; label: string; columns: string[]; rows: EntryRow[] }>>([])

async function buildCrossPanelData() {
  crossModules.value = []
  const data = allRows()

  if (props.moduleKey === 'station') {
    const { getWaterRecordsForStation, getAirRecordsForStation, getNoiseRecordsForStation, getPatrolPathsForStation, getAlertSummaryForStation, getDevicesForStation } = await import('@/domain/station')
    // 选取第一条已确认站点
    const confirmedStation = rows.value.find((r) => r.status === '已确认')
    if (confirmedStation) {
      const code = String(confirmedStation['站点编号'] || '')
      crossModules.value = [
        {
          moduleKey: 'water',
          label: '关联水质记录',
          columns: ['采样点位', '溶解氧值', '浊度读数', 'status'],
          rows: getWaterRecordsForStation(code),
        },
        {
          moduleKey: 'air',
          label: '关联气体分析',
          columns: ['监测点位', '二氧化硫', '氮氧化物', 'status'],
          rows: getAirRecordsForStation(code),
        },
        {
          moduleKey: 'noise',
          label: '关联噪声监测',
          columns: ['监测点位', '分贝读数', '监测时段', 'status'],
          rows: getNoiseRecordsForStation(code),
        },
        {
          moduleKey: 'patrol',
          label: '关联巡查路径',
          columns: ['起点编号', '终点编号', '路径长度', 'status'],
          rows: getPatrolPathsForStation(code),
        },
        {
          moduleKey: 'device',
          label: '关联监测设备',
          columns: ['设备编号', '校准日期', '下次维护', 'status'],
          rows: getDevicesForStation(code),
        },
      ]
      const alertSummary = getAlertSummaryForStation(code)
      if (alertSummary.total > 0) {
        crossModules.value.push({
          moduleKey: 'alert',
          label: `超标报警汇总 (共${alertSummary.total}条)`,
          columns: [],
          rows: [],
        })
      }
    }
  } else if (props.moduleKey === 'patrol') {
    const confirmedPatrol = rows.value.find((r) => r.status === '已确认')
    if (confirmedPatrol) {
      const start = String(confirmedPatrol['起点编号'] || '')
      const end = String(confirmedPatrol['终点编号'] || '')
      crossModules.value = [
        {
          moduleKey: 'water',
          label: '路径覆盖水质记录',
          columns: ['采样点位', '溶解氧值', '浊度读数', 'status'],
          rows: (data['water'] || []).filter((r) => {
            const pt = String(r['采样点位'] || '')
            return pt.includes(start) || pt.includes(end)
          }),
        },
      ]
    }
  } else if (props.moduleKey === 'flow') {
    const confirmedFlow = rows.value.find((r) => r.status === '已确认')
    if (confirmedFlow) {
      const { sectionMonitoringSnapshot } = await import('@/domain/flow')
      const section = String(confirmedFlow['断面编号'] || '')
      const snap = sectionMonitoringSnapshot(section)
      crossModules.value = [
        {
          moduleKey: 'summary',
          label: `断面 ${section} 综合监测`,
          columns: [],
          rows: [],
        },
      ]
    }
  } else if (props.moduleKey === 'transfer') {
    const confirmedTransfer = rows.value.find((r) => r.status === '已确认')
    if (confirmedTransfer) {
      const { buildSampleTrace } = await import('@/domain/transfer')
      const sampleCode = String(confirmedTransfer['样品编号'] || '')
      const trace = buildSampleTrace(sampleCode)
      crossModules.value = [
        {
          moduleKey: 'trace',
          label: `样品 ${sampleCode} 追溯链路 (${trace.totalTransferSteps}步流转)`,
          columns: [],
          rows: [],
        },
      ]
    }
  } else if (props.moduleKey === 'handover') {
    const handover = rows.value[rows.value.length - 1]
    if (handover) {
      const { handoverSummaryForPerson, handoverRoundCatchUp } = await import('@/domain/handover')
      const person = String(handover['交班人员'] || '')
      const summary = handoverSummaryForPerson(person)
      const catchUp = handoverRoundCatchUp()
      crossModules.value = [
        {
          moduleKey: 'summary',
          label: `交班汇总：待处理 ${summary.totalPendingItems} 项`,
          columns: [],
          rows: [],
        },
        {
          moduleKey: 'round',
          label: catchUp.allComplete
            ? `本轮巡测：全部受理（已受理低氧报警 ${catchUp.acceptedAlerts.length} 条）`
            : `本轮巡测待补 ${catchUp.pendingRounds.length} 项${catchUp.acceptedAlerts.length ? ` / 已受理低氧报警 ${catchUp.acceptedAlerts.length} 条` : ''}`,
          columns: ['批次', '采样点位', '采样单号', '未办原因'],
          rows: catchUp.pendingRounds.map((item) => ({
            id: 0, status: '未受理', pending: true, abnormal: false,
            批次: item.round, 采样点位: item.point, 采样单号: item.sampleNo, '未办原因': item.reason,
          })),
        },
      ]
      if (catchUp.acceptedAlerts.length) {
        crossModules.value.push({
          moduleKey: 'oxygen',
          label: `已受理低氧报警 ${catchUp.acceptedAlerts.length} 条（凭登记号可查回）`,
          columns: ['登记编号', '监测项目', '超标倍数', 'status'],
          rows: catchUp.acceptedAlerts,
        })
      }
      sideEffectNote.value = catchUp.note
    }
  }
}

// 接班入口：从交班页领取待补巡测与已受理低氧报警
const isHandover = computed(() => props.moduleKey === 'handover')
const catchUp = ref<{
  pendingRounds: Array<{ round: string; point: string; reason: string; sampleNo: string }>
  acceptedAlerts: EntryRow[]
  allComplete: boolean
  note: string
}>({ pendingRounds: [], acceptedAlerts: [], allComplete: false, note: '' })
const claims = ref<Array<{ kind: string; ref: string; round: string; point: string; sampleNo: string; alertNo: string; person: string; at: string }>>([])
const claimNote = ref('')
const roundState = ref<{ books: unknown[]; complete: boolean; pendingPoints: string[]; alerts: string[] }>({
  books: [], complete: false, pendingPoints: [], alerts: [],
})

async function refreshCatchUp() {
  const { handoverRoundCatchUp, listCatchUpClaims } = await import('@/domain/handover')
  catchUp.value = handoverRoundCatchUp()
  claims.value = listCatchUpClaims()
  const { allRoundReceipts } = await import('@/domain/water')
  const books = allRoundReceipts()
  roundState.value = {
    books,
    complete: books.length > 0 && books.every((book) => book.receipts.every((item) => item.accepted)),
    pendingPoints: books.flatMap((book) => book.receipts.filter((item) => !item.accepted).map((item) => item.point)),
    alerts: [...new Set(books.flatMap((book) => book.receipts.filter((item) => item.alertNo).map((item) => item.alertNo)))],
  }
}

async function claim(kind: 'round' | 'alert', ref: string) {
  claimNote.value = ''
  const { claimCatchUp } = await import('@/domain/handover')
  const latest = rows.value[rows.value.length - 1]
  const person = String(latest?.['接班人员'] || latest?.['交班人员'] || '当班接班员')
  const result = claimCatchUp(kind, ref, person)
  claimNote.value = result.message
  await refreshCatchUp()
}

const stats = computed(() => [
  { label: meta.metrics[0], value: total.value },
  { label: meta.metrics[1], value: rows.value.filter((row) => row.status === meta.statuses[1]).length },
  {
    label: meta.metrics[2],
    value: rows.value.filter((row) => row.status === (meta.statuses.includes('已确认') ? '已确认' : meta.statuses[meta.statuses.length - 1])).length,
  },
])
const statusSummary = computed(() =>
  meta.statuses.map((status) => ({
    status,
    count: rows.value.filter((row) => String(row.status) === status).length,
  })),
)

function resetFilters() {
  filters.value = {}
  void reload()
}

async function exportRows() {
  errorMessage.value = ''
  try {
    await downloadEntries(meta.key, filters.value)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '导出失败'
  }
}

function openCreate() {
  createValues.value = Object.fromEntries(meta.fields.map((field) => [field, '']))
  errorMessage.value = ''
  showCreate.value = true
}

async function submitCreate() {
  creating.value = true
  errorMessage.value = ''
  try {
    const result = await createEntry(meta.key, createValues.value)
    if (!result.ok) throw new Error(result.message)
    showCreate.value = false
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '登记失败'
  } finally {
    creating.value = false
  }
}

async function runActionWithSideEffect(action: string, row: EntryRow) {
  errorMessage.value = ''
  sideEffectNote.value = ''
  try {
    const result = await applyAction(meta.key, Number(row.id), action)
    if (!result.ok) throw new Error(result.message)

    // 执行跨模块副作用
    const note = await applyCrossModuleSideEffect(action, row)
    if (note) sideEffectNote.value = note

    await reload()
    if (isHandover.value) await refreshCatchUp()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '操作失败'
  }
}

async function applyCrossModuleSideEffect(action: string, row: EntryRow): Promise<string> {
  const notes: string[] = []

  // 水质记录提交确认 → 触发超标报警检查（本页已静态加载）
  if (props.moduleKey === 'water' && action === '提交确认') {
    const { alert } = submitWaterWithAlertCheck(row)
    if (alert) notes.push(`自动生成超标报警 #${alert.id}`)
  }

  // 噪声监测提交确认 → 触发噪声报警
  if (props.moduleKey === 'noise' && action === '提交确认') {
    const { checkNoiseAndAlert } = await import('@/domain/noise')
    const alert = checkNoiseAndAlert(row)
    if (alert) notes.push(`噪声超标，已生成报警 #${alert.id}`)
  }

  // 气体分析提交确认 → 触发空气质控报警
  if (props.moduleKey === 'air' && action === '提交确认') {
    const { checkAirAndAlert } = await import('@/domain/air')
    const alert = checkAirAndAlert(row)
    if (alert) notes.push(`气体超标，已生成报警 #${alert.id}`)
  }

  // 标样核查完成 → 核查结果异常报警 + 设备状态更新
  if (props.moduleKey === 'calibration' && action === '完成核查') {
    const { checkCalibrationAndAlert, updateDeviceOnCalibration } = await import('@/domain/calibration')
    const alert = checkCalibrationAndAlert(row)
    if (alert) notes.push(`核查异常，已生成报警 #${alert.id}`)
    const { message } = updateDeviceOnCalibration(row)
    notes.push(message)
  }

  // 分析报告生成 → 触发审核
  if (props.moduleKey === 'lab' && action === '生成报告') {
    const { createAuditForLabReport } = await import('@/domain/lab')
    const audit = createAuditForLabReport(row)
    if (audit) notes.push(`已生成审核任务 #${audit.id}`)
  }

  // 监测月报提交 → 触发审核
  if (props.moduleKey === 'monthly' && action === '提交月报') {
    const { createAuditOnMonthlyConfirm } = await import('@/domain/monthly')
    const audit = createAuditOnMonthlyConfirm(row)
    if (audit) notes.push(`已生成审核任务 #${audit.id}`)
  }

  // 超标报警确认 → 生成班次交班
  if (props.moduleKey === 'alert' && action === '发出报警') {
    const { createHandoverOnAlertConfirm } = await import('@/domain/alert')
    const todo = createHandoverOnAlertConfirm(row)
    if (todo) notes.push(`已生成交班待办 #${todo.id}`)
  }

  // 样品流转确认 → 生成标样核查建议
  if (props.moduleKey === 'transfer' && action === '提交确认') {
    const { suggestCalibrationForSample } = await import('@/domain/transfer')
    const sampleCode = String(row['样品编号'] || '')
    const cal = suggestCalibrationForSample(sampleCode)
    if (cal) notes.push(`建议标样核查 #${cal.id}`)
  }

  // 设备确认 → 检测过期生成交班
  if (props.moduleKey === 'device' && action === '提交确认') {
    const { createHandoverTodoForOverdueDevice } = await import('@/domain/device')
    createHandoverTodoForOverdueDevice(row)
    const overdue = new Date(String(row['下次维护'] || '')).getTime() < Date.now()
    if (overdue) notes.push(`设备已过期，自动生成交班待办`)
  }

  // 审核不通过 → 撤回关联记录
  if (props.moduleKey === 'audit' && action === '提交审核') {
    const { rejectAuditAndRevert } = await import('@/domain/audit')
    const { revertCount } = rejectAuditAndRevert(row)
    if (revertCount > 0) notes.push(`审核不通过，已撤回 ${revertCount} 条关联记录`)
  }

  // 班次交班确认 → 生成巡检提醒
  if (props.moduleKey === 'handover' && action === '确认交班') {
    const { generateHandoverPatrolReminder } = await import('@/domain/handover')
    const { message } = generateHandoverPatrolReminder(row)
    notes.push(message)
  }

  return notes.join('；')
}

let requestNumber = 0
async function reload() {
  const current = ++requestNumber
  errorMessage.value = ''
  try {
    // 多页同时操作时以磁盘最新数据为准，另一页的撤回不会被本页的旧列表盖掉。
    refreshRows()
    const payload = await listEntries(meta.key, filters.value)
    if (current !== requestNumber) return
    rows.value = payload.items
    total.value = payload.total
    if (isWater.value) {
      const stillThere = selectedIds.value.filter((id) => payload.items.some((row) => Number(row.id) === id && row.status === '草稿'))
      if (stillThere.length !== selectedIds.value.length) selectedIds.value = stillThere
    }
    if (showCrossPanel.value) buildCrossPanelData()
  } catch (error) {
    if (current === requestNumber) errorMessage.value = error instanceof Error ? error.message : '业务列表读取失败'
  }
}

watch(showCrossPanel, (val) => {
  if (val) buildCrossPanelData()
})

onMounted(async () => {
  await reload()
  if (isHandover.value) await refreshCatchUp()
})
</script>