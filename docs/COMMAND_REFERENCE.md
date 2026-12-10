# v3.0.2 正式参数契约

JSON 使用 xutu.command/v1；插件主界面不接受 CLI 或独立 JavaScript。script.execute 仅通过显式 JSON 及原浏览器权限使用。

plan.get/plan.export 成功回读提供 targetId、afterVersion，后续同目标可用 versionFrom 引用。不能引用别的计划、失败步骤或格式校验结果。plan.batch 保留一次受版本保护提交；多计划不构成事务。

history.preview 为只读，direction=undo/redo/point（point 需要 historyId/point），返回实际字段差异、冲突、不可恢复原因及 reviewToken。history.undo/redo/restorePoint 接受可选 reviewToken，同字段冲突必须匹配最新预览才能处理；UI 中恢复总先显示差异。history.pending 只读关联原请求记录、最新计划与快照差异；history.resolvePending 需要 acknowledge:true 和最新 reviewToken，仅保留现状、关闭缺口，受影响历史仍不可恢复。

verifySaved 将业务与布局分开：verification.businessVerified/layoutVerified。布局非本次明确意图时差异给警告；编号映射、全量替换、快照恢复等布局意图仍严格核验。快照与请求日志仅留本机。

plan.create / plan.batch 新增可选 flowCheck，参见 FLOW_COMPATIBILITY.md。清单只在插件使用，不传网站；按完整候选图比较名称、正文、直接依赖与工作映射。带检查的写入不能省略完整工作映射；preview 可返回未通过报告而不提交。没有清单的旧指令兼容，但标明未核实图纸。主界面尊重 mode=preview/validate，只读不会变为执行。

以下由实际 parameterSchemas 生成；不代表每项均已通过生产网站写入测试。convert 命令沿用既有后端转换器，不新增 draw.io 命令。


site.context.params.projectGroups 可选 all/selected/omit；默认 all，旧指令保持兼容。复制提示词按需求选择范围。提示词的 plan.batch 子参数使用指向同一命令定义对象的 $ref，以下执行契约仍完整展开。

待验收任务取消：用 `records.submit` 的 `kind: "task"`、`action: "update"`、稳定 `targetId`、最新完整 `before` 和 `payload: {"status":"已取消"}`。只有网站审核账号可以选择 `direct: true`；仅确认直存时，不自动改走送审。否则可按网页普通修改流程明确确认提交申请。待审不代表任务已取消。

## plan.addOtherAssistant

```json
{
  "type": "object",
  "properties": {
    "assistant": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "assistant"
  ],
  "additionalProperties": false
}
```

## plan.setBusinessAssistant

```json
{
  "type": "object",
  "properties": {
    "expectedBusiness": {
      "type": "string"
    },
    "businessAssistant": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "expectedBusiness",
    "businessAssistant"
  ],
  "additionalProperties": false
}
```

## plan.create

```json
{
  "type": "object",
  "properties": {
    "title": {
      "type": "string",
      "minLength": 1
    },
    "priority": {
      "enum": [
        "",
        "P1",
        "P2",
        "P3"
      ]
    },
    "number": {
      "type": "string",
      "minLength": 1
    },
    "owner": {
      "type": "string",
      "minLength": 1
    },
    "startDate": {
      "type": "string"
    },
    "deadlineDate": {
      "type": "string"
    },
    "status": {
      "const": "draft"
    },
    "nodes": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string",
            "minLength": 1
          },
          "name": {
            "type": "string",
            "minLength": 1
          },
          "content": {
            "type": "string"
          },
          "ownerName": {
            "type": "string"
          }
        },
        "required": [
          "id",
          "name"
        ],
        "additionalProperties": false
      }
    },
    "edges": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "fromNodeId": {
            "type": "string",
            "minLength": 1
          },
          "toNodeId": {
            "type": "string",
            "minLength": 1
          },
          "estimateDays": {
            "type": "object",
            "properties": {
              "minimum": {
                "type": "number",
                "minimum": 0
              },
              "likely": {
                "type": "number",
                "minimum": 0
              },
              "maximum": {
                "type": "number",
                "minimum": 0
              }
            },
            "required": [
              "minimum",
              "likely",
              "maximum"
            ],
            "additionalProperties": false
          },
          "dashed": {
            "type": "boolean"
          },
          "executor": {
            "type": "string"
          },
          "actualCompleteDate": {
            "type": "string"
          }
        },
        "required": [
          "fromNodeId",
          "toNodeId",
          "estimateDays"
        ],
        "additionalProperties": false
      }
    },
    "flowCheck": {
      "type": "object",
      "properties": {
        "nodes": {
          "type": "array",
          "minItems": 1,
          "maxItems": 100,
          "items": {
            "type": "object",
            "properties": {
              "id": {
                "type": "string",
                "minLength": 1
              },
              "name": {
                "type": "string",
                "minLength": 1
              },
              "content": {
                "type": "string"
              },
              "kind": {
                "enum": [
                  "outcome",
                  "category",
                  "event",
                  "auxiliary"
                ]
              }
            },
            "required": [
              "id",
              "name",
              "kind"
            ],
            "additionalProperties": false
          }
        },
        "dependencies": {
          "type": "array",
          "maxItems": 300,
          "items": {
            "type": "object",
            "properties": {
              "from": {
                "type": "string",
                "minLength": 1
              },
              "to": {
                "type": "string",
                "minLength": 1
              }
            },
            "required": [
              "from",
              "to"
            ],
            "additionalProperties": false
          }
        },
        "works": {
          "type": "array",
          "maxItems": 300,
          "items": {
            "type": "object",
            "properties": {
              "id": {
                "type": "string",
                "minLength": 1
              },
              "fromNodeId": {
                "type": "string",
                "minLength": 1
              },
              "toNodeId": {
                "type": "string",
                "minLength": 1
              },
              "estimateDays": {
                "type": "object",
                "properties": {
                  "minimum": {
                    "type": "number",
                    "minimum": 0
                  },
                  "likely": {
                    "type": "number",
                    "minimum": 0
                  },
                  "maximum": {
                    "type": "number",
                    "minimum": 0
                  }
                },
                "required": [
                  "minimum",
                  "likely",
                  "maximum"
                ],
                "additionalProperties": false
              }
            },
            "required": [
              "id",
              "fromNodeId",
              "toNodeId",
              "estimateDays"
            ],
            "additionalProperties": false
          }
        }
      },
      "required": [
        "nodes",
        "dependencies"
      ],
      "additionalProperties": false,
      "description": "用户确认的目标图纸清单（已包含本次明确同意的修改），不上传网站；默认逐字、逐编号及逐直接箭头比较，未列出的辅助节点也会被拒绝。kind区分完成成果、原分类、事件和明确同意的辅助点。works是完整的一对一确认工作/连线/估时映射，不是允许AI自行拆分工期。缺少映射不能认证开工依赖或工期。"
    }
  },
  "required": [
    "title",
    "number"
  ],
  "additionalProperties": false
}
```

## plan.update

```json
{
  "type": "object",
  "properties": {
    "set": {
      "type": "object",
      "properties": {
        "title": {
          "type": "string",
          "minLength": 1
        },
        "priority": {
          "enum": [
            "",
            "P1",
            "P2",
            "P3"
          ]
        },
        "startDate": {
          "type": "string"
        },
        "deadlineDate": {
          "type": "string"
        }
      },
      "required": [],
      "additionalProperties": false
    }
  },
  "required": [
    "set"
  ],
  "additionalProperties": false
}
```

## plan.replace

```json
{
  "type": "object",
  "properties": {
    "title": {
      "type": "string",
      "minLength": 1
    },
    "priority": {
      "enum": [
        "",
        "P1",
        "P2",
        "P3"
      ]
    },
    "number": {
      "type": "string",
      "minLength": 1
    },
    "owner": {
      "type": "string",
      "minLength": 1
    },
    "startDate": {
      "type": "string"
    },
    "deadlineDate": {
      "type": "string"
    },
    "status": {
      "const": "draft"
    },
    "nodes": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string",
            "minLength": 1
          },
          "name": {
            "type": "string",
            "minLength": 1
          },
          "content": {
            "type": "string"
          },
          "ownerName": {
            "type": "string"
          }
        },
        "required": [
          "id",
          "name"
        ],
        "additionalProperties": false
      }
    },
    "edges": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "fromNodeId": {
            "type": "string",
            "minLength": 1
          },
          "toNodeId": {
            "type": "string",
            "minLength": 1
          },
          "estimateDays": {
            "type": "object",
            "properties": {
              "minimum": {
                "type": "number",
                "minimum": 0
              },
              "likely": {
                "type": "number",
                "minimum": 0
              },
              "maximum": {
                "type": "number",
                "minimum": 0
              }
            },
            "required": [
              "minimum",
              "likely",
              "maximum"
            ],
            "additionalProperties": false
          },
          "dashed": {
            "type": "boolean"
          },
          "executor": {
            "type": "string"
          },
          "actualCompleteDate": {
            "type": "string"
          }
        },
        "required": [
          "fromNodeId",
          "toNodeId",
          "estimateDays"
        ],
        "additionalProperties": false
      }
    },
    "replace": {
      "const": true
    }
  },
  "required": [
    "title",
    "nodes",
    "edges",
    "replace"
  ],
  "additionalProperties": false
}
```

## plan.copy

```json
{
  "type": "object",
  "properties": {
    "number": {
      "type": "string",
      "minLength": 1
    },
    "owner": {
      "type": "string",
      "minLength": 1
    },
    "title": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "number"
  ],
  "additionalProperties": false
}
```

## plan.delete

```json
{
  "type": "object",
  "properties": {
    "permanent": {
      "type": "boolean"
    }
  },
  "required": [],
  "additionalProperties": false
}
```

## plan.restoreSnapshot

```json
{
  "type": "object",
  "properties": {
    "backupId": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "backupId"
  ],
  "additionalProperties": false
}
```

## node.create

```json
{
  "type": "object",
  "properties": {
    "id": {
      "type": "string",
      "minLength": 1
    },
    "name": {
      "type": "string",
      "minLength": 1
    },
    "content": {
      "type": "string"
    },
    "ownerName": {
      "type": "string"
    }
  },
  "required": [
    "id",
    "name"
  ],
  "additionalProperties": false
}
```

## node.update

```json
{
  "type": "object",
  "properties": {
    "id": {
      "type": "string",
      "minLength": 1
    },
    "set": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string",
          "minLength": 1
        },
        "content": {
          "type": "string"
        },
        "owner": {
          "type": "string"
        }
      },
      "required": [],
      "additionalProperties": false
    }
  },
  "required": [
    "id",
    "set"
  ],
  "additionalProperties": false
}
```

## node.remove

```json
{
  "type": "object",
  "properties": {
    "id": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "id"
  ],
  "additionalProperties": false
}
```

## node.batchUpdate

```json
{
  "type": "object",
  "properties": {
    "updates": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string",
            "minLength": 1
          },
          "set": {
            "type": "object",
            "properties": {
              "name": {
                "type": "string",
                "minLength": 1
              },
              "content": {
                "type": "string"
              },
              "owner": {
                "type": "string"
              }
            },
            "required": [],
            "additionalProperties": false
          }
        },
        "required": [
          "id",
          "set"
        ],
        "additionalProperties": false
      }
    }
  },
  "required": [
    "updates"
  ],
  "additionalProperties": false
}
```

## node.renumber

```json
{
  "type": "object",
  "properties": {
    "mapping": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "from": {
            "type": "string",
            "minLength": 1
          },
          "to": {
            "type": "string",
            "minLength": 1
          }
        },
        "required": [
          "from",
          "to"
        ],
        "additionalProperties": false
      }
    },
    "references": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "nodeId": {
            "type": "string",
            "minLength": 1
          },
          "field": {
            "enum": [
              "name",
              "content"
            ]
          },
          "before": {
            "type": "string"
          },
          "after": {
            "type": "string"
          }
        },
        "required": [
          "nodeId",
          "field",
          "before",
          "after"
        ],
        "additionalProperties": false
      }
    }
  },
  "required": [
    "mapping"
  ],
  "additionalProperties": false
}
```

## node.reorder

```json
{
  "type": "object",
  "properties": {
    "ids": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1
      },
      "uniqueItems": true
    }
  },
  "required": [
    "ids"
  ],
  "additionalProperties": false
}
```

## edge.create

```json
{
  "type": "object",
  "properties": {
    "fromNodeId": {
      "type": "string",
      "minLength": 1
    },
    "toNodeId": {
      "type": "string",
      "minLength": 1
    },
    "estimateDays": {
      "type": "object",
      "properties": {
        "minimum": {
          "type": "number",
          "minimum": 0
        },
        "likely": {
          "type": "number",
          "minimum": 0
        },
        "maximum": {
          "type": "number",
          "minimum": 0
        }
      },
      "required": [
        "minimum",
        "likely",
        "maximum"
      ],
      "additionalProperties": false
    },
    "dashed": {
      "type": "boolean"
    },
    "executor": {
      "type": "string"
    },
    "actualCompleteDate": {
      "type": "string"
    }
  },
  "required": [
    "fromNodeId",
    "toNodeId",
    "estimateDays"
  ],
  "additionalProperties": false
}
```

## edge.update

```json
{
  "type": "object",
  "properties": {
    "fromNodeId": {
      "type": "string",
      "minLength": 1
    },
    "toNodeId": {
      "type": "string",
      "minLength": 1
    },
    "estimateDays": {
      "type": "object",
      "properties": {
        "minimum": {
          "type": "number",
          "minimum": 0
        },
        "likely": {
          "type": "number",
          "minimum": 0
        },
        "maximum": {
          "type": "number",
          "minimum": 0
        }
      },
      "required": [
        "minimum",
        "likely",
        "maximum"
      ],
      "additionalProperties": false
    },
    "dashed": {
      "type": "boolean"
    },
    "executor": {
      "type": "string"
    }
  },
  "required": [
    "fromNodeId",
    "toNodeId"
  ],
  "additionalProperties": false,
  "description": "修改估时、执行人或连线类型；实际完成日期用 progress.complete。"
}
```

## edge.remove

```json
{
  "type": "object",
  "properties": {
    "fromNodeId": {
      "type": "string",
      "minLength": 1
    },
    "toNodeId": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "fromNodeId",
    "toNodeId"
  ],
  "additionalProperties": false
}
```

## task.merge

```json
{
  "type": "object",
  "properties": {
    "nodeIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1
      },
      "uniqueItems": true
    },
    "name": {
      "type": "string",
      "minLength": 1
    },
    "content": {
      "type": "string"
    },
    "owner": {
      "type": "string"
    },
    "executor": {
      "type": "string"
    },
    "allowMilestones": {
      "type": "boolean"
    }
  },
  "required": [
    "nodeIds",
    "name"
  ],
  "additionalProperties": false,
  "description": "仅支持按顺序列出的至少三个连续链节点；保留首尾、删除中间节点。中间节点必须各一入一出且无分支，首尾不能已有直接边；已有基线或链上完成进度不能直接合并。分支合并须明确映射、估时与外部依赖后使用 plan.batch，不可强行串联。"
}
```

## task.split

```json
{
  "type": "object",
  "properties": {
    "fromNodeId": {
      "type": "string",
      "minLength": 1
    },
    "toNodeId": {
      "type": "string",
      "minLength": 1
    },
    "nodes": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string",
            "minLength": 1
          },
          "name": {
            "type": "string",
            "minLength": 1
          },
          "content": {
            "type": "string"
          },
          "ownerName": {
            "type": "string"
          }
        },
        "required": [
          "id",
          "name"
        ],
        "additionalProperties": false
      }
    },
    "segments": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "estimateDays": {
            "type": "object",
            "properties": {
              "minimum": {
                "type": "number",
                "minimum": 0
              },
              "likely": {
                "type": "number",
                "minimum": 0
              },
              "maximum": {
                "type": "number",
                "minimum": 0
              }
            },
            "required": [
              "minimum",
              "likely",
              "maximum"
            ],
            "additionalProperties": false
          },
          "executor": {
            "type": "string"
          },
          "dashed": {
            "type": "boolean"
          }
        },
        "required": [
          "estimateDays"
        ],
        "additionalProperties": false
      }
    },
    "allowDurationChange": {
      "type": "boolean"
    }
  },
  "required": [
    "fromNodeId",
    "toNodeId",
    "nodes",
    "segments"
  ],
  "additionalProperties": false
}
```

## task.assign

```json
{
  "type": "object",
  "properties": {
    "fromNodeId": {
      "type": "string",
      "minLength": 1
    },
    "toNodeId": {
      "type": "string",
      "minLength": 1
    },
    "executor": {
      "type": "string"
    }
  },
  "required": [
    "fromNodeId",
    "toNodeId",
    "executor"
  ],
  "additionalProperties": false
}
```

## task.updateStatus

```json
{
  "type": "object",
  "properties": {
    "fromNodeId": {
      "type": "string",
      "minLength": 1
    },
    "toNodeId": {
      "type": "string",
      "minLength": 1
    },
    "actualCompleteDate": {
      "type": "string"
    }
  },
  "required": [
    "fromNodeId",
    "toNodeId",
    "actualCompleteDate"
  ],
  "additionalProperties": false
}
```

## progress.update

```json
{
  "type": "object",
  "properties": {
    "fromNodeId": {
      "type": "string",
      "minLength": 1
    },
    "toNodeId": {
      "type": "string",
      "minLength": 1
    },
    "actualCompleteDate": {
      "type": "string"
    }
  },
  "required": [
    "fromNodeId",
    "toNodeId",
    "actualCompleteDate"
  ],
  "additionalProperties": false
}
```

## review.reject

```json
{
  "type": "object",
  "properties": {
    "note": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "note"
  ],
  "additionalProperties": false
}
```

## history.restore

```json
{
  "type": "object",
  "properties": {
    "targetRevision": {
      "type": "integer",
      "minimum": 1
    }
  },
  "required": [
    "targetRevision"
  ],
  "additionalProperties": false
}
```

## project.create

```json
{
  "type": "object",
  "properties": {
    "number": {
      "type": "string",
      "minLength": 1
    },
    "name": {
      "type": "string",
      "minLength": 1
    },
    "owner": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "number",
    "name",
    "owner"
  ],
  "additionalProperties": false
}
```

## project.assignPlan

```json
{
  "type": "object",
  "properties": {
    "planId": {
      "type": "string",
      "minLength": 1
    },
    "planIdFrom": {
      "type": "object",
      "properties": {
        "stepId": {
          "type": "string",
          "minLength": 1
        },
        "field": {
          "const": "targetId"
        }
      },
      "required": [
        "stepId",
        "field"
      ],
      "additionalProperties": false
    },
    "groupId": {
      "type": "string"
    }
  },
  "required": [
    "groupId"
  ],
  "additionalProperties": false,
  "oneOf": [
    {
      "required": [
        "planId"
      ],
      "not": {
        "required": [
          "planIdFrom"
        ]
      }
    },
    {
      "required": [
        "planIdFrom"
      ],
      "not": {
        "required": [
          "planId"
        ]
      }
    }
  ]
}
```

## group.create

```json
{
  "type": "object",
  "properties": {
    "name": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "name"
  ],
  "additionalProperties": false
}
```

## group.update

```json
{
  "type": "object",
  "properties": {
    "groupId": {
      "type": "string",
      "minLength": 1
    },
    "name": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "groupId",
    "name"
  ],
  "additionalProperties": false
}
```

## group.remove

```json
{
  "type": "object",
  "properties": {
    "groupId": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "groupId"
  ],
  "additionalProperties": false
}
```

## group.assign

```json
{
  "type": "object",
  "properties": {
    "name": {
      "type": "string",
      "minLength": 1
    },
    "groupId": {
      "type": "string"
    }
  },
  "required": [
    "name",
    "groupId"
  ],
  "additionalProperties": false
}
```

## script.execute

```json
{
  "type": "object",
  "properties": {
    "source": {
      "type": "string",
      "minLength": 1
    },
    "world": {
      "enum": [
        "MAIN",
        "USER_SCRIPT"
      ]
    }
  },
  "required": [
    "source",
    "world"
  ],
  "additionalProperties": false
}
```

## system.logs

```json
{
  "type": "object",
  "properties": {
    "requestId": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "requestId"
  ],
  "additionalProperties": false
}
```

## system.status

```json
{
  "type": "object",
  "properties": {
    "requestId": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "requestId"
  ],
  "additionalProperties": false
}
```

## system.backup.get

```json
{
  "type": "object",
  "properties": {
    "backupId": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "backupId"
  ],
  "additionalProperties": false
}
```

## records.meta

```json
{
  "type": "object",
  "properties": {},
  "required": [],
  "additionalProperties": false
}
```

## records.projects

```json
{
  "type": "object",
  "properties": {},
  "required": [],
  "additionalProperties": false
}
```

## records.tasks

```json
{
  "type": "object",
  "properties": {},
  "required": [],
  "additionalProperties": false
}
```

## records.requests

```json
{
  "type": "object",
  "properties": {},
  "required": [],
  "additionalProperties": false
}
```

## records.projectStageStatus

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1
    },
    "stage": {
      "enum": [
        "tasks",
        "keys",
        "plan"
      ]
    }
  },
  "required": [
    "projectId",
    "stage"
  ],
  "additionalProperties": false
}
```

## records.taskSchedule

```json
{
  "type": "object",
  "properties": {
    "taskId": {
      "type": "string",
      "minLength": 1,
      "pattern": "^[A-Za-z0-9_-]+$"
    }
  },
  "required": [
    "taskId"
  ],
  "additionalProperties": false
}
```

## records.projectTaskTypes

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "projectId"
  ],
  "additionalProperties": false
}
```

## records.taskCompletion

```json
{
  "type": "object",
  "properties": {
    "taskId": {
      "type": "string",
      "minLength": 1,
      "pattern": "^[A-Za-z0-9_-]+$"
    }
  },
  "required": [
    "taskId"
  ],
  "additionalProperties": false
}
```

## records.engineeringResults

```json
{
  "type": "object",
  "properties": {
    "taskId": {
      "type": "string",
      "minLength": 1,
      "pattern": "^[A-Za-z0-9_-]+$",
      "maxLength": 150
    },
    "projectId": {
      "type": "string",
      "minLength": 1
    },
    "number": {
      "type": "string",
      "minLength": 1,
      "maxLength": 100
    },
    "version": {
      "type": "string",
      "minLength": 1,
      "maxLength": 100
    }
  },
  "required": [
    "taskId",
    "projectId",
    "number",
    "version"
  ],
  "additionalProperties": false
}
```

## records.trash

```json
{
  "type": "object",
  "properties": {},
  "required": [],
  "additionalProperties": false
}
```

## records.projectTodos

```json
{
  "type": "object",
  "properties": {
    "page": {
      "type": "integer",
      "minimum": 1
    },
    "size": {
      "type": "integer",
      "minimum": 1,
      "maximum": 100
    },
    "columns": {
      "type": "object",
      "description": "稳定的原始列编号 → 精确候选值数组。空字符串选中空白单元格；空数组取消本列所有选择；省略该键清除本列筛选。",
      "patternProperties": {
        "^(0|[1-9][0-9]*)$": {
          "type": "array",
          "items": {
            "type": "string"
          },
          "uniqueItems": true
        }
      },
      "additionalProperties": false
    },
    "columnSort": {
      "type": "string",
      "pattern": "^(?:(0|[1-9][0-9]*):(asc|desc))?$",
      "description": "原始列编号:asc 或 :desc；空字符串或省略恢复默认排序。"
    },
    "projectNumber": {
      "type": "string"
    },
    "pendingOnly": {
      "type": "boolean"
    }
  },
  "required": [],
  "additionalProperties": false
}
```

## records.projectPage

```json
{
  "type": "object",
  "properties": {
    "page": {
      "type": "integer",
      "minimum": 1
    },
    "size": {
      "type": "integer",
      "minimum": 1,
      "maximum": 100
    },
    "q": {
      "type": "string"
    },
    "owner": {
      "type": "string"
    },
    "status": {
      "type": "string"
    },
    "coverage": {
      "type": "string"
    },
    "assistantRole": {
      "type": "string"
    },
    "assistantName": {
      "type": "string"
    },
    "columns": {
      "type": "object",
      "description": "稳定的原始列编号 → 精确候选值数组。空字符串选中空白单元格；空数组取消本列所有选择；省略该键清除本列筛选。",
      "patternProperties": {
        "^(0|[1-9][0-9]*)$": {
          "type": "array",
          "items": {
            "type": "string"
          },
          "uniqueItems": true
        }
      },
      "additionalProperties": false
    },
    "columnSort": {
      "type": "string",
      "pattern": "^(?:(0|[1-9][0-9]*):(asc|desc))?$",
      "description": "原始列编号:asc 或 :desc；空字符串或省略恢复默认排序。"
    },
    "planFilter": {
      "enum": [
        "",
        "linked",
        "unlinked"
      ]
    },
    "coverage2": {
      "type": "string"
    },
    "statsGroup": {
      "type": "string"
    }
  },
  "required": [],
  "additionalProperties": false
}
```

## records.taskPage

```json
{
  "type": "object",
  "properties": {
    "page": {
      "type": "integer",
      "minimum": 1
    },
    "size": {
      "type": "integer",
      "minimum": 1,
      "maximum": 100
    },
    "q": {
      "type": "string"
    },
    "owner": {
      "type": "string"
    },
    "status": {
      "type": "string"
    },
    "coverage": {
      "type": "string"
    },
    "assistantRole": {
      "type": "string"
    },
    "assistantName": {
      "type": "string"
    },
    "columns": {
      "type": "object",
      "description": "稳定的原始列编号 → 精确候选值数组。空字符串选中空白单元格；空数组取消本列所有选择；省略该键清除本列筛选。",
      "patternProperties": {
        "^(0|[1-9][0-9]*)$": {
          "type": "array",
          "items": {
            "type": "string"
          },
          "uniqueItems": true
        }
      },
      "additionalProperties": false
    },
    "columnSort": {
      "type": "string",
      "pattern": "^(?:(0|[1-9][0-9]*):(asc|desc))?$",
      "description": "原始列编号:asc 或 :desc；空字符串或省略恢复默认排序。"
    },
    "planFilter": {
      "enum": [
        "",
        "linked",
        "unlinked"
      ]
    },
    "coverage2": {
      "type": "string"
    },
    "statsGroup": {
      "type": "string"
    },
    "projectId": {
      "type": "string",
      "minLength": 1
    },
    "projectKind": {
      "enum": [
        "",
        "internal",
        "customer"
      ]
    },
    "field": {
      "enum": [
        "created",
        "updated",
        "completed"
      ]
    },
    "month": {
      "type": "string"
    },
    "from": {
      "type": "string"
    },
    "to": {
      "type": "string"
    }
  },
  "required": [],
  "additionalProperties": false
}
```

## records.planPage

```json
{
  "type": "object",
  "properties": {
    "page": {
      "type": "integer",
      "minimum": 1
    },
    "size": {
      "type": "integer",
      "minimum": 1,
      "maximum": 100
    },
    "q": {
      "type": "string"
    },
    "owner": {
      "type": "string"
    },
    "status": {
      "type": "string"
    },
    "coverage": {
      "type": "string"
    },
    "assistantRole": {
      "type": "string"
    },
    "assistantName": {
      "type": "string"
    },
    "columns": {
      "type": "object",
      "description": "稳定的原始列编号 → 精确候选值数组。空字符串选中空白单元格；空数组取消本列所有选择；省略该键清除本列筛选。",
      "patternProperties": {
        "^(0|[1-9][0-9]*)$": {
          "type": "array",
          "items": {
            "type": "string"
          },
          "uniqueItems": true
        }
      },
      "additionalProperties": false
    },
    "columnSort": {
      "type": "string",
      "pattern": "^(?:(0|[1-9][0-9]*):(asc|desc))?$",
      "description": "原始列编号:asc 或 :desc；空字符串或省略恢复默认排序。"
    },
    "assistant": {
      "type": "string"
    },
    "priority": {
      "enum": [
        "",
        "P1",
        "P2",
        "P3"
      ]
    },
    "group": {
      "enum": [
        "project",
        "owner"
      ]
    },
    "sort": {
      "enum": [
        "updated-desc",
        "updated-asc",
        "owner-asc",
        "owner-desc",
        "number-asc",
        "number-desc",
        "title-asc",
        "title-desc"
      ]
    }
  },
  "required": [],
  "additionalProperties": false
}
```

## records.workPage

```json
{
  "type": "object",
  "properties": {
    "page": {
      "type": "integer",
      "minimum": 1
    },
    "size": {
      "type": "integer",
      "minimum": 1,
      "maximum": 100
    },
    "q": {
      "type": "string"
    },
    "owner": {
      "type": "string"
    },
    "status": {
      "type": "string"
    },
    "coverage": {
      "type": "string"
    },
    "assistantRole": {
      "type": "string"
    },
    "assistantName": {
      "type": "string"
    },
    "columns": {
      "type": "object",
      "description": "稳定的原始列编号 → 精确候选值数组。空字符串选中空白单元格；空数组取消本列所有选择；省略该键清除本列筛选。",
      "patternProperties": {
        "^(0|[1-9][0-9]*)$": {
          "type": "array",
          "items": {
            "type": "string"
          },
          "uniqueItems": true
        }
      },
      "additionalProperties": false
    },
    "columnSort": {
      "type": "string",
      "pattern": "^(?:(0|[1-9][0-9]*):(asc|desc))?$",
      "description": "原始列编号:asc 或 :desc；空字符串或省略恢复默认排序。"
    },
    "projectId": {
      "type": "string",
      "minLength": 1
    },
    "projectKind": {
      "enum": [
        "",
        "internal",
        "customer",
        "unassigned"
      ]
    },
    "executor": {
      "type": "string"
    },
    "month": {
      "type": "string"
    },
    "from": {
      "type": "string"
    },
    "to": {
      "type": "string"
    }
  },
  "required": [],
  "additionalProperties": false
}
```

## records.summary

```json
{
  "type": "object",
  "properties": {
    "field": {
      "enum": [
        "created",
        "updated",
        "completed"
      ]
    },
    "month": {
      "type": "string"
    },
    "from": {
      "type": "string"
    },
    "to": {
      "type": "string"
    },
    "projectKind": {
      "enum": [
        "",
        "internal",
        "customer"
      ]
    }
  },
  "required": [],
  "additionalProperties": false
}
```

## records.listSummary

```json
{
  "type": "object",
  "properties": {},
  "required": [],
  "additionalProperties": false
}
```

## records.overdue

```json
{
  "type": "object",
  "properties": {
    "month": {
      "type": "string"
    },
    "from": {
      "type": "string"
    },
    "to": {
      "type": "string"
    },
    "projectKind": {
      "enum": [
        "",
        "internal",
        "customer"
      ]
    }
  },
  "required": [],
  "additionalProperties": false
}
```

## records.requestPage

```json
{
  "type": "object",
  "properties": {
    "page": {
      "type": "integer",
      "minimum": 1
    },
    "size": {
      "type": "integer",
      "minimum": 1,
      "maximum": 100
    },
    "q": {
      "type": "string"
    },
    "kind": {
      "enum": [
        "",
        "project",
        "task"
      ]
    },
    "status": {
      "enum": [
        "",
        "pending",
        "approved",
        "rejected"
      ]
    }
  },
  "required": [],
  "additionalProperties": false
}
```

## records.projectSubmissionPage

```json
{
  "type": "object",
  "properties": {
    "page": {
      "type": "integer",
      "minimum": 1
    },
    "columns": {
      "type": "object",
      "description": "稳定的原始列编号 → 精确候选值数组。空字符串选中空白单元格；空数组取消本列所有选择；省略该键清除本列筛选。",
      "patternProperties": {
        "^(0|[1-9][0-9]*)$": {
          "type": "array",
          "items": {
            "type": "string"
          },
          "uniqueItems": true
        }
      },
      "additionalProperties": false
    },
    "columnSort": {
      "type": "string",
      "pattern": "^(?:(0|[1-9][0-9]*):(asc|desc))?$",
      "description": "原始列编号:asc 或 :desc；空字符串或省略恢复默认排序。"
    }
  },
  "required": [],
  "additionalProperties": false
}
```

## records.boardPage

```json
{
  "type": "object",
  "properties": {
    "page": {
      "type": "integer",
      "minimum": 1
    },
    "size": {
      "type": "integer",
      "minimum": 1,
      "maximum": 100
    },
    "kind": {
      "type": "string"
    },
    "q": {
      "type": "string"
    }
  },
  "required": [],
  "additionalProperties": false
}
```

## records.projectCodex

```json
{
  "type": "object",
  "properties": {
    "id": {
      "type": "string",
      "minLength": 1
    },
    "page": {
      "type": "integer",
      "minimum": 1
    },
    "q": {
      "type": "string"
    },
    "columns": {
      "type": "object",
      "description": "稳定的原始列编号 → 精确候选值数组。空字符串选中空白单元格；空数组取消本列所有选择；省略该键清除本列筛选。",
      "patternProperties": {
        "^(0|[1-9][0-9]*)$": {
          "type": "array",
          "items": {
            "type": "string"
          },
          "uniqueItems": true
        }
      },
      "additionalProperties": false
    },
    "columnSort": {
      "type": "string",
      "pattern": "^(?:(0|[1-9][0-9]*):(asc|desc))?$",
      "description": "原始列编号:asc 或 :desc；空字符串或省略恢复默认排序。"
    }
  },
  "required": [],
  "additionalProperties": false,
  "oneOf": [
    {
      "type": "object",
      "properties": {
        "page": {
          "type": "integer",
          "minimum": 1
        },
        "q": {
          "type": "string"
        },
        "columns": {
          "type": "object",
          "description": "稳定的原始列编号 → 精确候选值数组。空字符串选中空白单元格；空数组取消本列所有选择；省略该键清除本列筛选。",
          "patternProperties": {
            "^(0|[1-9][0-9]*)$": {
              "type": "array",
              "items": {
                "type": "string"
              },
              "uniqueItems": true
            }
          },
          "additionalProperties": false
        },
        "columnSort": {
          "type": "string",
          "pattern": "^(?:(0|[1-9][0-9]*):(asc|desc))?$",
          "description": "原始列编号:asc 或 :desc；空字符串或省略恢复默认排序。"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    {
      "type": "object",
      "properties": {
        "page": {
          "type": "integer",
          "minimum": 1
        },
        "id": {
          "type": "string",
          "minLength": 1
        }
      },
      "required": [
        "id"
      ],
      "additionalProperties": false
    }
  ]
}
```

## records.commissionSummary

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "pattern": "^(?!(?:my-tasks|review-queue)$)[A-Za-z0-9_-]+$"
    }
  },
  "required": [
    "projectId"
  ],
  "additionalProperties": false
}
```

## records.claims

```json
{
  "type": "object",
  "properties": {
    "kind": {
      "enum": [
        "JH",
        "SJ"
      ]
    },
    "page": {
      "type": "integer",
      "minimum": 1
    },
    "size": {
      "type": "integer",
      "minimum": 1,
      "maximum": 100
    }
  },
  "required": [],
  "additionalProperties": false
}
```

## records.availableNumbers

```json
{
  "type": "object",
  "properties": {
    "kind": {
      "enum": [
        "JH",
        "SJ"
      ]
    }
  },
  "required": [
    "kind"
  ],
  "additionalProperties": false
}
```

## records.projectNodes

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "projectId"
  ],
  "additionalProperties": false
}
```

## records.changeCompletion

```json
{
  "type": "object",
  "properties": {
    "taskId": {
      "type": "string",
      "minLength": 1,
      "pattern": "^[A-Za-z0-9_-]+$"
    },
    "action": {
      "enum": [
        "submit",
        "approve",
        "reject"
      ]
    },
    "before": {
      "type": "object"
    },
    "note": {
      "type": "string"
    },
    "completedAt": {
      "type": "string",
      "minLength": 1
    },
    "evidence": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "name": {
            "type": "string",
            "minLength": 1
          },
          "url": {
            "type": "string",
            "minLength": 1
          },
          "category": {
            "type": "string"
          }
        },
        "required": [
          "name",
          "url"
        ],
        "additionalProperties": false
      }
    }
  },
  "required": [
    "taskId",
    "action",
    "before"
  ],
  "additionalProperties": false
}
```

## records.associateEngineeringResult

```json
{
  "type": "object",
  "properties": {
    "taskId": {
      "type": "string",
      "minLength": 1,
      "pattern": "^[A-Za-z0-9_-]+$",
      "maxLength": 150
    },
    "projectId": {
      "type": "string",
      "minLength": 1
    },
    "number": {
      "type": "string",
      "minLength": 1,
      "maxLength": 100
    },
    "version": {
      "type": "string",
      "minLength": 1,
      "maxLength": 100
    },
    "url": {
      "type": "string",
      "minLength": 1,
      "maxLength": 2048
    },
    "libraryComplete": {
      "type": "boolean"
    },
    "before": {
      "type": "object"
    }
  },
  "required": [
    "taskId",
    "projectId",
    "number",
    "version",
    "url",
    "before"
  ],
  "additionalProperties": false
}
```

## records.completeWithEngineering

```json
{
  "type": "object",
  "properties": {
    "taskId": {
      "type": "string",
      "minLength": 1,
      "pattern": "^[A-Za-z0-9_-]+$",
      "maxLength": 150
    },
    "projectId": {
      "type": "string",
      "minLength": 1
    },
    "number": {
      "type": "string",
      "minLength": 1,
      "maxLength": 100
    },
    "version": {
      "type": "string",
      "minLength": 1,
      "maxLength": 100
    },
    "url": {
      "type": "string",
      "minLength": 1,
      "maxLength": 2048
    },
    "libraryComplete": {
      "type": "boolean"
    },
    "before": {
      "type": "object"
    },
    "completionBefore": {
      "type": "object"
    },
    "completedAt": {
      "type": "string",
      "minLength": 1
    },
    "note": {
      "type": "string",
      "minLength": 1,
      "maxLength": 2000
    }
  },
  "required": [
    "taskId",
    "projectId",
    "number",
    "version",
    "url",
    "before",
    "completionBefore",
    "completedAt",
    "note"
  ],
  "additionalProperties": false
}
```

## records.claimNumber

```json
{
  "type": "object",
  "properties": {
    "kind": {
      "enum": [
        "JH",
        "SJ"
      ]
    },
    "title": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "kind",
    "title"
  ],
  "additionalProperties": false
}
```

## records.linkNode

```json
{
  "type": "object",
  "properties": {
    "taskId": {
      "type": "string",
      "minLength": 1
    },
    "planId": {
      "type": "string",
      "minLength": 1
    },
    "nodeId": {
      "type": "string"
    },
    "nodeLinks": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "nodeId": {
            "type": "string",
            "minLength": 1
          },
          "isKey": {
            "type": "boolean"
          }
        },
        "required": [
          "nodeId",
          "isKey"
        ],
        "additionalProperties": false
      }
    },
    "removeNodeIds": {
      "type": "array",
      "minItems": 1,
      "maxItems": 100,
      "uniqueItems": true,
      "items": {
        "type": "string",
        "minLength": 1
      }
    },
    "before": {
      "type": "object"
    }
  },
  "required": [
    "taskId",
    "planId",
    "before"
  ],
  "additionalProperties": false
}
```

## records.submitProjectStage

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1
    },
    "stage": {
      "enum": [
        "tasks",
        "keys",
        "plan"
      ]
    },
    "version": {
      "type": "integer",
      "minimum": 0
    },
    "before": {
      "type": "object"
    }
  },
  "required": [
    "projectId",
    "stage",
    "version",
    "before"
  ],
  "additionalProperties": false
}
```

## records.excludeProjectCheck

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1
    },
    "issue": {
      "type": "string",
      "minLength": 1
    },
    "reason": {
      "type": "string",
      "minLength": 1,
      "maxLength": 1000
    },
    "before": {
      "type": "object"
    }
  },
  "required": [
    "projectId",
    "issue",
    "reason",
    "before"
  ],
  "additionalProperties": false
}
```

## records.setProjectTaskType

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1
    },
    "type": {
      "type": "string",
      "minLength": 1
    },
    "notRequired": {
      "type": "boolean"
    },
    "reason": {
      "type": "string",
      "maxLength": 500
    },
    "before": {
      "type": "object"
    }
  },
  "required": [
    "projectId",
    "type",
    "notRequired",
    "before"
  ],
  "additionalProperties": false
}
```

## records.submit

```json
{
  "type": "object",
  "properties": {
    "kind": {
      "enum": [
        "project",
        "task"
      ]
    },
    "action": {
      "enum": [
        "create",
        "update"
      ]
    },
    "targetId": {
      "type": "string",
      "minLength": 1
    },
    "before": {
      "type": "object"
    },
    "payload": {
      "oneOf": [
        {
          "type": "object",
          "properties": {
            "kind": {
              "enum": [
                "customer",
                "internal"
              ]
            },
            "referenceNumber": {
              "type": "string",
              "minLength": 1
            },
            "shortName": {
              "type": "string",
              "minLength": 1
            },
            "customerGroupName": {
              "type": "string"
            },
            "internalGroupName": {
              "type": "string"
            },
            "projectGroupName": {
              "type": "string"
            },
            "owner": {
              "type": "string",
              "minLength": 1
            },
            "category": {
              "type": "string"
            },
            "status": {
              "enum": [
                "已启动",
                "未启动",
                "暂停",
                "已完成",
                "已取消"
              ]
            },
            "startDate": {
              "type": "string"
            },
            "targetDate": {
              "type": "string"
            },
            "note": {
              "type": "string"
            }
          },
          "required": [
            "kind",
            "referenceNumber",
            "shortName",
            "owner"
          ],
          "additionalProperties": false
        },
        {
          "type": "object",
          "properties": {
            "projectId": {
              "type": "string",
              "minLength": 1
            },
            "type": {
              "type": "string",
              "minLength": 1
            },
            "subject": {
              "type": "string",
              "minLength": 1
            },
            "boardName": {
              "type": "string"
            },
            "boardSource": {
              "enum": [
                "company",
                "customer",
                "none"
              ]
            },
            "wxNumber": {
              "type": "string"
            },
            "owner": {
              "type": "string",
              "minLength": 1
            },
            "status": {
              "type": "string"
            },
            "completedAt": {
              "type": "string"
            },
            "targetDate": {
              "type": "string"
            },
            "content": {
              "type": "string"
            },
            "deliverable": {
              "type": "string"
            },
            "note": {
              "type": "string"
            }
          },
          "required": [
            "projectId",
            "type",
            "subject",
            "owner"
          ],
          "additionalProperties": false
        },
        {
          "type": "object",
          "properties": {
            "status": {
              "enum": [
                "已取消",
                "待验收"
              ]
            }
          },
          "required": [
            "status"
          ],
          "additionalProperties": false
        }
      ]
    },
    "direct": {
      "type": "boolean"
    }
  },
  "required": [
    "kind",
    "action",
    "payload"
  ],
  "additionalProperties": false
}
```

## records.review

```json
{
  "type": "object",
  "properties": {
    "requestId": {
      "type": "string",
      "minLength": 1
    },
    "before": {
      "type": "object"
    },
    "decision": {
      "enum": [
        "approve",
        "reject"
      ]
    },
    "payload": {
      "oneOf": [
        {
          "type": "object",
          "properties": {
            "kind": {
              "enum": [
                "customer",
                "internal"
              ]
            },
            "referenceNumber": {
              "type": "string",
              "minLength": 1
            },
            "shortName": {
              "type": "string",
              "minLength": 1
            },
            "customerGroupName": {
              "type": "string"
            },
            "internalGroupName": {
              "type": "string"
            },
            "projectGroupName": {
              "type": "string"
            },
            "owner": {
              "type": "string",
              "minLength": 1
            },
            "category": {
              "type": "string"
            },
            "status": {
              "enum": [
                "已启动",
                "未启动",
                "暂停",
                "已完成",
                "已取消"
              ]
            },
            "startDate": {
              "type": "string"
            },
            "targetDate": {
              "type": "string"
            },
            "note": {
              "type": "string"
            }
          },
          "required": [
            "kind",
            "referenceNumber",
            "shortName",
            "owner"
          ],
          "additionalProperties": false
        },
        {
          "type": "object",
          "properties": {
            "projectId": {
              "type": "string",
              "minLength": 1
            },
            "type": {
              "type": "string",
              "minLength": 1
            },
            "subject": {
              "type": "string",
              "minLength": 1
            },
            "boardName": {
              "type": "string"
            },
            "boardSource": {
              "enum": [
                "company",
                "customer",
                "none"
              ]
            },
            "wxNumber": {
              "type": "string"
            },
            "owner": {
              "type": "string",
              "minLength": 1
            },
            "status": {
              "type": "string"
            },
            "completedAt": {
              "type": "string"
            },
            "targetDate": {
              "type": "string"
            },
            "content": {
              "type": "string"
            },
            "deliverable": {
              "type": "string"
            },
            "note": {
              "type": "string"
            }
          },
          "required": [
            "projectId",
            "type",
            "subject",
            "owner"
          ],
          "additionalProperties": false
        }
      ]
    },
    "note": {
      "type": "string"
    }
  },
  "required": [
    "requestId",
    "before",
    "decision"
  ],
  "additionalProperties": false
}
```

## records.link

```json
{
  "type": "object",
  "properties": {
    "kind": {
      "enum": [
        "project",
        "task"
      ]
    },
    "targetId": {
      "type": "string",
      "minLength": 1
    },
    "before": {
      "type": "object"
    },
    "planId": {
      "type": "string"
    },
    "production": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "model",
        "quantity",
        "batch"
      ],
      "properties": {
        "model": {
          "type": "string",
          "minLength": 1
        },
        "quantity": {
          "type": "integer",
          "minimum": 1,
          "maximum": 9007199254740991
        },
        "batch": {
          "type": "string",
          "minLength": 1
        }
      }
    }
  },
  "required": [
    "kind",
    "targetId",
    "before",
    "planId"
  ],
  "additionalProperties": false
}
```

## records.projectGraphs

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1
    },
    "production": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "model",
        "quantity",
        "batch"
      ],
      "properties": {
        "model": {
          "type": "string",
          "minLength": 1
        },
        "quantity": {
          "type": "integer",
          "minimum": 1,
          "maximum": 9007199254740991
        },
        "batch": {
          "type": "string",
          "minLength": 1
        }
      }
    }
  },
  "required": [
    "projectId"
  ],
  "additionalProperties": false
}
```

## schedule.updateInputs

```json
{
  "type": "object",
  "properties": {
    "set": {
      "type": "object",
      "properties": {
        "title": {
          "type": "string",
          "minLength": 1
        },
        "priority": {
          "enum": [
            "",
            "P1",
            "P2",
            "P3"
          ]
        },
        "startDate": {
          "type": "string"
        },
        "deadlineDate": {
          "type": "string"
        }
      },
      "required": [],
      "additionalProperties": false
    }
  },
  "required": [
    "set"
  ],
  "additionalProperties": false
}
```

## progress.complete

```json
{
  "oneOf": [
    {
      "type": "object",
      "properties": {
        "fromNodeId": {
          "type": "string",
          "minLength": 1
        },
        "toNodeId": {
          "type": "string",
          "minLength": 1
        },
        "actualCompleteDate": {
          "type": "string"
        }
      },
      "required": [
        "fromNodeId",
        "toNodeId",
        "actualCompleteDate"
      ],
      "additionalProperties": false
    },
    {
      "type": "object",
      "properties": {
        "updates": {
          "type": "array",
          "minItems": 1,
          "maxItems": 100,
          "items": {
            "type": "object",
            "properties": {
              "fromNodeId": {
                "type": "string",
                "minLength": 1
              },
              "toNodeId": {
                "type": "string",
                "minLength": 1
              },
              "actualCompleteDate": {
                "type": "string"
              }
            },
            "required": [
              "fromNodeId",
              "toNodeId",
              "actualCompleteDate"
            ],
            "additionalProperties": false
          }
        }
      },
      "required": [
        "updates"
      ],
      "additionalProperties": false
    }
  ],
  "description": "登记一条实际完成日期或用 updates 一次登记同一计划的多条，按一次版本保护提交。"
}
```

## plan.scopedUpdate

```json
{
  "type": "object",
  "properties": {
    "actions": {
      "type": "array",
      "minItems": 1,
      "maxItems": 3,
      "items": {
        "oneOf": [
          {
            "type": "object",
            "properties": {
              "id": {
                "type": "string",
                "minLength": 1
              },
              "op": {
                "const": "history.undo"
              },
              "dependsOn": {
                "type": "array",
                "maxItems": 1,
                "items": {
                  "type": "string",
                  "minLength": 1
                }
              },
              "historyId": {
                "type": "string",
                "minLength": 1
              },
              "nodeId": {
                "type": "string",
                "minLength": 1
              },
              "before": {
                "type": "string"
              },
              "after": {
                "type": "string"
              }
            },
            "required": [
              "id",
              "op",
              "dependsOn",
              "historyId",
              "nodeId",
              "before",
              "after"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "id": {
                "type": "string",
                "minLength": 1
              },
              "op": {
                "const": "review.submit"
              },
              "dependsOn": {
                "type": "array",
                "maxItems": 1,
                "items": {
                  "type": "string",
                  "minLength": 1
                }
              }
            },
            "required": [
              "id",
              "op",
              "dependsOn"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "id": {
                "type": "string",
                "minLength": 1
              },
              "op": {
                "const": "progress.complete"
              },
              "dependsOn": {
                "type": "array",
                "maxItems": 1,
                "items": {
                  "type": "string",
                  "minLength": 1
                }
              },
              "date": {
                "type": "string",
                "minLength": 1
              },
              "edges": {
                "type": "array",
                "minItems": 1,
                "maxItems": 100,
                "items": {
                  "type": "object",
                  "properties": {
                    "fromNodeId": {
                      "type": "string",
                      "minLength": 1
                    },
                    "toNodeId": {
                      "type": "string",
                      "minLength": 1
                    }
                  },
                  "required": [
                    "fromNodeId",
                    "toNodeId"
                  ],
                  "additionalProperties": false
                }
              }
            },
            "required": [
              "id",
              "op",
              "dependsOn",
              "date",
              "edges"
            ],
            "additionalProperties": false
          }
        ]
      }
    },
    "reportMilestoneNodeId": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "actions"
  ],
  "additionalProperties": false
}
```

## graph.relations

```json
{
  "type": "object",
  "properties": {},
  "required": [],
  "additionalProperties": false
}
```

## graph.inspect

```json
{
  "type": "object",
  "properties": {},
  "required": [],
  "additionalProperties": false
}
```

## graph.simplify

```json
{
  "type": "object",
  "properties": {},
  "required": [],
  "additionalProperties": false
}
```

## plan.list

```json
{
  "type": "object",
  "properties": {},
  "required": [],
  "additionalProperties": false
}
```

## plan.get

```json
{
  "type": "object",
  "properties": {},
  "required": [],
  "additionalProperties": false
}
```

## plan.export

```json
{
  "type": "object",
  "properties": {},
  "required": [],
  "additionalProperties": false
}
```

## plan.archive

```json
{
  "type": "object",
  "properties": {},
  "required": [],
  "additionalProperties": false
}
```

## plan.restore

```json
{
  "type": "object",
  "properties": {},
  "required": [],
  "additionalProperties": false
}
```

## node.list

```json
{
  "type": "object",
  "properties": {},
  "required": [],
  "additionalProperties": false
}
```

## edge.list

```json
{
  "type": "object",
  "properties": {},
  "required": [],
  "additionalProperties": false
}
```

## progress.read

```json
{
  "type": "object",
  "properties": {},
  "required": [],
  "additionalProperties": false
}
```

## review.status

```json
{
  "type": "object",
  "properties": {},
  "required": [],
  "additionalProperties": false
}
```

## review.submit

```json
{
  "type": "object",
  "properties": {},
  "required": [],
  "additionalProperties": false
}
```

## review.approve

```json
{
  "type": "object",
  "properties": {},
  "required": [],
  "additionalProperties": false
}
```

## history.list

```json
{
  "type": "object",
  "properties": {},
  "required": [],
  "additionalProperties": false
}
```

## project.list

```json
{
  "type": "object",
  "properties": {},
  "required": [],
  "additionalProperties": false
}
```

## group.list

```json
{
  "type": "object",
  "properties": {},
  "required": [],
  "additionalProperties": false
}
```

## task.list

```json
{
  "type": "object",
  "properties": {},
  "required": [],
  "additionalProperties": false
}
```

## user.list

```json
{
  "type": "object",
  "properties": {},
  "required": [],
  "additionalProperties": false
}
```

## site.session

```json
{
  "type": "object",
  "properties": {},
  "required": [],
  "additionalProperties": false
}
```

## system.version

```json
{
  "type": "object",
  "properties": {},
  "required": [],
  "additionalProperties": false
}
```

## system.health

```json
{
  "type": "object",
  "properties": {},
  "required": [],
  "additionalProperties": false
}
```

## system.capabilities

```json
{
  "type": "object",
  "properties": {},
  "required": [],
  "additionalProperties": false
}
```

## site.inspect

```json
{
  "type": "object",
  "properties": {},
  "required": [],
  "additionalProperties": false
}
```

## site.capabilities

```json
{
  "type": "object",
  "properties": {},
  "required": [],
  "additionalProperties": false
}
```

## site.context

```json
{
  "type": "object",
  "properties": {
    "projectGroups": {
      "enum": [
        "all",
        "selected",
        "omit"
      ]
    }
  },
  "required": [],
  "additionalProperties": false
}
```

## site.tabs

```json
{
  "type": "object",
  "properties": {},
  "required": [],
  "additionalProperties": false
}
```

## site.compatibility

```json
{
  "type": "object",
  "properties": {},
  "required": [],
  "additionalProperties": false
}
```

## site.permissions

```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "action",
    "id"
  ],
  "properties": {
    "action": {
      "enum": [
        "records.linkNode",
        "records.submitProjectStage",
        "records.excludeProjectCheck",
        "records.review",
        "task.assign",
        "task.updateStatus",
        "records.submit",
        "records.link"
      ]
    },
    "id": {
      "type": "string",
      "minLength": 1
    },
    "kind": {
      "enum": [
        "project",
        "task"
      ]
    },
    "stage": {
      "enum": [
        "tasks",
        "keys",
        "plan"
      ]
    },
    "issue": {
      "type": "string",
      "minLength": 1
    },
    "fromNodeId": {
      "type": "string",
      "minLength": 1
    },
    "toNodeId": {
      "type": "string",
      "minLength": 1
    },
    "submission": {
      "enum": [
        "direct",
        "review"
      ]
    }
  }
}
```

## history.undo

```json
{
  "type": "object",
  "properties": {
    "reviewToken": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [],
  "additionalProperties": false
}
```

## history.redo

```json
{
  "type": "object",
  "properties": {
    "reviewToken": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [],
  "additionalProperties": false
}
```

## history.pending

```json
{
  "type": "object",
  "properties": {
    "recordUpdateProof": {
      "type": "object",
      "properties": {
        "receiptId": {
          "type": "string",
          "minLength": 1
        },
        "command": {
          "type": "object"
        }
      },
      "required": [
        "receiptId",
        "command"
      ],
      "additionalProperties": false
    }
  },
  "required": [],
  "additionalProperties": false
}
```

## history.preview

```json
{
  "type": "object",
  "properties": {
    "direction": {
      "enum": [
        "undo",
        "redo",
        "point"
      ]
    },
    "historyId": {
      "type": "string",
      "minLength": 1
    },
    "point": {
      "enum": [
        "before",
        "after"
      ]
    }
  },
  "required": [
    "direction"
  ],
  "additionalProperties": false
}
```

## history.diff

```json
{
  "type": "object",
  "properties": {
    "historyId": {
      "type": "string",
      "minLength": 1
    },
    "point": {
      "enum": [
        "before",
        "after"
      ]
    },
    "compareId": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "historyId"
  ],
  "additionalProperties": false
}
```

## history.restorePoint

```json
{
  "type": "object",
  "properties": {
    "historyId": {
      "type": "string",
      "minLength": 1
    },
    "point": {
      "enum": [
        "before",
        "after"
      ]
    },
    "reviewToken": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "historyId"
  ],
  "additionalProperties": false
}
```

## history.resolvePending

```json
{
  "type": "object",
  "properties": {
    "acknowledge": {
      "const": true
    },
    "reviewToken": {
      "type": "string",
      "minLength": 1
    },
    "recordUpdateProof": {
      "type": "object",
      "properties": {
        "receiptId": {
          "type": "string",
          "minLength": 1
        },
        "command": {
          "type": "object"
        }
      },
      "required": [
        "receiptId",
        "command"
      ],
      "additionalProperties": false
    }
  },
  "required": [
    "acknowledge",
    "reviewToken"
  ],
  "additionalProperties": false
}
```

## site.html.begin

```json
{
  "type": "object",
  "properties": {
    "kind": {
      "enum": [
        "raw",
        "offline"
      ]
    }
  },
  "required": [
    "kind"
  ],
  "additionalProperties": false
}
```

## site.html.chunk

```json
{
  "type": "object",
  "properties": {
    "exportId": {
      "type": "string",
      "minLength": 1
    },
    "offset": {
      "type": "integer",
      "minimum": 0
    }
  },
  "required": [
    "exportId",
    "offset"
  ],
  "additionalProperties": false
}
```

## site.html.release

```json
{
  "type": "object",
  "properties": {
    "exportId": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "exportId"
  ],
  "additionalProperties": false
}
```

## plan.batch

```json
{
  "type": "object",
  "properties": {
    "flowCheck": {
      "type": "object",
      "properties": {
        "nodes": {
          "type": "array",
          "minItems": 1,
          "maxItems": 100,
          "items": {
            "type": "object",
            "properties": {
              "id": {
                "type": "string",
                "minLength": 1
              },
              "name": {
                "type": "string",
                "minLength": 1
              },
              "content": {
                "type": "string"
              },
              "kind": {
                "enum": [
                  "outcome",
                  "category",
                  "event",
                  "auxiliary"
                ]
              }
            },
            "required": [
              "id",
              "name",
              "kind"
            ],
            "additionalProperties": false
          }
        },
        "dependencies": {
          "type": "array",
          "maxItems": 300,
          "items": {
            "type": "object",
            "properties": {
              "from": {
                "type": "string",
                "minLength": 1
              },
              "to": {
                "type": "string",
                "minLength": 1
              }
            },
            "required": [
              "from",
              "to"
            ],
            "additionalProperties": false
          }
        },
        "works": {
          "type": "array",
          "maxItems": 300,
          "items": {
            "type": "object",
            "properties": {
              "id": {
                "type": "string",
                "minLength": 1
              },
              "fromNodeId": {
                "type": "string",
                "minLength": 1
              },
              "toNodeId": {
                "type": "string",
                "minLength": 1
              },
              "estimateDays": {
                "type": "object",
                "properties": {
                  "minimum": {
                    "type": "number",
                    "minimum": 0
                  },
                  "likely": {
                    "type": "number",
                    "minimum": 0
                  },
                  "maximum": {
                    "type": "number",
                    "minimum": 0
                  }
                },
                "required": [
                  "minimum",
                  "likely",
                  "maximum"
                ],
                "additionalProperties": false
              }
            },
            "required": [
              "id",
              "fromNodeId",
              "toNodeId",
              "estimateDays"
            ],
            "additionalProperties": false
          }
        }
      },
      "required": [
        "nodes",
        "dependencies"
      ],
      "additionalProperties": false,
      "description": "用户确认的目标图纸清单（已包含本次明确同意的修改），不上传网站；默认逐字、逐编号及逐直接箭头比较，未列出的辅助节点也会被拒绝。kind区分完成成果、原分类、事件和明确同意的辅助点。works是完整的一对一确认工作/连线/估时映射，不是允许AI自行拆分工期。缺少映射不能认证开工依赖或工期。"
    },
    "changes": {
      "type": "array",
      "minItems": 1,
      "maxItems": 100,
      "items": {
        "oneOf": [
          {
            "type": "object",
            "properties": {
              "op": {
                "const": "plan.update"
              },
              "params": {
                "type": "object",
                "properties": {
                  "set": {
                    "type": "object",
                    "properties": {
                      "title": {
                        "type": "string",
                        "minLength": 1
                      },
                      "priority": {
                        "enum": [
                          "",
                          "P1",
                          "P2",
                          "P3"
                        ]
                      },
                      "startDate": {
                        "type": "string"
                      },
                      "deadlineDate": {
                        "type": "string"
                      }
                    },
                    "required": [],
                    "additionalProperties": false
                  }
                },
                "required": [
                  "set"
                ],
                "additionalProperties": false
              }
            },
            "required": [
              "op",
              "params"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "op": {
                "const": "schedule.updateInputs"
              },
              "params": {
                "type": "object",
                "properties": {
                  "set": {
                    "type": "object",
                    "properties": {
                      "title": {
                        "type": "string",
                        "minLength": 1
                      },
                      "priority": {
                        "enum": [
                          "",
                          "P1",
                          "P2",
                          "P3"
                        ]
                      },
                      "startDate": {
                        "type": "string"
                      },
                      "deadlineDate": {
                        "type": "string"
                      }
                    },
                    "required": [],
                    "additionalProperties": false
                  }
                },
                "required": [
                  "set"
                ],
                "additionalProperties": false
              }
            },
            "required": [
              "op",
              "params"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "op": {
                "const": "node.create"
              },
              "params": {
                "type": "object",
                "properties": {
                  "id": {
                    "type": "string",
                    "minLength": 1
                  },
                  "name": {
                    "type": "string",
                    "minLength": 1
                  },
                  "content": {
                    "type": "string"
                  },
                  "ownerName": {
                    "type": "string"
                  }
                },
                "required": [
                  "id",
                  "name"
                ],
                "additionalProperties": false
              }
            },
            "required": [
              "op",
              "params"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "op": {
                "const": "node.update"
              },
              "params": {
                "type": "object",
                "properties": {
                  "id": {
                    "type": "string",
                    "minLength": 1
                  },
                  "set": {
                    "type": "object",
                    "properties": {
                      "name": {
                        "type": "string",
                        "minLength": 1
                      },
                      "content": {
                        "type": "string"
                      },
                      "owner": {
                        "type": "string"
                      }
                    },
                    "required": [],
                    "additionalProperties": false
                  }
                },
                "required": [
                  "id",
                  "set"
                ],
                "additionalProperties": false
              }
            },
            "required": [
              "op",
              "params"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "op": {
                "const": "node.batchUpdate"
              },
              "params": {
                "type": "object",
                "properties": {
                  "updates": {
                    "type": "array",
                    "items": {
                      "type": "object",
                      "properties": {
                        "id": {
                          "type": "string",
                          "minLength": 1
                        },
                        "set": {
                          "type": "object",
                          "properties": {
                            "name": {
                              "type": "string",
                              "minLength": 1
                            },
                            "content": {
                              "type": "string"
                            },
                            "owner": {
                              "type": "string"
                            }
                          },
                          "required": [],
                          "additionalProperties": false
                        }
                      },
                      "required": [
                        "id",
                        "set"
                      ],
                      "additionalProperties": false
                    }
                  }
                },
                "required": [
                  "updates"
                ],
                "additionalProperties": false
              }
            },
            "required": [
              "op",
              "params"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "op": {
                "const": "node.renumber"
              },
              "params": {
                "type": "object",
                "properties": {
                  "mapping": {
                    "type": "array",
                    "items": {
                      "type": "object",
                      "properties": {
                        "from": {
                          "type": "string",
                          "minLength": 1
                        },
                        "to": {
                          "type": "string",
                          "minLength": 1
                        }
                      },
                      "required": [
                        "from",
                        "to"
                      ],
                      "additionalProperties": false
                    }
                  },
                  "references": {
                    "type": "array",
                    "items": {
                      "type": "object",
                      "properties": {
                        "nodeId": {
                          "type": "string",
                          "minLength": 1
                        },
                        "field": {
                          "enum": [
                            "name",
                            "content"
                          ]
                        },
                        "before": {
                          "type": "string"
                        },
                        "after": {
                          "type": "string"
                        }
                      },
                      "required": [
                        "nodeId",
                        "field",
                        "before",
                        "after"
                      ],
                      "additionalProperties": false
                    }
                  }
                },
                "required": [
                  "mapping"
                ],
                "additionalProperties": false
              }
            },
            "required": [
              "op",
              "params"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "op": {
                "const": "node.remove"
              },
              "params": {
                "type": "object",
                "properties": {
                  "id": {
                    "type": "string",
                    "minLength": 1
                  }
                },
                "required": [
                  "id"
                ],
                "additionalProperties": false
              }
            },
            "required": [
              "op",
              "params"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "op": {
                "const": "node.reorder"
              },
              "params": {
                "type": "object",
                "properties": {
                  "ids": {
                    "type": "array",
                    "items": {
                      "type": "string",
                      "minLength": 1
                    },
                    "uniqueItems": true
                  }
                },
                "required": [
                  "ids"
                ],
                "additionalProperties": false
              }
            },
            "required": [
              "op",
              "params"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "op": {
                "const": "edge.create"
              },
              "params": {
                "type": "object",
                "properties": {
                  "fromNodeId": {
                    "type": "string",
                    "minLength": 1
                  },
                  "toNodeId": {
                    "type": "string",
                    "minLength": 1
                  },
                  "estimateDays": {
                    "type": "object",
                    "properties": {
                      "minimum": {
                        "type": "number",
                        "minimum": 0
                      },
                      "likely": {
                        "type": "number",
                        "minimum": 0
                      },
                      "maximum": {
                        "type": "number",
                        "minimum": 0
                      }
                    },
                    "required": [
                      "minimum",
                      "likely",
                      "maximum"
                    ],
                    "additionalProperties": false
                  },
                  "dashed": {
                    "type": "boolean"
                  },
                  "executor": {
                    "type": "string"
                  },
                  "actualCompleteDate": {
                    "type": "string"
                  }
                },
                "required": [
                  "fromNodeId",
                  "toNodeId",
                  "estimateDays"
                ],
                "additionalProperties": false
              }
            },
            "required": [
              "op",
              "params"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "op": {
                "const": "edge.update"
              },
              "params": {
                "type": "object",
                "properties": {
                  "fromNodeId": {
                    "type": "string",
                    "minLength": 1
                  },
                  "toNodeId": {
                    "type": "string",
                    "minLength": 1
                  },
                  "estimateDays": {
                    "type": "object",
                    "properties": {
                      "minimum": {
                        "type": "number",
                        "minimum": 0
                      },
                      "likely": {
                        "type": "number",
                        "minimum": 0
                      },
                      "maximum": {
                        "type": "number",
                        "minimum": 0
                      }
                    },
                    "required": [
                      "minimum",
                      "likely",
                      "maximum"
                    ],
                    "additionalProperties": false
                  },
                  "dashed": {
                    "type": "boolean"
                  },
                  "executor": {
                    "type": "string"
                  }
                },
                "required": [
                  "fromNodeId",
                  "toNodeId"
                ],
                "additionalProperties": false,
                "description": "修改估时、执行人或连线类型；实际完成日期用 progress.complete。"
              }
            },
            "required": [
              "op",
              "params"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "op": {
                "const": "edge.remove"
              },
              "params": {
                "type": "object",
                "properties": {
                  "fromNodeId": {
                    "type": "string",
                    "minLength": 1
                  },
                  "toNodeId": {
                    "type": "string",
                    "minLength": 1
                  }
                },
                "required": [
                  "fromNodeId",
                  "toNodeId"
                ],
                "additionalProperties": false
              }
            },
            "required": [
              "op",
              "params"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "op": {
                "const": "graph.simplify"
              },
              "params": {
                "type": "object",
                "properties": {},
                "required": [],
                "additionalProperties": false
              }
            },
            "required": [
              "op",
              "params"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "op": {
                "const": "task.merge"
              },
              "params": {
                "type": "object",
                "properties": {
                  "nodeIds": {
                    "type": "array",
                    "items": {
                      "type": "string",
                      "minLength": 1
                    },
                    "uniqueItems": true
                  },
                  "name": {
                    "type": "string",
                    "minLength": 1
                  },
                  "content": {
                    "type": "string"
                  },
                  "owner": {
                    "type": "string"
                  },
                  "executor": {
                    "type": "string"
                  },
                  "allowMilestones": {
                    "type": "boolean"
                  }
                },
                "required": [
                  "nodeIds",
                  "name"
                ],
                "additionalProperties": false,
                "description": "仅支持按顺序列出的至少三个连续链节点；保留首尾、删除中间节点。中间节点必须各一入一出且无分支，首尾不能已有直接边；已有基线或链上完成进度不能直接合并。分支合并须明确映射、估时与外部依赖后使用 plan.batch，不可强行串联。"
              }
            },
            "required": [
              "op",
              "params"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "op": {
                "const": "task.split"
              },
              "params": {
                "type": "object",
                "properties": {
                  "fromNodeId": {
                    "type": "string",
                    "minLength": 1
                  },
                  "toNodeId": {
                    "type": "string",
                    "minLength": 1
                  },
                  "nodes": {
                    "type": "array",
                    "items": {
                      "type": "object",
                      "properties": {
                        "id": {
                          "type": "string",
                          "minLength": 1
                        },
                        "name": {
                          "type": "string",
                          "minLength": 1
                        },
                        "content": {
                          "type": "string"
                        },
                        "ownerName": {
                          "type": "string"
                        }
                      },
                      "required": [
                        "id",
                        "name"
                      ],
                      "additionalProperties": false
                    }
                  },
                  "segments": {
                    "type": "array",
                    "items": {
                      "type": "object",
                      "properties": {
                        "estimateDays": {
                          "type": "object",
                          "properties": {
                            "minimum": {
                              "type": "number",
                              "minimum": 0
                            },
                            "likely": {
                              "type": "number",
                              "minimum": 0
                            },
                            "maximum": {
                              "type": "number",
                              "minimum": 0
                            }
                          },
                          "required": [
                            "minimum",
                            "likely",
                            "maximum"
                          ],
                          "additionalProperties": false
                        },
                        "executor": {
                          "type": "string"
                        },
                        "dashed": {
                          "type": "boolean"
                        }
                      },
                      "required": [
                        "estimateDays"
                      ],
                      "additionalProperties": false
                    }
                  },
                  "allowDurationChange": {
                    "type": "boolean"
                  }
                },
                "required": [
                  "fromNodeId",
                  "toNodeId",
                  "nodes",
                  "segments"
                ],
                "additionalProperties": false
              }
            },
            "required": [
              "op",
              "params"
            ],
            "additionalProperties": false
          }
        ]
      }
    }
  },
  "required": [
    "changes"
  ],
  "additionalProperties": false
}
```
