/**
 * 观测登记契约登记表：基线定义 + 试行定义的发布/撤回/生效判定。
 *
 * 设计要点：
 * - 基线 v1 定义常驻内存，不落盘、不可撤回；
 * - 试行定义只追加（含 withdrawnAt 标记），撤回不改写也不删除，历史记录永远可追溯；
 * - 任意时刻最多一版试行生效（未撤回的最新试行），撤回后立即回到基线定义；
 * - 纯函数 + 注入式读写，local-service 负责 localStorage 落盘，node 侧测试可直接替身。
 */

import type { AcceptanceOutcome, FormReceipt, ObservationContract } from './contract'

export const BASELINE_VERSION = 'v1'

type BaselineSpec = {
  module: string
  fields: string[]
  requiredFields: string[]
  statuses: string[]
  actionRules: Record<string, string>
}

const BASELINE_SPECS: BaselineSpec[] = [
  {
    module: 'water_sample',
    fields: ['水样编号', '采样深度', '浊度值NTU', 'pH值', '负责人', '附注'],
    requiredFields: ['水样编号', '采样深度', '浊度值NTU'],
    statuses: ['草稿', '待确认', '已确认', '已撤回'],
    actionRules: { 水样确认: '已确认', 提交确认: '待确认', 撤回记录: '已撤回' },
  },
  {
    module: 'gas',
    fields: ['检测位置', '气体类型', '浓度读数', '报警状态', '负责人', '附注'],
    requiredFields: ['检测位置', '气体类型', '浓度读数'],
    statuses: ['草稿', '待确认', '已确认', '已撤回'],
    actionRules: { 检测确认: '已确认', 提交确认: '待确认', 撤回记录: '已撤回' },
  },
]

export function baselineContracts(): ObservationContract[] {
  return BASELINE_SPECS.map((spec) => ({
    module: spec.module,
    version: BASELINE_VERSION,
    label: '基线定义',
    fields: [...spec.fields],
    requiredFields: [...spec.requiredFields],
    statuses: [...spec.statuses],
    actionRules: { ...spec.actionRules },
    trial: false,
  }))
}

export function baselineContract(module: string): ObservationContract {
  const found = baselineContracts().find((item) => item.module === module)
  if (!found) throw new Error(`没有登记名为 ${module} 的观测模块契约`)
  return found
}

export function isObservationModule(module: string): boolean {
  return BASELINE_SPECS.some((spec) => spec.module === module)
}

/** 契约读写端口：local-service 用 localStorage 实现，测试用内存 Map 实现。 */
export type ContractStore = {
  read(module: string): ObservationContract[]
  write(module: string, contracts: ObservationContract[]): void
}

function sortByVersion(contracts: ObservationContract[]): ObservationContract[] {
  return [...contracts].sort((a, b) => Number(a.version.slice(1)) - Number(b.version.slice(1)))
}

/** 读取某模块全部契约（基线 + 历次试行，含已撤回），按版本排序。 */
export function listContracts(store: ContractStore, module: string): ObservationContract[] {
  const trials = store.read(module) ?? []
  return sortByVersion([baselineContract(module), ...trials])
}

/** 实际生效的受理定义：存在未撤回试行时取最新一版，否则取基线。 */
export function effectiveContract(store: ContractStore, module: string): ObservationContract {
  const active = (store.read(module) ?? [])
    .filter((contract) => !contract.withdrawnAt)
    .sort((a, b) => Number(b.version.slice(1)) - Number(a.version.slice(1)))[0]
  return active ?? baselineContract(module)
}

export function hasActiveTrial(store: ContractStore, module: string): boolean {
  return effectiveContract(store, module).trial
}

/** 按版本号取契约（含已撤回的历史试行），供记录追溯使用。 */
export function contractAt(store: ContractStore, module: string, version: string): ObservationContract {
  const found = listContracts(store, module).find((contract) => contract.version === version)
  if (!found) throw new Error(`${module} 没有版本为 ${version} 的受理定义`)
  return found
}

function nextTrialVersion(store: ContractStore, module: string): string {
  const max = listContracts(store, module).reduce((acc, contract) => {
    const num = Number(contract.version.slice(1))
    return Number.isFinite(num) ? Math.max(acc, num) : acc
  }, 1)
  return `v${max + 1}`
}

export type PublishInput = {
  module: string
  /** 追加为必填的字段，必须是基线字段且不在基线必填集合里。 */
  addRequired: string[]
  note?: string
  now?: number
}

export type PublishResult = { ok: boolean; message: string; contract?: ObservationContract }

/**
 * 发布试行定义：
 * - 已有生效试行时拒绝，避免两版试行并发；
 * - 字段原名/顺序固定沿用基线，只允许追加必填；
 * - 试行定义只追加写入，撤回也不删除。
 */
export function publishTrial(store: ContractStore, input: PublishInput): PublishResult {
  const baseline = baselineContract(input.module)
  if (hasActiveTrial(store, input.module)) {
    return { ok: false, message: '已有生效中的试行定义，请先撤回再发布新版' }
  }
  const additions = [...new Set(input.addRequired)].filter(
    (field) => baseline.fields.includes(field) && !baseline.requiredFields.includes(field),
  )
  const unknown = input.addRequired.filter((field) => !baseline.fields.includes(field))
  if (unknown.length) {
    return { ok: false, message: `试行字段不属于${baseline.fields.join('、')}：${unknown.join('、')}` }
  }
  if (!additions.length) {
    return { ok: false, message: '试行定义至少要追加一个必填字段' }
  }
  const version = nextTrialVersion(store, input.module)
  const contract: ObservationContract = {
    module: input.module,
    version,
    label: `试行第${Number(version.slice(1)) - 1}版`,
    fields: [...baseline.fields],
    requiredFields: [...baseline.requiredFields, ...additions],
    statuses: [...baseline.statuses],
    actionRules: { ...baseline.actionRules },
    trial: true,
    publishedAt: input.now ?? Date.now(),
    note: input.note ?? `追加必填：${additions.join('、')}`,
  }
  store.write(input.module, [...(store.read(input.module) ?? []), contract])
  return { ok: true, message: `试行定义${version}已发布，追加必填：${additions.join('、')}`, contract }
}

/** 撤回当前生效试行：只打 withdrawnAt 标记，历史记录与已落盘数据一律不动。 */
export function withdrawTrial(
  store: ContractStore,
  module: string,
  now: number = Date.now(),
): { ok: boolean; message: string } {
  const trials = store.read(module) ?? []
  const index = trials.findIndex((contract) => !contract.withdrawnAt)
  if (index < 0) return { ok: false, message: '当前没有生效中的试行定义' }
  const next = [...trials]
  next[index] = { ...trials[index], withdrawnAt: now }
  store.write(module, next)
  return { ok: true, message: `试行定义${trials[index].version}已撤回，受理恢复基线定义` }
}

/** 打开登记表单时快照受理依据，表单提交时原样带回。 */
export function openForm(
  store: ContractStore,
  module: string,
  now: number = Date.now(),
): FormReceipt {
  const contract = effectiveContract(store, module)
  return {
    module,
    formVersion: contract.version,
    requiredFields: [...contract.requiredFields],
    trial: contract.trial,
    openedAt: now,
  }
}

function missingOf(values: Record<string, string>, required: string[]): string[] {
  return required.filter((field) => !values[field]?.trim())
}

/**
 * 统一受理流水线（水样/气体共用）：
 * 1. 先按表单打开时快照的定义判定，连原定义必填都不满足 → rejected（基线必填提示）；
 * 2. 原定义通过、但与当前实际生效定义冲突（试行新增必填未填）→ held，挂采样复查待补填；
 * 3. 两边都通过 → accepted。
 * 全程不替用户补任何值。
 */
export function acceptSubmission(
  store: ContractStore,
  receipt: FormReceipt,
  values: Record<string, string>,
): AcceptanceOutcome {
  const formContract = contractAt(store, receipt.module, receipt.formVersion)
  const effective = effectiveContract(store, receipt.module)
  const formMissing = missingOf(values, receipt.requiredFields)
  if (formMissing.length) {
    return { kind: 'rejected', version: formContract.version, missing: formMissing, conflict: [] }
  }
  const conflict = missingOf(values, effective.requiredFields)
  if (conflict.length) {
    return { kind: 'held', version: formContract.version, missing: [], conflict, holdFields: conflict }
  }
  return { kind: 'accepted', version: formContract.version, missing: [], conflict: [] }
}
