<template>
  <section class="page" data-module="review">
    <header class="page-head">
      <div>
        <h2>采样复查</h2>
        <p class="page-desc">
          试行定义与在途表单的冲突在这里挂补填、办联合巡查与同点核验；所有待办都标清来源定义，不替记录凭空补值。
        </p>
      </div>
      <div class="page-actions">
        <button class="btn" type="button" data-testid="refresh-review" @click="reload">刷新待办</button>
      </div>
    </header>

    <div class="stat-row">
      <article class="stat-card">
        <span class="stat-label">待补填</span>
        <strong class="stat-value" data-testid="count-fill">{{ counts.fill }}</strong>
      </article>
      <article class="stat-card">
        <span class="stat-label">待巡查/核验</span>
        <strong class="stat-value" data-testid="count-patrol">{{ counts.patrol }}</strong>
      </article>
      <article class="stat-card">
        <span class="stat-label">已办结</span>
        <strong class="stat-value" data-testid="count-done">{{ counts.done }}</strong>
      </article>
    </div>

    <h3 class="section-title">受理定义试行情况</h3>
    <div class="table-scroll"><table class="data-table">
      <thead>
        <tr><th>模块</th><th>版本</th><th>名称</th><th>必填字段</th><th>状态</th><th>说明</th></tr>
      </thead>
      <tbody>
        <tr v-for="contract in contracts" :key="`${contract.module}-${contract.version}`" :data-testid="`contract-${contract.module}-${contract.version}`">
          <td>{{ contract.module === 'water_sample' ? '水样采集' : '气体检测' }}</td>
          <td>{{ contract.version }}</td>
          <td>{{ contract.label }}</td>
          <td>{{ contract.requiredFields.join('、') }}</td>
          <td>{{ contract.withdrawnAt ? `已撤回（${formatTime(contract.withdrawnAt)}）` : contract.trial ? '试行生效中' : '基线' }}</td>
          <td>{{ contract.note ?? '—' }}</td>
        </tr>
      </tbody>
    </table></div>

    <h3 class="section-title">复查待办</h3>
    <div class="table-scroll"><table class="data-table">
      <thead>
        <tr>
          <th>待办</th><th>模块记录</th><th>采样点号</th><th>状态</th>
          <th>待补字段</th><th>来源定义</th><th>生效定义</th><th>原因</th><th>办理</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="todo in todos" :key="todo.id" :data-testid="`todo-${todo.id}`" :data-status="todo.status">
          <td>#{{ todo.id }} {{ todo.kind }}</td>
          <td>{{ todo.module === 'water_sample' ? '水样' : '气体检测' }} #{{ todo.entryId }}</td>
          <td>{{ todo.point || '—' }}</td>
          <td>{{ todo.status }}</td>
          <td>{{ todo.holdFields.length ? todo.holdFields.join('、') : '—' }}</td>
          <td>{{ todo.sourceVersion }}</td>
          <td>{{ todo.effectiveVersion }}</td>
          <td>{{ todo.reason }}</td>
          <td class="row-actions">
            <template v-if="todo.status === '待补填'">
              <button class="link" type="button" :data-testid="`open-fill-${todo.id}`" @click="openFill(todo)">补填</button>
            </template>
            <template v-else-if="todo.status === '待巡查'">
              <button class="link" type="button" :data-testid="`patrol-${todo.id}`" @click="doPatrol(todo)">提交联合巡查</button>
            </template>
            <template v-else-if="todo.status === '待核验'">
              <button class="link" type="button" :data-testid="`verify-${todo.id}`" @click="doVerify(todo)">同点核验</button>
            </template>
            <span v-else>已办结</span>
          </td>
        </tr>
        <tr v-if="!todos.length">
          <td colspan="9" class="empty-state">暂无采样复查待办</td>
        </tr>
      </tbody>
    </table></div>

    <h3 class="section-title">同点联合巡查记录</h3>
    <div class="table-scroll"><table class="data-table">
      <thead>
        <tr><th>巡查</th><th>采样点号</th><th>水样</th><th>气体检测</th><th>状态</th><th>巡查结论</th><th>核验时间</th></tr>
      </thead>
      <tbody>
        <tr v-for="patrol in patrols" :key="patrol.id" :data-testid="`patrol-row-${patrol.id}`">
          <td>#{{ patrol.id }}</td>
          <td>{{ patrol.point }}</td>
          <td>#{{ patrol.waterEntryId }}</td>
          <td>#{{ patrol.gasEntryId }}（沿用原检测确认）</td>
          <td>{{ patrol.status }}</td>
          <td>{{ patrol.result }}</td>
          <td>{{ patrol.verifiedAt ? formatTime(patrol.verifiedAt) : '—' }}</td>
        </tr>
        <tr v-if="!patrols.length">
          <td colspan="7" class="empty-state">暂无联合巡查记录</td>
        </tr>
      </tbody>
    </table></div>

    <div v-if="fillTarget" class="modal-backdrop" data-testid="fill-modal">
      <form class="modal" @submit.prevent="submitFill">
        <h3>补填水样 #{{ fillTarget.entryId }}（待办 #{{ fillTarget.id }}）</h3>
        <p class="page-desc">来源定义 {{ fillTarget.sourceVersion }}，生效定义 {{ fillTarget.effectiveVersion }}；只接受显式补录的值。</p>
        <label v-for="field in fillTarget.holdFields" :key="field" class="create-field">
          <span>{{ field }}</span>
          <input v-model="fillValues[field]" :data-testid="`fill-${field}`" />
        </label>
        <div class="page-actions">
          <button class="btn" type="button" @click="fillTarget = null">取消</button>
          <button class="btn primary" data-testid="submit-fill" type="submit">确认补填</button>
        </div>
      </form>
    </div>

    <footer class="page-foot">
      <span>补填、巡查与核验全程留痕；撤回试行不会改动任何已落盘观测。</span>
      <span v-if="errorMessage" class="error-text" data-testid="review-error">{{ errorMessage }}</span>
      <span v-if="infoMessage" class="info-text" data-testid="review-info">{{ infoMessage }}</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import {
  fillSupplement,
  getContractStore,
  getJointPatrols,
  getReviewStore,
  startJointPatrol,
  verifyPoint,
} from '@/api/observation-service'
import { listContracts } from '@/domain/observation/registry'
import type { ObservationContract } from '@/domain/observation/contract'
import type { JointPatrol, ReviewTodo } from '@/domain/observation/review-types'

const todos = ref<ReviewTodo[]>([])
const patrols = ref<JointPatrol[]>([])
const contracts = ref<ObservationContract[]>([])
const errorMessage = ref('')
const infoMessage = ref('')
const fillTarget = ref<ReviewTodo | null>(null)
const fillValues = ref<Record<string, string>>({})

const counts = computed(() => ({
  fill: todos.value.filter((todo) => todo.status === '待补填').length,
  patrol: todos.value.filter((todo) => todo.status === '待巡查' || todo.status === '待核验').length,
  done: todos.value.filter((todo) => todo.status === '已办结').length,
}))

function formatTime(ts: number): string {
  return new Date(ts).toLocaleString('zh-CN', { hour12: false })
}

function reload() {
  todos.value = [...getReviewStore().readTodos()].sort((a, b) => b.createdAt - a.createdAt)
  patrols.value = getJointPatrols()
  const store = getContractStore()
  contracts.value = [...listContracts(store, 'water_sample'), ...listContracts(store, 'gas')]
}

function openFill(todo: ReviewTodo) {
  fillTarget.value = todo
  fillValues.value = Object.fromEntries(todo.holdFields.map((field) => [field, '']))
  errorMessage.value = ''
}

function submitFill() {
  if (!fillTarget.value) return
  const result = fillSupplement(fillTarget.value.id, { ...fillValues.value })
  if (!result.ok) {
    errorMessage.value = result.message
    return
  }
  infoMessage.value = result.message
  fillTarget.value = null
  reload()
}

function doPatrol(todo: ReviewTodo) {
  errorMessage.value = ''
  const result = startJointPatrol(todo.id, '')
  if (!result.ok) {
    errorMessage.value = result.message
    return
  }
  infoMessage.value = result.message
  reload()
}

function doVerify(todo: ReviewTodo) {
  errorMessage.value = ''
  const result = verifyPoint(todo.id)
  if (!result.ok) {
    errorMessage.value = result.message
    return
  }
  infoMessage.value = result.message
  reload()
}

onMounted(reload)
</script>
