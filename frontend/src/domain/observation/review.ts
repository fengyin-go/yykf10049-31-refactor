/**
 * 采样复查工作流（纯函数，存储由 local-service 注入）：
 * 补填 → 联合巡查 → 同点核验三段流转，气体检测自身的确认动作不经过这里。
 */

import type { EntryRow } from '@/data/types'
import type { JointPatrol, ReviewTodo } from './review-types'

export type ReviewStore = {
  readTodos(): ReviewTodo[]
  writeTodos(todos: ReviewTodo[]): void
  readPatrols(): JointPatrol[]
  writePatrols(patrols: JointPatrol[]): void
}

export type RowLookup = (module: string) => EntryRow[]

function nextId(items: { id: number }[]): number {
  return items.reduce((max, item) => Math.max(max, Number(item.id) || 0), 0) + 1
}

export function listTodos(store: ReviewStore): ReviewTodo[] {
  return [...store.readTodos()].sort((a, b) => a.createdAt - b.createdAt)
}

export function listPatrols(store: ReviewStore): JointPatrol[] {
  return [...store.readPatrols()].sort((a, b) => a.createdAt - b.createdAt)
}

export function openSupplements(store: ReviewStore, module: string, entryId: number): ReviewTodo[] {
  return store
    .readTodos()
    .filter((todo) => todo.module === module && todo.entryId === entryId && todo.kind === '补填' && todo.status === '待补填')
}

/** 该水样是否还有未办结的补填：有则提交确认必须挂起。 */
export function hasOpenSupplement(store: ReviewStore, module: string, entryId: number): boolean {
  return openSupplements(store, module, entryId).length > 0
}

export type CreateSupplementInput = {
  module: string
  entryId: number
  point: string
  holdFields: string[]
  sourceVersion: string
  effectiveVersion: string
  reason: string
  now?: number
}

/** 试行冲突落一条补填待办；同一记录同一批字段不重复建单。 */
export function createSupplementTodo(store: ReviewStore, input: CreateSupplementInput): ReviewTodo {
  const todos = store.readTodos()
  const existing = todos.find(
    (todo) =>
      todo.module === input.module &&
      todo.entryId === input.entryId &&
      todo.status === '待补填' &&
      todo.holdFields.join('|') === input.holdFields.join('|'),
  )
  if (existing) return existing
  const now = input.now ?? Date.now()
  const todo: ReviewTodo = {
    id: nextId(todos),
    kind: '补填',
    status: '待补填',
    module: input.module,
    entryId: input.entryId,
    point: input.point,
    holdFields: [...input.holdFields],
    sourceVersion: input.sourceVersion,
    effectiveVersion: input.effectiveVersion,
    reason: input.reason,
    createdAt: now,
    updatedAt: now,
  }
  store.writeTodos([...todos, todo])
  return todo
}

export type FillResult = { ok: boolean; message: string; todo?: ReviewTodo }

/**
 * 补填办成：写入用户显式提供的值（不替用户凭空补值），待办转「待巡查」，
 * 等同点联合巡查完成后再核验。
 */
export function completeSupplement(
  store: ReviewStore,
  todoId: number,
  fills: Record<string, string>,
  now: number = Date.now(),
): FillResult {
  const todos = store.readTodos()
  const index = todos.findIndex((todo) => todo.id === todoId)
  if (index < 0) return { ok: false, message: '没有找到这条采样复查待办' }
  const todo = todos[index]
  if (todo.kind !== '补填' || todo.status !== '待补填') {
    return { ok: false, message: '该待办不在待补填状态，不能重复办理' }
  }
  const blank = todo.holdFields.filter((field) => !fills[field]?.trim())
  if (blank.length) {
    return { ok: false, message: `补填字段仍为空：${blank.join('、')}` }
  }
  const nextTodo: ReviewTodo = { ...todo, status: '待巡查', updatedAt: now }
  const next = [...todos]
  next[index] = nextTodo
  store.writeTodos(next)
  return { ok: true, message: `水样 ${todo.entryId} 补填已办成，等待同点联合巡查`, todo: nextTodo }
}

/**
 * 提交联合巡查：必须存在同点且已确认的气体检测；独立的气体确认仍走原工作台动作，
 * 本函数只读取确认结果，不改任何气体记录。
 */
export function submitJointPatrol(
  store: ReviewStore,
  lookup: RowLookup,
  todoId: number,
  result: string,
  now: number = Date.now(),
): { ok: boolean; message: string; patrol?: JointPatrol } {
  const todos = store.readTodos()
  const todo = todos.find((item) => item.id === todoId)
  if (!todo) return { ok: false, message: '没有找到这条采样复查待办' }
  if (todo.kind !== '补填' || todo.status !== '待巡查') {
    return { ok: false, message: '补填未办成或已办结，暂不能提交联合巡查' }
  }
  const water = lookup(todo.module).find((row) => Number(row.id) === todo.entryId)
  if (!water) return { ok: false, message: '关联水样已不存在，无法联合巡查' }
  const point = todo.point || String(water.采样点号 ?? '')
  if (!point) return { ok: false, message: '该水样没有采样点号留痕，无法匹配同点气体检测' }
  const gas = lookup('gas').find(
    (row) => String(row.检测位置 ?? '') === point && row.status === '已确认',
  )
  if (!gas) {
    return { ok: false, message: `同点「${point}」还没有已确认的气体检测，请先办理检测确认` }
  }
  const patrols = store.readPatrols()
  const patrol: JointPatrol = {
    id: nextId(patrols),
    point,
    waterEntryId: todo.entryId,
    gasEntryId: Number(gas.id),
    reviewTodoId: todo.id,
    status: '待核验',
    result: result.trim() || '同点联合巡查完成，结果留待补水样证明后核验',
    createdAt: now,
  }
  store.writePatrols([...patrols, patrol])
  const nextTodo: ReviewTodo = {
    ...todo,
    kind: '联合巡查',
    status: '待核验',
    patrolId: patrol.id,
    updatedAt: now,
  }
  store.writeTodos(todos.map((item) => (item.id === todo.id ? nextTodo : item)))
  return { ok: true, message: `同点「${point}」联合巡查已提交，留待补水样证明后核验`, patrol }
}

/**
 * 同点核验：凭原联合巡查记录办结，不重测、不改气体浓度与原确认。
 */
export function verifyAtPoint(
  store: ReviewStore,
  todoId: number,
  now: number = Date.now(),
): { ok: boolean; message: string; patrol?: JointPatrol } {
  const todos = store.readTodos()
  const todo = todos.find((item) => item.id === todoId)
  if (!todo) return { ok: false, message: '没有找到这条采样复查待办' }
  if (todo.status !== '待核验' || !todo.patrolId) {
    return { ok: false, message: '联合巡查尚未完成，不能办理同点核验' }
  }
  const patrols = store.readPatrols()
  const patrolIndex = patrols.findIndex((item) => item.id === todo.patrolId)
  if (patrolIndex < 0) return { ok: false, message: '关联的联合巡查记录不存在' }
  const patrol = { ...patrols[patrolIndex], status: '已核验' as const, verifiedAt: now }
  store.writePatrols(patrols.map((item, i) => (i === patrolIndex ? patrol : item)))
  const nextTodo: ReviewTodo = {
    ...todo,
    kind: '同点核验',
    status: '已办结',
    updatedAt: now,
  }
  store.writeTodos(todos.map((item) => (item.id === todo.id ? nextTodo : item)))
  return { ok: true, message: `同点「${patrol.point}」核验办结，气体浓度沿用原检测确认`, patrol }
}
