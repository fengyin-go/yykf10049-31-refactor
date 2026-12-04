/**
 * 观测登记契约重构的端到端核验脚本（node 运行，esbuild 打包后执行）。
 * 用内存 localStorage 替身驱动真实的 local-service / observation-service，
 * 覆盖任务书里的全部受理、试行、复查与导出场景。
 */

// ---- 内存 localStorage 替身，必须在任何业务模块调用前装好 ----
const memory = new Map<string, string>()
globalThis.window = {
  localStorage: {
    getItem: (key: string) => (memory.has(key) ? memory.get(key)! : null),
    setItem: (key: string, value: string) => memory.set(key, String(value)),
    removeItem: (key: string) => memory.delete(key),
    clear: () => memory.clear(),
  },
} as unknown as Window & typeof globalThis

import {
  createEntry,
  exportEntries,
  listEntries,
  resetModule,
  runAction,
} from '@/api/local-service'
import {
  currentContract,
  fillSupplement,
  getContractStore,
  getReviewTodos,
  observationContracts,
  publishObservationTrial,
  snapshotForm,
  startJointPatrol,
  verifyPoint,
  withdrawObservationTrial,
} from '@/api/observation-service'
import { contractAt } from '@/domain/observation/registry'
import { listRows, saveRows, storageKey } from '@/data/local-store'
import * as waterDomain from '@/domain/water_sample'
import * as gasDomain from '@/domain/gas'

let passed = 0
let failed = 0
const failures: string[] = []

function check(name: string, condition: boolean, detail = '') {
  if (condition) {
    passed += 1
    console.log(`  ✓ ${name}`)
  } else {
    failed += 1
    failures.push(`${name} ${detail}`)
    console.error(`  ✗ ${name} ${detail}`)
  }
}

function eq(name: string, actual: unknown, expected: unknown) {
  check(name, JSON.stringify(actual) === JSON.stringify(expected), `实际=${JSON.stringify(actual)} 期望=${JSON.stringify(expected)}`)
}

const WATER_FIELDS = ['水样编号', '采样深度', '浊度值NTU', 'pH值', '负责人', '附注']
const GAS_FIELDS = ['检测位置', '气体类型', '浓度读数', '报警状态', '负责人', '附注']

// ---- 场景 0：基线契约与既有领域导出保持不变 ----
console.log('场景0 基线契约与领域字段不变')
eq('水样字段原名/顺序不变', waterDomain.FIELDS, WATER_FIELDS)
eq('水样基线必填不变', waterDomain.REQUIRED_FIELDS, ['水样编号', '采样深度', '浊度值NTU'])
eq('气体字段原名/顺序不变', gasDomain.FIELDS, GAS_FIELDS)
eq('气体基线必填不变', gasDomain.REQUIRED_FIELDS, ['检测位置', '气体类型', '浓度读数'])
eq('水样动作规则不变', waterDomain.ACTION_RULES, { 水样确认: '已确认', 提交确认: '待确认', 撤回记录: '已撤回' })
eq('气体动作规则不变', gasDomain.ACTION_RULES, { 检测确认: '已确认', 提交确认: '待确认', 撤回记录: '已撤回' })
eq('初始生效定义为基线 v1', currentContract('water_sample').version, 'v1')
eq('气体初始生效定义为基线 v1', currentContract('gas').version, 'v1')
check('空值判定仍是 trim 后为空', waterDomain.validate({ 水样编号: ' ', 采样深度: '1m', 浊度值NTU: '0' }).includes('水样编号'))
check('输入 0 不算空值', !waterDomain.validate({ 水样编号: 'W1', 采样深度: '1m', 浊度值NTU: '0' }).length)

saveRows('water_sample', [])
saveRows('gas', [])
memory.delete('field-sampler:observation-contracts')
memory.delete('field-sampler:review-todos')
memory.delete('field-sampler:joint-patrols')

// ---- 场景 1：不开启试行，浊度留空 → 基线必填提示；填 0 → 可登记 ----
console.log('场景1 无试行时基线必填行为不变')
const rejected = createEntry('water_sample', {
  水样编号: 'W-NO-TURB', 采样深度: '2m', 浊度值NTU: '', pH值: '', 负责人: '', 附注: '',
})
check('浊度留空被拒', rejected.ok === false, rejected.message)
check('提示仍是基线必填文案', rejected.message.includes('缺少必填字段') && rejected.message.includes('浊度值NTU'), rejected.message)
const zero = createEntry('water_sample', {
  水样编号: 'W-ZERO', 采样深度: '2m', 浊度值NTU: '0', pH值: '', 负责人: '', 附注: '',
})
check('浊度填 0 可登记', zero.ok === true, zero.message)
const zeroRow = listRows('water_sample').find((r) => r.水样编号 === 'W-ZERO')!
eq('0 按原值落盘', zeroRow.浊度值NTU, '0')
eq('基线登记带 v1 留痕', zeroRow.定义版本, 'v1')
check('受理定义可读', String(zeroRow.受理定义).includes('基线定义v1'))

// 先确认一笔试行前的历史水样，用于 CSV 比对
const hist = createEntry('water_sample', {
  水样编号: 'W-HIST', 采样深度: '3m', 浊度值NTU: '5', pH值: '7', 负责人: '张三', 附注: '历史',
})
check('历史水样登记成功', hist.ok)
const histId = listRows('water_sample').find((r) => r.水样编号 === 'W-HIST')!.id
check('历史水样可确认', runAction('water_sample', histId, '水样确认').ok)
const csvBeforeTrial = exportEntries('water_sample').content
const headerLine = (csv: string) => csv.replace('﻿', '').split('\n')[0]
const headerBefore = headerLine(csvBeforeTrial)
eq('CSV 表头与试行前一致', headerBefore, ['id', ...WATER_FIELDS, 'status'].map((c) => `"${c}"`).join(','))
check('CSV 不含契约留痕列', !csvBeforeTrial.includes('受理定义') && !csvBeforeTrial.includes('定义版本') && !csvBeforeTrial.includes('采样点号'))

// ---- 场景 2：发布试行（附注必填）再撤回，历史 CSV 逐字段不变 ----
console.log('场景2 试行发布/撤回不改历史 CSV')
const published = publishObservationTrial('water_sample', ['附注'], '附注试行必填')
check('试行发布成功', published.ok, published.message)
eq('试行版本为 v2', currentContract('water_sample').version, 'v2')
eq('试行必填=基线+附注', currentContract('water_sample').requiredFields, [...waterDomain.REQUIRED_FIELDS, '附注'])
const secondPublish = publishObservationTrial('water_sample', ['pH值'])
check('生效试行期间拒绝再发', secondPublish.ok === false)
const withdrawn = withdrawObservationTrial('water_sample')
check('试行可撤回', withdrawn.ok, withdrawn.message)
eq('撤回后恢复基线 v1', currentContract('water_sample').version, 'v1')
const withdrawAgain = withdrawObservationTrial('water_sample')
check('无试行时撤回给出提示', withdrawAgain.ok === false)
// 历史版本仍可追溯
const v2History = contractAt(getContractStore(), 'water_sample', 'v2')
eq('已撤回的 v2 仍可追溯', [v2History.version, !!v2History.withdrawnAt], ['v2', true])
const csvAfterWithdraw = exportEntries('water_sample').content
eq('撤回后 CSV 与试行前逐字段相同', csvAfterWithdraw, csvBeforeTrial)
const histRowAfter = listRows('water_sample').find((r) => r.id === histId)!
eq('历史已确认水样字段未被改动', [histRowAfter.status, histRowAfter.附注, histRowAfter.定义版本], ['已确认', '历史', 'v1'])

// ---- 场景 3：试行前打开的旧表单（两份，第二份留给无气体点位的巡查拦截验证） ----
console.log('场景3 在途旧表单与试行冲突')
const oldReceipt = snapshotForm('water_sample') // 此时无试行，快照 v1
const otherOldReceipt = snapshotForm('water_sample')
eq('旧表单快照为 v1', oldReceipt.formVersion, 'v1')
const trial2 = publishObservationTrial('water_sample', ['附注'])
check('重新发布试行成功', trial2.ok, trial2.message)
eq('当前生效为 v3', currentContract('water_sample').version, 'v3')
const held = createEntry(
  'water_sample',
  { 水样编号: 'W-OLD', 采样深度: '4m', 浊度值NTU: '2', pH值: '', 负责人: '', 附注: '' },
  { receipt: oldReceipt, point: 'POINT-7' },
)
check('冲突件被受理但标记挂起', held.ok === true && held.info === true, held.message)
check('回执明确待补填与来源', held.message.includes('待补填') && held.message.includes('v1'), held.message)
const heldRow = listRows('water_sample').find((r) => r.水样编号 === 'W-OLD')!
eq('挂起件附注保持空值，未凭空补值', heldRow.附注, '')
eq('挂起件记录来源定义 v1', heldRow.定义版本, 'v1')
eq('挂起件采样点号已留痕', heldRow.采样点号, 'POINT-7')
const todosAfterHold = getReviewTodos()
const supplement = todosAfterHold.find((t) => t.entryId === heldRow.id && t.kind === '补填')!
check('复查待办已生成', !!supplement)
eq('待办标清来源 v1/生效 v3', [supplement.sourceVersion, supplement.effectiveVersion], ['v1', 'v3'])
eq('待补字段为附注', supplement.holdFields, ['附注'])
eq('待办状态为待补填', supplement.status, '待补填')
// 提交确认必须被拦
const blocked = runAction('water_sample', heldRow.id, '提交确认')
check('待补填期间提交确认被挂起', blocked.ok === false && blocked.message.includes('采样复查'), blocked.message)

// ---- 场景 4：气体检测不受水样试行影响，独立确认沿用原处理 ----
console.log('场景4 气体检测权限与处理独立')
const gasCreated = createEntry('gas', {
  检测位置: 'POINT-7', 气体类型: 'CH4', 浓度读数: '12%', 报警状态: '正常', 负责人: '', 附注: '',
})
check('水样试行期间气体仍按基线登记（附注可空）', gasCreated.ok, gasCreated.message)
const gasRow = listRows('gas').find((r) => r.检测位置 === 'POINT-7')!
eq('气体记录留痕为基线 v1', gasRow.定义版本, 'v1')
check('气体提交确认不受影响', runAction('gas', gasRow.id, '提交确认').ok)
check('气体检测确认不受影响', runAction('gas', gasRow.id, '检测确认').ok)
eq('气体确认后状态与浓度不变', [listRows('gas').find((r) => r.id === gasRow.id)!.status, listRows('gas').find((r) => r.id === gasRow.id)!.浓度读数], ['已确认', '12%'])
eq('气体始终只有基线契约', observationContracts('gas').map((c) => c.version), ['v1'])

// ---- 场景 5：联合巡查必须先有同点已确认气体；补填→巡查→核验全链路 ----
console.log('场景5 补填、同点联合巡查与核验')
// 另一处无气体确认的点位（同样是试行前的在途旧表单），巡查应被拦
const other = createEntry(
  'water_sample',
  { 水样编号: 'W-OTHER', 采样深度: '1m', 浊度值NTU: '9', pH值: '', 负责人: '', 附注: '' },
  { receipt: otherOldReceipt, point: 'POINT-EMPTY' },
)
check('无气体点位的冲突件同样挂补填', other.info === true, other.message)
const otherTodo = getReviewTodos().find((t) => t.entryId === listRows('water_sample').find((r) => r.水样编号 === 'W-OTHER')!.id)!
const fillOther = fillSupplement(otherTodo.id, { 附注: '补' })
check('无气体点位也能先补填', fillOther.ok, fillOther.message)
const patrolGuard = startJointPatrol(otherTodo.id, '')
check('无同点已确认气体时巡查被拦', patrolGuard.ok === false && patrolGuard.message.includes('已确认的气体检测'), patrolGuard.message)

// 主链路：先补填，再巡查（气体已在场景4确认）
const fill = fillSupplement(supplement.id, { 附注: '现场补录附注' })
check('补填办成', fill.ok, fill.message)
const filledRow = listRows('water_sample').find((r) => r.id === heldRow.id)!
eq('补填值显式写入水样', filledRow.附注, '现场补录附注')
const todoAfterFill = getReviewTodos().find((t) => t.id === supplement.id)!
eq('补填后待办转待巡查', todoAfterFill.status, '待巡查')
// 待补填消失后提交确认放行
check('补填后提交确认放行', runAction('water_sample', heldRow.id, '提交确认').ok)
const patrol = startJointPatrol(supplement.id, '联合巡查结论：同点气体已确认')
check('联合巡查提交成功', patrol.ok, patrol.message)
const todoAfterPatrol = getReviewTodos().find((t) => t.id === supplement.id)!
eq('巡查后待办转待核验', [todoAfterPatrol.status, todoAfterPatrol.kind], ['待核验', '联合巡查'])
const verify = verifyPoint(supplement.id)
check('同点核验办结', verify.ok, verify.message)
const todoDone = getReviewTodos().find((t) => t.id === supplement.id)!
eq('待办最终已办结', [todoDone.status, todoDone.kind], ['已办结', '同点核验'])
const gasFinal = listRows('gas').find((r) => r.id === gasRow.id)!
eq('气体浓度与原确认保持不变', [gasFinal.浓度读数, gasFinal.status], ['12%', '已确认'])
const waterFinal = listRows('water_sample').find((r) => r.id === heldRow.id)!
check('水样全程可追溯提交定义', waterFinal.定义版本 === 'v1' && String(waterFinal.受理定义).includes('v1'))

// ---- 场景 6：撤回试行后，新表单恢复基线受理；历史 CSV 仍稳定 ----
console.log('场景6 撤回后的回归与导出稳定性')
// 对称并发：试行期打开的新表单（快照 v3、附注必填），撤回后提交
const trialFormReceipt = snapshotForm('water_sample')
eq('试行期表单快照 v3', trialFormReceipt.formVersion, 'v3')
check('撤回试行', withdrawObservationTrial('water_sample').ok)
const staleReject = createEntry(
  'water_sample',
  { 水样编号: 'W-STALE', 采样深度: '8m', 浊度值NTU: '1', pH值: '', 负责人: '', 附注: '' },
  { receipt: trialFormReceipt },
)
check('试行期表单按快照定义拦截（浏览器已标注必填）', staleReject.ok === false && staleReject.message.includes('附注'), staleReject.message)
const staleOk = createEntry(
  'water_sample',
  { 水样编号: 'W-STALE2', 采样深度: '8m', 浊度值NTU: '1', pH值: '', 负责人: '', 附注: '补录' },
  { receipt: trialFormReceipt },
)
check('试行期表单填齐后仍可受理，留痕为其来源版本', staleOk.ok && listRows('water_sample').find((r) => r.水样编号 === 'W-STALE2')!.定义版本 === 'v3')
const afterWithdraw = createEntry('water_sample', {
  水样编号: 'W-AFTER', 采样深度: '6m', 浊度值NTU: '3', pH值: '', 负责人: '', 附注: '',
})
check('撤回后附注可空、按基线登记', afterWithdraw.ok, afterWithdraw.message)
eq('新记录按 v1 受理', listRows('water_sample').find((r) => r.水样编号 === 'W-AFTER')!.定义版本, 'v1')
const finalCsv = exportEntries('water_sample').content
check('最终 CSV 表头仍是原字段', headerLine(finalCsv) === headerBefore)
check('最终 CSV 仍无留痕列', !finalCsv.includes('受理定义') && !finalCsv.includes('采样点号'))
// 历史行逐字段仍在
const histFinal = listRows('water_sample').find((r) => r.id === histId)!
eq('历史已确认水样终态不变', [histFinal.status, histFinal.水样编号, histFinal.浊度值NTU, histFinal.附注], ['已确认', 'W-HIST', '5', '历史'])

// ---- 场景 7：非观测模块行为不回归 ----
console.log('场景7 通用模块与查询不回归')
resetModule('location')
const locList = listEntries('location')
check('通用模块列表可读', locList.total === 3)
const locCsv = exportEntries('location').content
check('通用模块 CSV 表头不变', headerLine(locCsv) === '"id","点位编号","经纬度值","海拔高度","地形描述","负责人","附注","status"')
const filtered = listEntries('water_sample', { 水样编号: 'W-HIST' })
check('筛选查询仍生效', filtered.total === 1 && filtered.items[0].id === histId)

// ---- 汇总 ----
console.log(`\n结果：${passed} 通过 / ${failed} 失败`)
if (failed) {
  console.error('失败项：\n - ' + failures.join('\n - '))
  process.exit(1)
}
console.log('全部核验通过')
void storageKey
