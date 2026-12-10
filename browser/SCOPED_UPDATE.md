# 同一计划的范围更新

用于后一步需要前一步官网回读版本的场景。工作区必须已授权并核验原登录账号，标签须打开该计划，操作者须为计划负责人或网站管理员；不切换账号，不代批。任意跨对象操作仍用普通 `mdy_batch`，不塞进范围更新。

1. 用 `mdy_plan` 的 `plan.get` 核对稳定计划 ID、版本、连线；用 `mdy_history` 的 `history.list`／`history.diff` 核对最近一条可撤销的本机历史，只能恢复列出的单节点备注字段。
2. 调用 `mdy_plan`，例如（示意编号和日期，实际须用本次已核对和确认的值）：

   ```json
   {
     "accountId": "000000000001",
     "tabId": 12,
     "op": "plan.scopedUpdate",
     "target": {"id": "stable-plan-id", "version": 17},
     "params": {
       "actions": [
         {"id": "note", "op": "history.undo", "dependsOn": [], "historyId": "known-note-history-id", "nodeId": "A", "before": "临时备注", "after": "原备注"},
         {"id": "review", "op": "review.submit", "dependsOn": ["note"]},
         {"id": "dates", "op": "progress.complete", "dependsOn": ["review"], "date": "2026-12-10", "edges": [{"fromNodeId": "A", "toNodeId": "B"}]}
       ],
       "reportMilestoneNodeId": "C"
     }
   }
   ```

   只列本次要做的动作，可省略不需要的动作；保留上述顺序及相邻依赖。`reportMilestoneNodeId` 可省；多个候选时不把其中一个说成确定的下一里程碑。若整条链含审核，准备时必须能从打开的计划页正向核对唯一、启用的「提交并自动审核」入口；只认网页确证，不用普通送审或追加审核代替。

3. 获取原预览完整回执，展示账号、计划、差异、准许提交及可能待审、每条连线的原日期和新日期。收到本次明确同意后，用 `mdy_batch` 传单项 `{accountId, previewJobId}`、`allowReview:true` 和 `approval`（本次同意原文）。预览有效期五分钟；期内固定动作按回读版本逐步校验和派发，不重复询问。
4. 检查 `parts` 和原 `jobId`／`requestId`。`pending` 表示网站仍待审，没有登记；`stopped` 可含已生效步骤；`unconfirmed` 先以原账号查询回执和现场，不重新发请求。官网已通过且有固定稿时才可继续登记。在确认无未知写入后，如确需继续，可只保留未执行动作，按新版本重新预览、确认。不能用原整批续跑。最终简报取原生完成率、官网预计完成日期与回读的计划节点及负责人；没有可靠值就留空。简报未发送。

可选偏好模板（复制自用，不会写入现有偏好）：

> 同一计划的明确依赖动作，请先列出已核验账号、对象、步骤、前置条件与影响，只问一次确认。每步以官网回读为准；账号、权限或重要影响变化就停止，不切号、不重发。群简报只起草，用「已完成／剩余」两行；只向能解除明确阻塞的人提请求，未知项标待核实。