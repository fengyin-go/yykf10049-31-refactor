<template>
  <section class="page" :data-module="meta.key">
    <header class="page-head">
      <div>
        <h2>{{ meta.name }}</h2>
        <p class="page-desc">{{ meta.desc }}</p>
      </div>
      <div class="page-actions">
        <button class="btn primary" data-testid="open-create" type="button" @click="openCreate">
          登记{{ meta.entity }}
        </button>
        <button class="btn" data-testid="export" type="button" @click="exportRows">
          导出{{ meta.name }}清单
        </button>
      </div>
    </header>

    <div v-if="isObservation" class="trial-panel" data-testid="trial-panel">
      <div class="trial-head">
        <strong>受理定义</strong>
        <span :data-testid="`effective-version`">当前生效：{{ effective.label }}（{{ effective.version }}）</span>
        <span v-if="isWaterSample" class="trial-desc">维护者调整录入项前先发布字段试行，并核对浏览器里在途的登记表单。</span>
      </div>
      <ul class="trial-list">
        <li v-for="contract in contracts" :key="contract.version" :data-testid="`contract-line-${contract.version}`">
          {{ contract.label }} {{ contract.version }}｜必填：{{ contract.requiredFields.join('、') }}
          <em v-if="contract.withdrawnAt">（已撤回）</em>
          <em v-else-if="contract.trial">（试行生效中）</em>
        </li>
      </ul>
      <form v-if="isWaterSample" class="trial-form" @submit.prevent="publishTrialDraft">
        <span class="trial-label">试行追加必填：</span>
        <label v-for="field in optionalFields" :key="field" class="trial-check">
          <input type="checkbox" v-model="trialAddRequired" :value="field" :data-testid="`trial-check-${field}`" />
          {{ field }}
        </label>
        <button class="btn" data-testid="publish-trial" type="submit">发布试行</button>
        <button class="btn ghost" data-testid="withdraw-trial" type="button" @click="withdrawTrialDraft">撤回试行</button>
      </form>
    </div>

    <div class="stat-row">
      <article v-for="item in stats" :key="item.label" class="stat-card">
        <span class="stat-label">{{ item.label }}</span>
        <strong class="stat-value">{{ item.value }}</strong>
      </article>
    </div>

    <p class="status-legend">
      <span v-for="item in statusSummary" :key="item.status" class="legend-item">
        {{ item.status }}：{{ item.count }}
      </span>
    </p>

    <form class="filter-bar" @submit.prevent="reload">
      <label v-for="field in filterFields" :key="field" class="filter-item">
        <span>{{ field }}</span>
        <input v-model="filters[field]" :data-testid="`filter-${field}`" :placeholder="`按${field}检索`" />
      </label>
      <button class="btn" data-testid="query" type="submit">查询</button>
      <button class="btn ghost" data-testid="reset" type="button" @click="resetFilters">重置条件</button>
    </form>

    <div class="table-scroll"><table class="data-table">
      <thead>
        <tr>
          <th v-for="column in meta.fields" :key="column">{{ column }}</th>
          <th>当前状态</th>
          <th>可执行动作</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="String(row.id)" :data-testid="`row-${row.id}`" :data-status="String(row.status)">
          <td v-for="column in meta.fields" :key="column">{{ row[column] ?? '—' }}</td>
          <td>
            {{ row.status }}
            <small v-if="row.受理定义" class="source-tag" :data-testid="`source-${row.id}`" :title="`提交时受理定义：${row.定义版本}`">
              （{{ row.受理定义 }}）
            </small>
          </td>
          <td class="row-actions">
            <button
              v-for="action in meta.actions"
              :key="action"
              class="link"
              type="button"
              :data-testid="`action-${row.id}-${action}`"
              @click="runAction(action, row)"
            >
              {{ action }}
            </button>
          </td>
        </tr>
        <tr v-if="!rows.length">
          <td :colspan="meta.fields.length + 2" class="empty-state">
            暂无{{ meta.name }}数据，可先登记{{ meta.entity }}
          </td>
        </tr>
      </tbody>
    </table></div>

    <div v-if="showCreate" class="modal-backdrop" data-testid="create-modal">
      <form class="modal" @submit.prevent="submitCreate">
        <h3>登记{{ meta.entity }}</h3>
        <p v-if="isObservation" class="page-desc" data-testid="form-receipt">
          本表单按 {{ formReceipt?.trial ? '试行' : '基线' }}定义 {{ formReceipt?.formVersion }} 受理（打开时快照）
        </p>
        <label v-for="field in meta.fields" :key="field" class="create-field">
          <span>{{ field }}<em v-if="isRequired(field)" class="required-mark">*</em></span>
          <input v-model="createValues[field]" :data-testid="`create-${field}`" :required="isRequired(field)" />
        </label>
        <label v-if="isObservation" class="create-field">
          <span>采样点号（同点巡查内部留痕，不进CSV）</span>
          <input v-model="pointValue" data-testid="create-point" />
        </label>
        <div class="page-actions">
          <button class="btn" type="button" @click="showCreate = false">取消</button>
          <button class="btn primary" data-testid="submit-create" type="submit" :disabled="creating">
            {{ creating ? '提交中…' : '确认登记' }}
          </button>
        </div>
      </form>
    </div>

    <footer class="page-foot">
      <span>共 {{ total }} 条{{ meta.name }}记录</span>
      <span v-if="errorMessage" class="error-text" data-testid="error-message">{{ errorMessage }}</span>
      <span v-if="infoMessage" class="info-text" data-testid="info-message">{{ infoMessage }}</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import {
  createEntry,
  downloadEntries,
  listEntries,
  moduleMeta,
  runAction as applyAction,
} from '@/api/local-service'
import {
  currentContract,
  isObservationModule,
  observationContracts,
  publishObservationTrial,
  snapshotForm,
  withdrawObservationTrial,
} from '@/api/observation-service'
import type { FormReceipt, ObservationContract } from '@/domain/observation/contract'
import type { EntryRow } from '@/data/types'

const props = defineProps<{ moduleKey: string }>()
const meta = moduleMeta(props.moduleKey)
const rows = ref<EntryRow[]>([])
const total = ref(0)
const errorMessage = ref('')
const infoMessage = ref('')
const filters = ref<Record<string, string>>({})
const filterFields = meta.fields.slice(0, 3)
const showCreate = ref(false)
const creating = ref(false)
const createValues = ref<Record<string, string>>({})
const pointValue = ref('')
const formReceipt = ref<FormReceipt | null>(null)

const isObservation = isObservationModule(meta.key)
const isWaterSample = meta.key === 'water_sample'
const contracts = ref<ObservationContract[]>(isObservation ? observationContracts(meta.key) : [])
const effective = computed<ObservationContract>(() =>
  isObservation ? currentContract(meta.key) : ({} as ObservationContract),
)
const optionalFields = computed(() =>
  isObservation
    ? meta.fields.filter((field) => !currentContract(meta.key).requiredFields.includes(field))
    : [],
)
const trialAddRequired = ref<string[]>([])

const stats = computed(() => [
  { label: meta.metrics[0], value: total.value },
  { label: meta.metrics[1], value: rows.value.filter((row) => row.status === meta.statuses[1]).length },
  {
    label: meta.metrics[2],
    value: rows.value.filter((row) => row.status === (meta.statuses.includes('已确认') ? '已确认' : meta.statuses[meta.statuses.length - 1])).length,
  },
])
const statusSummary = computed(() =>
  meta.statuses.map((status) => ({
    status,
    count: rows.value.filter((row) => String(row.status) === status).length,
  })),
)

function isRequired(field: string): boolean {
  if (isObservation && formReceipt.value) {
    return formReceipt.value.requiredFields.includes(field)
  }
  // 非观测模块保持原行为：前三个字段必填。
  return meta.fields.slice(0, 3).includes(field)
}

function resetFilters() {
  filters.value = {}
  void reload()
}

async function exportRows() {
  errorMessage.value = ''
  try {
    await downloadEntries(meta.key, filters.value)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '导出失败'
  }
}

function refreshContracts() {
  if (isObservation) contracts.value = observationContracts(meta.key)
}

function publishTrialDraft() {
  errorMessage.value = ''
  infoMessage.value = ''
  if (!trialAddRequired.value.length) {
    errorMessage.value = '请至少勾选一个追加必填字段'
    return
  }
  const result = publishObservationTrial(meta.key, [...trialAddRequired.value])
  if (!result.ok) {
    errorMessage.value = result.message
    return
  }
  infoMessage.value = result.message
  trialAddRequired.value = []
  refreshContracts()
}

function withdrawTrialDraft() {
  errorMessage.value = ''
  infoMessage.value = ''
  const result = withdrawObservationTrial(meta.key)
  if (!result.ok) {
    errorMessage.value = result.message
    return
  }
  infoMessage.value = result.message
  refreshContracts()
}

function openCreate() {
  createValues.value = Object.fromEntries(meta.fields.map((field) => [field, '']))
  pointValue.value = ''
  // 在途表单：打开瞬间快照实际生效的受理定义，提交时原样带回，期间换版不影响本表单。
  formReceipt.value = isObservation ? snapshotForm(meta.key) : null
  errorMessage.value = ''
  infoMessage.value = ''
  showCreate.value = true
}

async function submitCreate() {
  creating.value = true
  errorMessage.value = ''
  infoMessage.value = ''
  try {
    const result = await createEntry(meta.key, createValues.value, {
      receipt: formReceipt.value,
      point: isObservation ? pointValue.value : undefined,
    })
    if (!result.ok) throw new Error(result.message)
    if (result.info) infoMessage.value = result.message
    showCreate.value = false
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '登记失败'
  } finally {
    creating.value = false
  }
}

async function runAction(action: string, row: EntryRow) {
  errorMessage.value = ''
  infoMessage.value = ''
  try {
    const result = await applyAction(meta.key, Number(row.id), action)
    if (!result.ok) throw new Error(result.message)
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '操作失败'
  }
}

let requestNumber = 0
async function reload() {
  const current = ++requestNumber
  errorMessage.value = ''
  try {
    const payload = await listEntries(meta.key, filters.value)
    if (current !== requestNumber) return
    rows.value = payload.items
    total.value = payload.total
    refreshContracts()
  } catch (error) {
    if (current === requestNumber) errorMessage.value = error instanceof Error ? error.message : '业务列表读取失败'
  }
}

onMounted(reload)
</script>
