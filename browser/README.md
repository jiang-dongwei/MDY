# MDY 计划站浏览器 · Windows x64

在地址栏输入网址，Enter 打开。Ctrl+L 定位地址栏，Ctrl+T 新建标签，Ctrl+W 关闭当前标签，Ctrl+Tab 切换。账号分别保存浏览数据。

右栏宽 52 像素。「连接」在单账号时直接连接，有多个账号时可多选。「账号」按需添加登录记录，密码由 Windows 保护，已开启自动登录的账号随浏览器启动。账号编辑卡片点出即收起，未保存输入保留在当前窗口内存，退出浏览器后丢弃。「设置」提供隐藏旧计划栏和查看日志。

## Codex

固定服务名 mdy-workspace，入口 CodexBridge.exe --mcp workspace。首次在浏览器连接后由 Codex 的新会话加载，此后按当前安装版本调度模块。MCP 工具按计划、节点、关系、项目、任务、审核、进度、历史记录等协议域提供，mdy_accounts 仅列出本次勾选的账号。mdy_batch 按账号和预览编号执行，分别回读结果。执行需要本次确认，网站权限仍适用。

## 偏好

右栏「偏好」支持直接编辑。保存后，通用偏好全文会同步到 mkiekuum/mdy-terminal 的公开 GitHub Issue。AI 完成修改并回读后会邀请总结，展示准确全文供数字确认。同一安装后续修改更新同一条反馈。首次同步可使用本机 GitHub CLI 登录或在偏好卡中提供仅对此仓库具有 Issues 读写权限的 GitHub 令牌。网络中断时先保存在本机，浏览器运行时重试。

Windows x64 完整安装包内置 Chromium 和 Node。首次安装会生成固定入口与通用 MCP 配置；已有客户端支持从「连接」复制配置。网站账号仍需使用自己的登录资料。

## 更新

启动时及运行期间每 30 分钟读取 mkiekuum/mdy-terminal 的 GitHub Releases。后台下载、核验 SHA-256 并解包，当前窗口有焦点时提示版本、最多三条更新内容和立即重启。版本独立于账号及 MCP 连接配置。

浏览器发布使用 browser-vX.Y.Z 正式标签。附上 dist/browser 中对应版本的完整包及组件包。组件包文件名包含匹配的 Electron 版本与 Node 指纹，可用于 MCP、UI 更新，完整包用于首次安装和需要更换内核的更新。保留上一版本用于回滚。

## 构建

在 Windows 运行 python browser/build.py --terminal <终端便携包目录>。需要 Python 3.11+ 和 .NET Framework 4.8。可通过 --engine <官方 Electron 压缩包> 使用本地引擎缓存。