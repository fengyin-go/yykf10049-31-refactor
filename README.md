# 野外采样本

野外采样员离线记录采样点位和样品编号，封袋后拍照留证，回网后核对本机留存记录并同步提交。

界面使用 Vue 3 + Vite + TypeScript。业务数据由
`frontend/src/data/` 下的本地数据层提供：首次打开用示例数据播种，之后的登记、筛选与状态流转
结果都持久化在浏览器 `localStorage` 里，刷新或重开浏览器都还在。dev server 已关掉自动打开页面，
启动后按终端打印的地址手工打开。

## 目录结构

```text
.
├── frontend/                 Vue 3 + Vite + TypeScript 前端（唯一运行单元）
│   ├── src/views/WorkbenchView.vue|tsx  全部模块共享工作台
│   ├── src/domain/           每个模块独立数据计算与状态逻辑
│   ├── src/api/local-service.ts   本地数据服务：列表、筛选、动作流转、导出
│   ├── src/data/             模块元数据 / 示例数据 / localStorage 持久化
│   └── vite.config.ts        dev server 配置（open: false，无 /api 代理）
├── .gitignore
└── docker-compose.yml
```

## 启动

```bash
cd frontend
npm ci
npm run dev
```

前端默认监听 `http://127.0.0.1:5173/`，dev server 不会自动打开浏览器，需要自己访问。

生产构建：

```bash
cd frontend
npm run build
```

端到端核验（用内存 localStorage 跑通受理、试行、复查与导出的全部场景，无需浏览器）：

```bash
cd frontend
npm run verify
```

## 观测登记契约（水样采集 / 气体检测）

水样采集与气体检测共用一套登记契约与发布流水线，代码集中在
`frontend/src/domain/observation/` 与 `frontend/src/api/observation-service.ts`：

- `contract.ts` / `registry.ts`：契约声明与登记表。基线定义固定为 `v1`，字段原名、顺序与
  trim 空值判定不变；试行定义只追加（含撤回时间戳），任意时刻最多一版试行生效，可撤回且
  撤回不改写历史版本，已确认/已落盘观测永远按提交时的定义读写、查询与导出。
- `review.ts` / `review-types.ts`：采样复查待办与同点联合巡查的纯函数状态模型
  （补填 → 联合巡查 → 同点核验）。
- 每条水样/气体记录落盘 `受理定义`、`定义版本`（必要时含内部 `采样点号`）留痕；这些留痕
  不进 CSV、不占字段列，CSV 表头与内容与试行前逐字段一致。
- 在途表单在打开瞬间快照受理定义（`FormReceipt`）：提交时先按表单来源定义判定必填，
  再与当前生效定义比对——冲突只挂采样复查待补填并标清来源，绝不凭空补值；待补填未办结前
  「提交确认」被拦截。
- 气体检测不挂试行：登记、提交确认、检测确认的动作与权限完全沿用基线；同点联合巡查只读取
  已确认的气体检测结果，不修改气体记录。
- 试行/复查数据独立持久化在 `localStorage`：`field-sampler:observation-contracts`、
  `field-sampler:review-todos`、`field-sampler:joint-patrols`，与业务条目
  `field-sampler:entries` 分开存放。

## 业务模块

| 模块 | 目录 | 业务对象 | 主要字段 |
| --- | --- | --- | --- |
| 采样点位 | `location` | 采样点位 | 点位编号、经纬度值、海拔高度 |
| 样品登记 | `specimen` | 样品 | 样品编号、样品类型、采集深度 |
| 封袋记录 | `bag` | 封袋 | 封袋编号、含样品数、封袋时间 |
| 现场拍照 | `photo` | 照片 | 照片编号、拍摄时间、拍摄对象 |
| 路线记录 | `route` | 路线 | 路线编号、起点坐标、终点坐标 |
| 环境条件 | `env_cond` | 环境条件 | 记录时间、温度读数、湿度读数 |
| 地层描述 | `stratum` | 地层 | 描述编号、地层深度、岩性类型 |
| 工具管理 | `tool` | 工具 | 工具名称、规格型号、领用状态 |
| 污染防控 | `contamination` | 污染防控 | 防控编号、风险类型、防控措施 |
| 流转链条 | `chain` | 流转 | 流转编号、样品编号、交接人员 |
| 标签打印 | `label` | 标签 | 标签编号、标签格式、打印数量 |
| 保存条件 | `preserve` | 保存条件 | 条件编号、温度范围、湿度范围 |
| 出发清单 | `checklist` | 出发清单 | 清单编号、任务区域、装备项目 |
| 回网同步 | `sync` | 回网同步 | 同步批次、同步时间、同步条数 |
| 平行样品 | `duplicate` | 平行样 | 平行编号、原始样品、采样比例 |
| 盲样插入 | `blind` | 盲样 | 盲样编号、插入批次、插入位置 |
| 钻孔记录 | `borehole` | 钻孔 | 钻孔编号、开孔直径、终孔深度 |
| 水样采集 | `water_sample` | 水样 | 水样编号、采样深度、浊度值NTU |
| 气体检测 | `gas` | 气体检测 | 检测位置、气体类型、浓度读数 |
| 地质素描 | `geo_desc` | 地质素描 | 素描编号、素描对象、岩石类型 |

## 约定

- 所有模块共享 `frontend/src/views/WorkbenchView.vue|tsx`，读写统一走
  `frontend/src/api/local-service.ts`。
- 字段、状态、动作与流转目标集中在 `frontend/src/data/modules.ts`；示例数据在
  `frontend/src/data/seed.ts`。
- 状态流转由 `local-service.ts` 统一落盘，模块级字段校验和动作规则在
  `frontend/src/domain/<模块>.ts`，共享页面不写业务判断。
- 想回到初始数据：清掉浏览器里 `field-sampler:entries` 这一项，或调用 `resetModule(模块)`。
