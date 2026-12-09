import { listRows, readJson, saveRows, writeJson } from '@/data/local-store'
import type { EntryRow } from '@/data/types'
import { allRoundReceipts } from './water'

export const MODULE = 'handover'
export const ENTITY = '班次交班'
export const NAME = '班次交班'
export const OPERATION_TERM = "确认交班"
export const FIELDS = ["交班人员", "接班人员", "待办事项", "登记编号", "负责人", "生效版本", "附注"]
export const REQUIRED_FIELDS = ["交班人员", "接班人员", "待办事项"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"确认交班": "已确认", "提交确认": "待确认", "撤回记录": "已撤回"}

export function validate(values: Record<string, string>): string[] {
  return REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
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

/** 本轮巡测里还没齐备的点位（消费者：handover→water 批次回执） */
export function getPendingRoundPoints(): Array<{ round: string; point: string; reason: string; sampleNo: string }> {
  return allRoundReceipts().flatMap((book) =>
    book.receipts
      .filter((item) => !item.accepted)
      .map((item) => ({ round: item.round, point: item.point, reason: item.reason, sampleNo: item.sampleNo }))
  )
}

/** 交班时已实际受理的低氧报警：以批次回执上的报警编号为准，回查报警台账 */
export function getAcceptedLowOxygenAlerts(): EntryRow[] {
  const acceptedAlertNos = allRoundReceipts().flatMap((book) =>
    book.receipts.filter((item) => item.accepted && item.alertNo).map((item) => item.alertNo),
  )
  const alertRows = listRows('alert')
  return alertRows.filter(
    (row) =>
      acceptedAlertNos.includes(String(row['登记编号'] || '')) &&
      String(row['监测项目']).includes('水质') &&
      String(row['超标倍数']).includes('溶解氧'),
  )
}

/** 交班时把未齐备巡测与有效受理的低氧报警一起交给下一班 */
export function handoverRoundCatchUp(): {
  pendingRounds: Array<{ round: string; point: string; reason: string; sampleNo: string }>
  acceptedAlerts: EntryRow[]
  allComplete: boolean
  note: string
} {
  const pendingRounds = getPendingRoundPoints()
  const acceptedAlerts = getAcceptedLowOxygenAlerts()
  const totalRounds = allRoundReceipts().length
  const allComplete = totalRounds > 0 && pendingRounds.length === 0
  const note = allComplete
    ? '本轮巡测全部受理，无待补记录'
    : pendingRounds.length
      ? `仍有 ${pendingRounds.length} 个点位未受理，本轮不能标记完成：${pendingRounds.map((item) => `${item.round}/${item.point}（${item.reason}）`).join('；')}`
      : '尚未提交本轮巡测'
  return { pendingRounds, acceptedAlerts, allComplete, note }
}

// === 接班领取：待补巡测与已受理异常的实际交接 ===

export const CLAIM_STORAGE_KEY = 'enviro-monitor-desk:claims'

export type CatchUpClaim = {
  kind: 'round' | 'alert'
  ref: string
  round: string
  point: string
  sampleNo: string
  alertNo: string
  person: string
  at: string
}

export function listCatchUpClaims(): CatchUpClaim[] {
  return readJson<CatchUpClaim[]>(CLAIM_STORAGE_KEY, [])
}

/**
 * 接班入口实际领取交班事项。
 * - 未受理的巡测点位：领取的是「待补采样」，不会生成报警。
 * - 已受理的低氧报警：按报警编号领取，报警仍留在台账里可办。
 */
export function claimCatchUp(
  kind: 'round' | 'alert',
  ref: string,
  person: string,
): { ok: boolean; message: string; claim?: CatchUpClaim } {
  const catchUp = handoverRoundCatchUp()
  let item: CatchUpClaim | null = null

  if (kind === 'round') {
    const target = catchUp.pendingRounds.find((row) => `${row.round}/${row.point}` === ref)
    if (!target) return { ok: false, message: '该巡测点位已受理或不在待补范围，无需领取' }
    item = {
      kind, ref, round: target.round, point: target.point,
      sampleNo: target.sampleNo, alertNo: '', person,
      at: new Date().toISOString(),
    }
  } else {
    const target = catchUp.acceptedAlerts.find((row) => String(row['登记编号']) === ref)
    if (!target) return { ok: false, message: '该报警没有实际受理，不能领取' }
    item = {
      kind, ref, round: '', point: String(target['监测项目'] || ''),
      sampleNo: '', alertNo: String(target['登记编号'] || ''), person,
      at: new Date().toISOString(),
    }
  }

  const claims = listCatchUpClaims().filter((claim) => !(claim.kind === item!.kind && claim.ref === item!.ref))
  claims.push(item)
  writeJson(CLAIM_STORAGE_KEY, claims)
  return {
    ok: true,
    message: kind === 'round'
      ? `已领取待补巡测 ${item.round}/${item.point}（采样单 ${item.sampleNo}），需重新采样后重开批次`
      : `已领取低氧处理 ${item.alertNo}，凭登记号可在报警台账继续办理`,
    claim: item,
  }
}

/** 获取交班人员的未处理超标报警（消费者：handover→alert） */
export function getUnresolvedAlertsForHandover(personName: string): EntryRow[] {
  return listRows('alert').filter((r) =>
    String(r['通知对象']).includes(personName) && r.pending
  )
}

/** 获取交班人员的设备维护提醒（消费者：handover→device） */
export function getDevicesForHandover(personName: string): EntryRow[] {
  return listRows('device').filter((r) =>
    String(r['负责人']).includes(personName) && r.pending
  )
}

/** 获取待审核列表（消费者：handover→audit） */
export function getPendingAuditsForHandover(): EntryRow[] {
  return listRows('audit').filter((r) => r.pending)
}

/** 交班确认时汇总所有待办（消费者-转换者：handover→多模块聚合） */
export function handoverSummaryForPerson(personName: string) {
  const alerts = getUnresolvedAlertsForHandover(personName)
  const devices = getDevicesForHandover(personName)
  const audits = getPendingAuditsForHandover()

  return {
    personName,
    unmatchedAlerts: alerts.length,
    unmatchedDevices: devices.length,
    pendingAudits: audits.length,
    totalPendingItems: alerts.length + devices.length + audits.length,
  }
}

/** 交班后自动生成对接人巡检提醒（写入者：handover→patrol 间接通知） */
export function generateHandoverPatrolReminder(handoverRow: EntryRow): { message: string; affectedDevices: number } {
  const devices = getDevicesForHandover(String(handoverRow['交班人员'] || ''))
  const overdueDevices = devices.filter((d) => {
    try { return new Date(String(d['下次维护'] || '')) < new Date() } catch { return false }
  })
  return {
    message: overdueDevices.length > 0
      ? `接班后需优先巡检 ${overdueDevices.length} 台超期设备`
      : '无超期设备，按常规路径巡查',
    affectedDevices: overdueDevices.length,
  }
}