import { listRows, readJson, refreshRows, saveRows, writeJson } from '@/data/local-store'
import type { EntryRow } from '@/data/types'

export const MODULE = 'water'
export const ENTITY = '水质记录'
export const NAME = '水质记录'
export const OPERATION_TERM = "记录水质"
export const FIELDS = ["采样点位", "溶解氧值", "浊度读数", "登记编号", "负责人", "生效版本", "附注"]
export const REQUIRED_FIELDS = ["采样点位", "溶解氧值", "浊度读数"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"记录水质": "已确认", "提交确认": "待确认", "撤回记录": "已撤回"}

export function validate(values: Record<string, string>): string[] {
  return REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

// 成套巡测批次：同一轮断面巡测的多个点位（如北溪-A、北溪-B）一起提交，
// 受理结果按「批次号 + 采样点位」落账，重复提交只认第一次。
export const ROUND_STORAGE_KEY = 'enviro-monitor-desk:rounds'

export type RoundReceiptStatus = '受理' | '未受理'

export type RoundReceipt = {
  round: string
  point: string
  waterId: number | null
  sampleNo: string
  accepted: boolean
  status: RoundReceiptStatus
  reason: string
  alertId: number | null
  alertNo: string
  at: string
}

export type RoundReceiptRecord = {
  round: string
  receipts: RoundReceipt[]
  submittedAt: string
}

function readReceipts(): Record<string, RoundReceiptRecord> {
  return readJson<Record<string, RoundReceiptRecord>>(ROUND_STORAGE_KEY, {})
}

function writeReceipts(books: Record<string, RoundReceiptRecord>): void {
  writeJson(ROUND_STORAGE_KEY, books)
  notifyRoundChanged()
}

function notifyRoundChanged(): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent('enviro-rounds-changed'))
  }
}

/** 本轮已被受理过的采样点位（同批次同点位只受理第一次） */
export function findRoundReceipt(round: string, point: string): RoundReceipt | null {
  const book = readReceipts()[round.trim()]
  if (!book) return null
  return book.receipts.find((item) => item.point === point) ?? null
}

/** 读取一批巡测的全部受理结果 */
export function roundReceipts(round: string): RoundReceipt[] {
  return readReceipts()[round.trim()]?.receipts ?? []
}

/** 读取所有已提交批次的受理结果（交班与查询用） */
export function allRoundReceipts(): RoundReceiptRecord[] {
  return Object.values(readReceipts())
}

/** 按采样单号反查受理结果 */
export function receiptForSampleNo(sampleNo: string): RoundReceipt | null {
  const target = sampleNo.trim()
  if (!target) return null
  for (const book of Object.values(readReceipts())) {
    const hit = book.receipts.find((item) => item.sampleNo === target)
    if (hit) return hit
  }
  return null
}

/** 按报警编号反查受理结果：报警台账里保留的原登记号仍能查回这笔报警 */
export function receiptForAlertNo(alertNo: string): RoundReceipt | null {
  const target = alertNo.trim()
  if (!target) return null
  for (const book of Object.values(readReceipts())) {
    const hit = book.receipts.find((item) => item.alertNo === target)
    if (hit) return hit
  }
  return null
}

function sampleNoFor(round: string, point: string, waterId: number | null): string {
  const stamp = round.trim() || '本轮'
  if (waterId !== null) return `S-${stamp}-${waterId}`
  return `S-${stamp}-${point}`
}

/**
 * 整轮巡测提交：监测员勾选本轮勾测的采样点位后一起送审。
 * - 每个点位按「批次号 + 点位」幂等：重复提交返回第一次的原回执，不重复登记。
 * - 非草稿状态（如另一页已撤回）的点位记未受理，不落报警。
 * - 其余草稿转待确认；超标点位生成报警并落报警台账，回执带报警编号。
 * - 实际受理结果写进批次回执；回执全部有效受理才算这轮齐备。
 */
export function submitWaterRound(round: string, pointIds: Array<number | string>, options: { operator?: string; at?: string } = {}): {
  round: string
  receipts: RoundReceipt[]
  batchReceipts: RoundReceipt[]
  complete: boolean
  pendingPoints: string[]
} {
  const batch = String(round ?? '').trim()
  if (!batch) throw new Error('缺少本轮巡测批次号')
  refreshRows()

  const wanted = [...new Set(pointIds.map((value) => Number(value)))]
  if (wanted.length === 0) throw new Error('请勾选本轮测定的采样单')

  const rows = listRows('water')
  const books = readReceipts()
  const existing = books[batch]?.receipts ?? []
  // 本次提交里同一批次的回执也参与幂等判断：并行重复提交只认第一次。
  const settled: RoundReceipt[] = [...existing]
  const receipts: RoundReceipt[] = []
  const at = options.at ?? new Date().toISOString()
  let nextRows = [...rows]

  for (const id of wanted) {
    const index = nextRows.findIndex((row) => Number(row.id) === id)
    const row = index >= 0 ? nextRows[index] : null
    const point = String(row?.['采样点位'] ?? `#${id}`)
    const sampleNo = sampleNoFor(batch, point, row ? id : null)

    const prior = settled.find((item) => item.point === point && item.accepted)
    if (prior) {
      // 同批次同点位只受理第一次：重复提交原样取回第一份回执，不再补登记。
      receipts.push(prior)
      continue
    }

    if (row && row.status !== '草稿') {
      // 另一页已经撤回或已办过的采样单：本轮不受理，也不生成报警。
      const entry: RoundReceipt = {
        round: batch, point, waterId: id, sampleNo,
        accepted: false, status: '未受理',
        reason: row.status === '已撤回'
          ? '采样单已被撤回，本轮未受理'
          : `当前状态「${row.status}」，不是可提交的草稿`,
        alertId: null, alertNo: '', at,
      }
      receipts.push(entry)
      continue
    }
    if (!row) {
      receipts.push({
        round: batch, point, waterId: id, sampleNo,
        accepted: false, status: '未受理', reason: `没有找到编号为 ${id} 的采样单`,
        alertId: null, alertNo: '', at,
      })
      continue
    }

    const alert = triggerAlertForWater({ ...row, status: '草稿' }, { round: batch, sampleNo })
    const accepted: RoundReceipt = {
      round: batch, point, waterId: id, sampleNo,
      accepted: true, status: '受理',
      reason: alert ? `已受理并生成报警 ${alert['登记编号']}` : '已受理，无超标',
      alertId: alert ? Number(alert.id) : null,
      alertNo: alert ? String(alert['登记编号'] || '') : '',
      at,
    }
    nextRows[index] = { ...row, status: '待确认', pending: true, abnormal: false }
    receipts.push(accepted)
    settled.push(accepted)
  }

  if (nextRows !== rows) saveRows('water', nextRows)
  // 补录后重开同一批次：未受理的旧点位被这次的真实结果替换；已受理的保留原回执。
  const untouched = existing.filter((old) => !receipts.some((fresh) => fresh.point === old.point))
  const merged = [...existing.filter((old) => old.accepted), ...untouched.filter((old) => !old.accepted)]
  for (const fresh of receipts) {
    if (!merged.some((old) => old.point === fresh.point)) merged.push(fresh)
  }
  books[batch] = { round: batch, receipts: merged, submittedAt: books[batch]?.submittedAt ?? at }
  writeReceipts(books)

  const pendingPoints = merged.filter((item) => !item.accepted).map((item) => item.point)
  return { round: batch, receipts, batchReceipts: merged, complete: pendingPoints.length === 0, pendingPoints }
}

/** 当前可勾选的本轮草稿（监测员用它在提交页里勾选） */
export function listRoundCandidates(): EntryRow[] {
  refreshRows()
  return listRows('water').filter((row) => row.status === '草稿')
}

export function domainSnapshot(rows: EntryRow[]) {
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}状态记录`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    byStatus: Object.fromEntries(
      STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
    ),
  }
}

// === 跨模块业务逻辑 ===

// 溶解氧阈值：低于此值视为异常
export const DISSOLVED_OXYGEN_MIN = 5.0
// 浊度阈值：高于此值视为异常
export const TURBIDITY_MAX = 10.0

/** 检查水质记录是否超标（转换者：water→计算域值） */
export function isWaterExceeding(row: EntryRow): { dissolved: boolean; turbidity: boolean; overall: boolean } {
  const dissolved = parseFloat(String(row['溶解氧值'] || '0'))
  const turbidity = parseFloat(String(row['浊度读数'] || '0'))
  const dissLow = !isNaN(dissolved) && dissolved < DISSOLVED_OXYGEN_MIN
  const turbHigh = !isNaN(turbidity) && turbidity > TURBIDITY_MAX
  return { dissolved: dissLow, turbidity: turbHigh, overall: dissLow || turbHigh }
}

/** 获取指定点位名称的所有超标水质记录 */
export function getExceedingWaterRecords(): EntryRow[] {
  return listRows('water').filter((r) => isWaterExceeding(r).overall)
}

/** 触发超标报警（写入者：water→alert） */
export function triggerAlertForWater(
  waterRow: EntryRow,
  source: { round?: string; sampleNo?: string } = {},
): EntryRow | null {
  const exceeding = isWaterExceeding(waterRow)
  if (!exceeding.overall) return null

  const alertRows = listRows('alert')
  const id = Math.max(0, ...alertRows.map((r) => Number(r.id) || 0)) + 1
  const reasons: string[] = []
  if (exceeding.dissolved) reasons.push(`溶解氧低于${DISSOLVED_OXYGEN_MIN}`)
  if (exceeding.turbidity) reasons.push(`浊度超过${TURBIDITY_MAX}`)

  const alert: EntryRow = {
    id,
    status: '草稿',
    pending: true,
    abnormal: true,
    监测项目: `水质-${waterRow['采样点位'] || '未知点位'}`,
    超标倍数: reasons.join('；'),
    通知对象: String(waterRow['负责人'] || '监控中心'),
    登记编号: `ALRT-${String(id).padStart(4, '0')}`,
    负责人: String(waterRow['负责人'] || '系统'),
    生效版本: `v1.${id}`,
    附注: `由水质记录#${waterRow.id}自动触发${source.round ? `（批次 ${source.round}）` : ''}${source.sampleNo ? `，采样单 ${source.sampleNo}` : ''}`,
  }
  saveRows('alert', [...alertRows, alert])
  return alert
}

/** 确认水质记录时自动触发报警检测（水质的「提交确认」副作用） */
export function submitWaterWithAlertCheck(waterRow: EntryRow): { confirmed: boolean; alert: EntryRow | null } {
  if (waterRow.status !== '草稿') return { confirmed: false, alert: null }
  const alert = triggerAlertForWater(waterRow)
  return { confirmed: true, alert }
}

/** 计算某个点位的水质趋势（消费者/转换者：water→自身聚合） */
export function waterTrendForPoint(pointName: string): { avgDo: number; avgTurbidity: number; count: number } {
  const recs = listRows('water').filter((r) => String(r['采样点位']).includes(pointName) && r.status === '已确认')
  if (recs.length === 0) return { avgDo: 0, avgTurbidity: 0, count: 0 }
  let totalDo = 0, totalTurbidity = 0, valid = 0
  for (const r of recs) {
    const d = parseFloat(String(r['溶解氧值'] || 'NaN'))
    const t = parseFloat(String(r['浊度读数'] || 'NaN'))
    if (!isNaN(d) && !isNaN(t)) {
      totalDo += d
      totalTurbidity += t
      valid++
    }
  }
  return { avgDo: valid > 0 ? totalDo / valid : 0, avgTurbidity: valid > 0 ? totalTurbidity / valid : 0, count: valid }
}