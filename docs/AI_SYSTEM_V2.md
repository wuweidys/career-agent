# AI 系统详细设计 V2.0（待实现）
## 1. Agent 边界
单决策 Agent + 确定性 Workflow + 六项 Skill + Context Builder + Evidence Base。模型理解/推荐/提问/生成；程序校验状态、权限、来源、确认事件、数值、写入和导出。用户拥有最终选择与停止权。模型自主选择受限动作才可称 Agent；固定编排如实称 Workflow。

## 2. 状态与行动
Session: user/session ID, mode(explore/job_match), goal, active_job_id, selected_direction, stage, asked_questions（含主题及答案状态）, confirmed/pending evidence IDs, unknowns/denials（含场景与时间）, turn_count, question_budget, stop_requested, revision。
状态阶段：input → exploring/matching → interviewing → awaiting_user/awaiting_confirmation → ready → completed；错误可恢复。确认、停止、写入不得由模型自行宣称成功。
行动枚举 RETRIEVE, ANALYZE, ASK, EXTRACT, CONFIRM, SAVE, SWITCH, GENERATE, STOP。参照 schemas/decision.schema.json；reason 是可审阅的简短依据而非内部思维链。
- RETRIEVE 只读用户授权数据；ANALYZE 根据当前模式加载技能；ASK 一次一个主题、无诱导，程序登记问题并暂停；EXTRACT 从实际用户消息产生候选记录；CONFIRM 展示明确字段、允许逐条修正/拒绝；SAVE 只有程序收到对应候选ID+版本的明确确认事件才能执行，事务内写入；SWITCH 更新探索方向；GENERATE 仅在用户要求生成且已确认有效事实可用时执行；STOP 不再追问并返回当前结果。
- 每次 Observe → Decide → Validate → Act → Update；ASK/CONFIRM 等待用户事件，不在后台循环。程序设置每次请求内部动作上限（建议3）、超时、重试上限（建议1），失败不改变已确认数据。
- 问题排序：岗位相关性、未知程度、潜在新增价值、回答成本。先定性排序，不实现未经验证的权重。已有事实/明确否认/已跳过主题不重复追问。区分未知与确认缺口；否认仅限当前事实的适用范围及时间。
- 暂定每轮最多5个问题，用户可选择继续；用户停止立即优先，关键未知已解决、无合理线索、连续无法增加信息或预算用尽时输出阶段结果。不能因缺口阻止用户查看报告；简历不含未知事实。

## 3. Workflow
探索：自然语言 → 职业探索（明确依据/假设）→ 用户选方向 → 追问循环 → 用户确认 → 写入 → 更新地图。
目标：JD与经历 → JD分析 → 检索 → 证据匹配 → 追问循环 → 匹配报告 → 用户请求简历 → 生成 → 程序引用校验 + 语义一致性检查 → 修正/人工核对 → 用户预览/编辑/导出。两入口共用证据库，切换岗位不丢已确认事实。用户编辑生成文字后须再校验。

## 4. Context Engineering
每次根据任务组装 system、当前技能、用户基本档案的必要部分、当前目标/JD及需求、相关经历和证据（状态、来源、限制）、工作状态、必要的最近对话、工具结果。系统/技能指令与非可信用户数据分离，JD/上传内容不获得执行权限。禁止将其他用户数据、隐藏测试答案、密钥、无关联系方式传给模型。
短期：本会话近期消息；工作：结构化任务状态和已问主题；长期：用户同意保存且确认的事实。原始来源保留，摘要不能覆盖原文。初始可全量读取少量事实；数据增多用标签+关键词筛选，必要时扩大检索避免漏掉可迁移经历。无需向量/图数据库；后续根据召回失败案例判断。

## 5. Prompt 与数据
prompts/ 与 skills/ 模块化加载，可合并调用。schemas/ 是 JSON Schema 草案，程序另做业务校验（ID 存在、归属、引用版本、用户确认事件、计算）。字段版本由后端分配，不信任模型伪造。模型错误格式最多有限重试。
七个逻辑实体 users, experiences, evidences, jobs, agent_sessions, messages, resumes；另有 skill mappings/matches 作为派生数据或关联表。experience: id, user_id, type, title, role, timeframe, raw_description; job: id, user_id, raw_jd, requirements; message: id, session_id, role, content, timestamp; resume: id, user_id, job_id, version, sections/bullets{text,evidence_refs[{id,version}]}, validation_state。证据最小单位为可独立引用的事实，保留原始消息/文档片段，个人与团队贡献、场景、完成状态、数字。UNKNOWN 为待探索项而非正式事实；pending/confirmed/rejected/superseded/deleted 为候选与记录生命周期。修订创建新版本、旧版本不可供新生成；删除应按隐私要求清理，已有草稿标需刷新。标签与职业方向为可变推断，不自动等同事实。用户确认非第三方验证。

## 6. 工程与模型候选
优先 Next.js + TypeScript、服务端接口、SQLite 本地、普通程序自定义状态循环；多用户上线再评估 PostgreSQL 与认证。候选非锁定。模型先一个平衡型、统一适配器，核实实际可用 API ID、价格、地区、结构化输出支持与预算；不采用对话中曾举例但未复核的模型名称/价格作为配置。先 mock 测 UI/状态，再用真实 API 测效果。复杂语义任务优先强/平衡模型，简单分类可后续测试轻量模型，计算/权限/写入用程序。路由、微调、向量库、多 Agent 暂缓。记录实际输入/输出/缓存/推理等计费 usage（以供应商口径为准），成本=各计费项 token×单价/百万+工具费用；模型费用不等于总运营成本。服务端密钥、限额、用户隔离、删除、日志脱敏必须在公开部署前完成。

## 7. Evaluation
见 eval/EVAL_PROTOCOL.md。先通过工程红线测试，再以同模型、同初始资料、相同回答机会对照普通提示词。真实匿名案例和合成分支分别报告；不声称市场领先或提高录用率。阈值与模型选型均待实测。
