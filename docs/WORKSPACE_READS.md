# 工作台只读查询（Issue #6）

在 `mdy_records` 传下列 `op` 和 `params`；可用 `schema: true` 查看参数，也可通过 `mdy_read_batch` 一次读取多项。这些操作沿用当前账号和现有连接，不获得额外的写入权限。

## 服务端分页和筛选

- `records.projectPage`、`records.taskPage`、`records.planPage`、`records.workPage`：服务端决定返回的行、顺序、`total`、`page`、`pageSize`、`facets` 和 `sums`。`facets` 是列的候选值；在这些值中搜索，选中的原值作为条件传回。不要拿当前页 `items.length` 或 `items` 的数字求和代替服务端合计。站点未返回分页结构时会报 `INVALID_SITE_DATA`，不以旧无分页列表冒充匹配结果。
- `columns` 是原始零基列编号到值数组的对象，例如 `{"2":["甲","乙"],"5":[""]}`。同列多值、不同列组合；`[""]` 选空白，`[]` 表示本列全不选。编号不是当前屏幕位置；移动或隐藏列不会改变编号。`columnSort: "2:desc"`（或 `2:asc`）按同一原列排序。改筛选或排序后从 `page: 1` 开始；清除时移除对应条件，清除排序时省略 `columnSort` 或传空字符串。
- 项目和任务清单的「项目属性」原始列号均为 `1`；图库「等级」为 `8`。筛选「未标注」等级时使用该列 `facets` 返回的原值，不把空的 `priority` 当作正式的服务端筛选。公开网页代码和 OpenAPI 未证实单独的「紧急」筛选参数；不把它映射为等级或逾期，也不把未知参数当作有效条件。
- `records.summary` 和 `records.overdue`：传 `projectKind: "internal"` 或 `"customer"`，可配合月份或日期范围；`records.summary` 另接受 `field`。`records.listSummary` 是原有覆盖统计，网页没有向此接口发送 `projectKind`。节点工作可按 `projectId`、`projectKind` 和 `executor` 筛选；项目清单用列筛选实现项目属性筛选。
- `records.projectTodos`：传 `page: 1` 开启新版分页，可加 `projectNumber` 限定单项目（项目管理编号，不是数据库 ID 或 JH/SJ 编号）；省略则读全部可见项目。待办下钻可传 `pendingOnly: true, columns: {"2":["处理人"],"3":["任务负责人"]}`；`2` 是处理人，`3` 是角色。清除下钻时从第一页查询，删除这些条件并保留所需的项目范围。`pending` 和 `handlerSummary` 是站点返回的待办统计，`total` 是当前明细查询的总数，两者不能互相替代。该操作无参数时保留旧无分页回读格式。
- `records.projectSubmissionPage`：审核中心的「项目提交记录（默认通过）」是独立的服务端查询。可传 `page`、`columns`、`columnSort`；固定使用 `reviewOnly=1`，由站点决定页大小及权限。它既不是项目待办，也不是项目／任务申请列表。
- `records.projectCodex`：全项目可传 `page`、`q`、`columns`、`columnSort`；服务端决定页大小。指定 `id` 读单项目明细，可传 `page`，但不能混用列表搜索、列筛选或排序。保留网站返回的 `taskTypes`、计数、匹配明细、`available`、`truncated`，不要把未刷新或截断的结果判定为零匹配。`canRefresh` 是站点状态，不会触发同步。

## 网页先读列表再本地筛选

- `records.requestPage` 对 `/api/records/requests` 返回的当前账号可见列表，按 `kind`、`status`、`q` 过滤，再按服务器原顺序分页（默认 100 条）。`q` 搜索站点使用的名称、编号、申请人和审核人字段；不靠账号角色推断 `canReview`。原 `records.requests` 保留。
- `records.boardPage` 对 `/api/boards` 返回的板卡记录按 `kind` 和 `q`（板号或任一版本正式名称）过滤，再按服务器原顺序分页（默认 50 条）。`categories` 是站点返回的板卡类别；与 JH/SJ 编号是独立功能。没有领取、改名或新增版本操作。
- 这两种结果标记 `scope: "server_returned_visible_list"`。`total` 是过滤后、分页前的数据量，只覆盖服务器本次提供的可见列表；不冒充全站总数，不构造跨页 `sums`，也不模拟审核表的当前页列控件。

## 项目总图、任务自有图、节点关联

用 `mdy_records` 或 `mdy_read_batch` 调用 `records.projectGraphs`，传入项目稳定 `projectId`。`project.overviewPlanId` 是项目总图，`tasks[].ownPlanId` 是任务自有图，`tasks[].projectNodeAssociation` 是任务关联的图和节点。三个字段分别来自网站记录。项目总图为空不代表任务没有自有图。结果只覆盖当前账号可见的记录。

查生产任务时，可加 `production: {"model":"型号原值","quantity":7,"batch":"批次原值"}`。`productionMatch` 给出可见候选，只有 `status: "matched"` 才给出唯一任务 ID。仅识别任务主题、任务标题、候选图标题中的明确标签，如 `型号：DEMO；数量：7；批次：LOT-B`；不从无标签数字、日期或型号尾缀推断数量和批次。

挂生产任务自有图仍走 `records.link` 的预览、确认、执行流程，提供 `kind: "task"`、任务 `targetId`、目标 `planId`、完整 `before` 和同一份 `production`。预览和执行都会重新核对任务及候选图；证据不足、冲突、重复，或候选图已有其他用途时不写入。此处不创建图、不修改项目总图、不设置节点关联。

## 项目提成分配

`records.commissionSummary` 只接受单个明确的 `projectId`；网站拒绝访问时不重试其他端点或账号。返回该项目可见的已实施分配（含网站给出的 `available` 当前可申请额）和可见分配版本的应得、逐项质保金和分期。分配版本按网页的逐项 10% 取整口径计算质保金；本期与累计可发是分配表的计划额度，不等于当前可申请额。版本明细在站点提供相应字段时也返回客户项目毛利比例 `grossProfitRateBasisPoints` 和历史已发 `historicallyPaid`。金额以人民币分返回，百分比用基点。只读回执保留数据，持久执行日志仅保留查询状态。未接入领取、审批、预算、回款、验收或个人提成清单。

契约来自匿名可读的 `workspace-ui-indexed.js?v=20261207-submit-blockers`、`table-filters.js?v=20261205-grid-totals`、`commissions-ui.js?v=20261207-submit-blockers` 和隔离合成测试。桌面 MCP 用 `mdy_workflow` 的 `topic: "workspace"` 查看入口。当前未用认证生产数据比较同一账号下的页面/MCP 返回，也未执行生产写入。