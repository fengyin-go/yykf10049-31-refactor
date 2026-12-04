/**
 * 观测登记契约：水样采集与气体检测共用的受理定义。
 *
 * 契约只描述「用哪些字段、哪些必填、走哪些状态/动作」；字段原名、顺序与空值判定
 * （trim 后为空）与历史保持一致，CSV 仍按工作台元数据里的字段清单导出。
 */

export type ObservationContract = {
  /** 模块键，与工作台 modules.ts 对齐。 */
  module: string
  /** 语义版本号：v1 是基线（试行前）定义，试行从 v2 起逐版递增。 */
  version: string
  /** 展示名，如「基线定义」「试行第1版」。 */
  label: string
  /** 字段原名与顺序，必须与基线一致。 */
  fields: string[]
  /** 当前版本的必填字段，只允许在基线必填集合上追加。 */
  requiredFields: string[]
  /** 状态顺序与动作目标，沿用原工作台配置。 */
  statuses: string[]
  actionRules: Record<string, string>
  /** 基线版本固定为 v1，试行版本均带 trial 标记。 */
  trial: boolean
  /** 试行发布/撤回的时间戳（ms）；基线没有发布时间。 */
  publishedAt?: number
  withdrawnAt?: number
  /** 发布说明，方便复查页核对。 */
  note?: string
}

/** 打开登记表单时快照下来的受理依据，随创建请求一起提交。 */
export type FormReceipt = {
  module: string
  /** 表单打开时实际生效的契约版本。 */
  formVersion: string
  /** 表单打开时该版本要求的必填字段（快照，避免试行期间被换版）。 */
  requiredFields: string[]
  trial: boolean
  openedAt: number
}

/** 受理结论。 */
export type AcceptanceOutcome =
  | { kind: 'accepted'; version: string; missing: string[]; conflict: string[] }
  | { kind: 'rejected'; version: string; missing: string[]; conflict: string[] }
  | { kind: 'held'; version: string; missing: string[]; conflict: string[]; holdFields: string[] }
