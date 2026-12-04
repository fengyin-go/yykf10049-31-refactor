import type { EntryRow } from '@/data/types'
import { baselineContract } from './observation/registry'

// 观测登记契约（气体检测）：与水样共用 observation 契约层。
// 气体检测不挂试行，登记、提交确认与检测确认权限/动作完全沿用基线处理。
const contract = baselineContract('gas')

export const MODULE = 'gas'
export const ENTITY = '气体检测'
export const NAME = '气体检测'
export const OPERATION_TERM = '检测确认'
export const FIELDS = [...contract.fields]
export const REQUIRED_FIELDS = [...contract.requiredFields]
export const STATUS_ORDER = [...contract.statuses]
export const ACTION_RULES: Record<string, string> = { ...contract.actionRules }

export function validate(values: Record<string, string>): string[] {
  // 空值判定保持不变：trim 后为空即缺填。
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
