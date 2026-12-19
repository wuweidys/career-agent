# 研究工具

正常 npm run web 不加载本模块。study.html 可直接在浏览器打开，无需网络。真人记录由主持人手工判定。只在获得参与者同意后启动研究服务。匿名计数不写入 IP、Cookie、JD、问题与回答内容，不开放统计查询接口。产品自身模型调用、用量库与会话行为独立于本计数器。请勿使用外部模型或个人原件进行默认测试。

## 脱敏数据演练

在项目根目录运行 node research/replay.mjs。真实模型回放需先在本机 127.0.0.1:18082 启动 OpenAI 兼容的 qwen3-4b-instruct-2507，再运行 node research/replay.mjs --real。脚本仅提交固定的合成案例。结束后自动关闭临时 Web 服务，模型由启动者关闭。运行 node research/audit.mjs 可由本地历史原始文件重算 15 组配对结果，1 表示存在、0 表示不存在，引用存在不等于引用正确。

## 本机真人测试

在已启动上述本机模型的情况下，在新的 PowerShell 窗口运行以下命令。先告知并征得同意。若模型没有启动，请勿填写外部密钥代替本地服务。

    $env:STUDY_CONSENT='yes'
    $env:CAREER_AGENT_API_BASE='http://127.0.0.1:18082/v1'
    $env:CAREER_AGENT_MODEL='qwen3-4b-instruct-2507'
    $env:DASHSCOPE_API_KEY='local'
    $env:CAREER_AGENT_TIMEOUT_MS='240000'
    $env:CAREER_AGENT_PORT='15681'
    node research/start.mjs --real

只在本机浏览器访问 http://127.0.0.1:15681/ 。测试后 Ctrl+C 并关闭本次终端。用 study.html 载入 data/study 中的 JSON 查看匿名聚合。synthetic 表示自动回放，participant 表示主持人研究模式。mock 与 model 分开。禁止把自动回放合并进真人结果。

## 统计边界

每次启动独立统计。会话标识只在内存中去重，退出后清空。首页刷新增加 events，不增加 sessions。只对白名单路由按成功响应计数，400、409、500 单列。job_started 表示启动请求完成，ask_processed 仅表示请求已处理，均不保证模型内容正确。拒绝、确认按访谈动作统计，职业档案手工确认不算访谈确认。页面展示与操作计数不是有序漏斗。真正的完成、证据价值与最终采纳由主持人核对。无长期用户跟踪，不计算留存。运行 npm test 验证测试用例。
