import type { EntryRow } from '@/data/types'
import { baselineContract } from './observation/registry'

// 观测登记契约（水样）：字段、必填与动作规则统一由 observation 契约层声明，
// 本文件只保留领域模块的既有导出名，供 domainFor / local-service 调用。
const contract = baselineContract('water_sample')

export const MODULE = 'water_sample'
export const ENTITY = '水样'
export const NAME = '水样采集'
export const OPERATION_TERM = '水样确认'
export const FIELDS = [...contract.fields]
export const REQUIRED_FIELDS = [...contract.requiredFields]
export const STATUS_ORDER = [...contract.statuses]
export const ACTION_RULES: Record<string, string> = { ...contract.actionRules }

export function validate(values: Record<string, string>): string[] {
  // 空值判定保持不变：trim 后为空即缺填。试行期受理以 observation-service 为准。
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
