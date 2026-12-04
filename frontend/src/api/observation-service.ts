/**
 * 观测登记服务：水样采集与气体检测共用的发布/受理/复查流程。
 *
 * 与 local-service 的分工：
 * - local-service 仍负责通用列表、动作流转与 CSV 导出；
 * - 本文件收拢两个观测模块共用的契约试行、表单受理、采样复查与联合巡查，
 *   local-service 在对应入口调用这里的函数，避免两套工作台各写一份。
 */

import { listRows, loadJson, persistJson, saveRows } from '@/data/local-store'
import type { ActionResult, EntryRow } from '@/data/types'
import {
  BASELINE_VERSION,
  acceptSubmission,
  baselineContract,
  contractAt,
  effectiveContract,
  hasActiveTrial,
  isObservationModule,
  listContracts,
  openForm,
  publishTrial,
  withdrawTrial,
  type ContractStore,
} from '@/domain/observation/registry'
import type { FormReceipt, ObservationContract } from '@/domain/observation/contract'
import {
  completeSupplement,
  createSupplementTodo,
  hasOpenSupplement,
  listPatrols,
  listTodos,
  submitJointPatrol,
  verifyAtPoint,
  type ReviewStore,
} from '@/domain/observation/review'
import type { JointPatrol, ReviewTodo } from '@/domain/observation/review-types'

const CONTRACT_KEY = 'field-sampler:observation-contracts'
const REVIEW_TODO_KEY = 'field-sampler:review-todos'
const PATROL_KEY = 'field-sampler:joint-patrols'

type ContractMap = Record<string, ObservationContract[]>

const contractStore: ContractStore = {
  read(module) {
    const map = loadJson<ContractMap>(CONTRACT_KEY, {})
    return map[module] ? JSON.parse(JSON.stringify(map[module])) : []
  },
  write(module, contracts) {
    const map = loadJson<ContractMap>(CONTRACT_KEY, {})
    map[module] = contracts
    persistJson(CONTRACT_KEY, map)
  },
}

const reviewStore: ReviewStore = {
  readTodos: () => loadJson<ReviewTodo[]>(REVIEW_TODO_KEY, []),
  writeTodos: (todos) => persistJson(REVIEW_TODO_KEY, todos),
  readPatrols: () => loadJson<JointPatrol[]>(PATROL_KEY, []),
  writePatrols: (patrols) => persistJson(PATROL_KEY, patrols),
}

export { BASELINE_VERSION, isObservationModule }

export function getContractStore(): ContractStore {
  return contractStore
}

export function getReviewStore(): ReviewStore {
  return reviewStore
}

export function observationContracts(module: string): ObservationContract[] {
  return listContracts(contractStore, module)
}

export function currentContract(module: string): ObservationContract {
  return effectiveContract(contractStore, module)
}

export function trialActive(module: string): boolean {
  return hasActiveTrial(contractStore, module)
}

export function contractOfVersion(module: string, version: string): ObservationContract {
  return contractAt(contractStore, module, version)
}

export function publishObservationTrial(
  module: string,
  addRequired: string[],
  note?: string,
): ActionResult {
  const result = publishTrial(contractStore, { module, addRequired, note })
  if (!result.contract) return { ok: false, message: result.message }
  return { ok: true, message: result.message }
}

export function withdrawObservationTrial(module: string): ActionResult {
  return withdrawTrial(contractStore, module)
}

/** 工作台打开登记弹窗时调用：快照当前实际生效的受理定义。 */
export function snapshotForm(module: string): FormReceipt {
  return openForm(contractStore, module)
}

/** 表单当前要求的必填字段（供浏览器原生 required 标记使用）。 */
export function requiredFieldsFor(module: string, receipt?: FormReceipt | null): string[] {
  if (receipt && receipt.module === module) return [...receipt.requiredFields]
  return [...effectiveContract(contractStore, module).requiredFields]
}

export type ObservationCreateInput = {
  module: string
  values: Record<string, string>
  receipt?: FormReceipt | null
  point?: string
}

export type ObservationCreateResult = ActionResult & {
  outcome?: 'accepted' | 'rejected' | 'held'
  todoId?: number
}

/**
 * 共用发布流水线（创建入口）：
 * 无在途表单回执时按当前生效定义受理（保持原工作台行为）；
 * 带回执时区分 rejected / held / accepted，held 自动同步采样复查待办。
 */
export function publishObservationEntry(input: ObservationCreateInput): ObservationCreateResult {
  const { module, values } = input
  const meta = baselineContract(module)
  const receipt: FormReceipt =
    input.receipt && input.receipt.module === module
      ? input.receipt
      : openForm(contractStore, module)
  const outcome = acceptSubmission(contractStore, receipt, values)
  if (outcome.kind === 'rejected') {
    return {
      ok: false,
      outcome: 'rejected',
      message: `缺少必填字段：${outcome.missing.join('、')}`,
    }
  }

  const rows = listRows(module)
  const id = rows.reduce((max, row) => Math.max(max, Number(row.id) || 0), 0) + 1
  const entry: EntryRow = {
    id,
    ...Object.fromEntries(meta.fields.map((field) => [field, values[field]?.trim() ?? ''])),
    status: meta.statuses[0],
    pending: true,
    abnormal: false,
    受理定义: receipt.trial ? `试行定义${receipt.formVersion}` : `基线定义${receipt.formVersion}`,
    定义版本: receipt.formVersion,
    采样点号: input.point?.trim() ?? '',
  }
  saveRows(module, [...rows, entry])

  if (outcome.kind === 'held') {
    const effective = effectiveContract(contractStore, module)
    const todo = createSupplementTodo(reviewStore, {
      module,
      entryId: id,
      point: entry.采样点号 ?? '',
      holdFields: outcome.holdFields,
      sourceVersion: receipt.formVersion,
      effectiveVersion: effective.version,
      reason: `按${receipt.trial ? '试行' : '基线'}定义${receipt.formVersion}受理，与生效定义${effective.version}冲突，待补：${outcome.holdFields.join('、')}`,
    })
    return {
      ok: true,
      info: true,
      outcome: 'held',
      todoId: todo.id,
      message: `已按表单来源定义${receipt.formVersion}登记并挂采样复查待补填（待办#${todo.id}：${outcome.holdFields.join('、')}），未替记录补值`,
    }
  }
  return {
    ok: true,
    outcome: 'accepted',
    message: `${module === 'water_sample' ? '水样' : '气体检测'}已按${receipt.formVersion}定义登记`,
  }
}

/** 提交确认前的复查拦截：存在待补填时挂起，不允许跳过。 */
export function submissionBlocked(module: string, entryId: number): string | null {
  if (!isObservationModule(module)) return null
  if (hasOpenSupplement(reviewStore, module, entryId)) {
    return '该记录存在待补填的采样复查待办，请先在采样复查中补填后再提交确认'
  }
  return null
}

export function getReviewTodos(): ReviewTodo[] {
  return listTodos(reviewStore)
}

export function getJointPatrols(): JointPatrol[] {
  return listPatrols(reviewStore)
}

export function fillSupplement(todoId: number, fills: Record<string, string>): ActionResult {
  const result = completeSupplement(reviewStore, todoId, fills)
  if (!result.todo) return { ok: false, message: result.message }
  const todo = result.todo
  const blanks = todo.holdFields.filter((field) => !fills[field]?.trim())
  if (!blanks.length) {
    const rows = listRows(todo.module)
    const index = rows.findIndex((row) => Number(row.id) === todo.entryId)
    if (index >= 0) {
      const updated: EntryRow = {
        ...rows[index],
        ...Object.fromEntries(todo.holdFields.map((field) => [field, fills[field].trim()])),
      }
      saveRows(todo.module, rows.map((row, i) => (i === index ? updated : row)))
    }
  }
  return result
}

export function startJointPatrol(todoId: number, result: string): ActionResult {
  return submitJointPatrol(reviewStore, listRows, todoId, result)
}

export function verifyPoint(todoId: number): ActionResult {
  return verifyAtPoint(reviewStore, todoId)
}
