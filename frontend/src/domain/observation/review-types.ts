/**
 * 采样复查待办与同点联合巡查的状态模型。
 *
 * 待办来源只有两类，均由受理流水线/复查动作显式产生，绝不凭空补值：
 * - 补填：试行定义与旧表单并发，按实际生效定义缺字段时挂起；
 * - 联合巡查：水样试行引入的待补水样，先完成同点气体检测确认后留待核验。
 */

export type ReviewTodoKind = '补填' | '联合巡查' | '同点核验'

export type ReviewTodoStatus = '待补填' | '待巡查' | '待核验' | '已办结'

export type ReviewTodo = {
  id: number
  kind: ReviewTodoKind
  status: ReviewTodoStatus
  module: string
  /** 关联的观测记录编号（水样或气体检测）。 */
  entryId: number
  /** 同点匹配用的采样点号（来自记录的内部留痕，不进 CSV）。 */
  point: string
  /** 待补字段；联合巡查/核验类为空数组。 */
  holdFields: string[]
  /** 提交时表单实际使用的定义版本，便于标清来源。 */
  sourceVersion: string
  /** 当前实际生效的定义版本。 */
  effectiveVersion: string
  reason: string
  createdAt: number
  updatedAt: number
  /** 办结关联的联合巡查编号（如有）。 */
  patrolId?: number
}

export type PatrolStatus = '待核验' | '已核验'

export type JointPatrol = {
  id: number
  point: string
  waterEntryId: number
  gasEntryId: number
  reviewTodoId: number
  status: PatrolStatus
  /** 巡查完成时的结论，补填办成后凭它做同点核验。 */
  result: string
  createdAt: number
  verifiedAt?: number
}
