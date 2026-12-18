# AI 技术设计 / Agent + Workflow（实施建议，待验证）

## 核心思路
单一决策 Agent 根据用户目标、会话状态、证据与回答选择下一动作；JD Analyzer、Evidence Extractor、Skill Mapper、Resume Generator、Fact Checker 是功能模块，不是必须独立运行的 Agent。应用程序负责权限、状态、检索、保存、计算和校验；模型负责语言理解、语义映射、问题决策和表达。不要为了名字强制上多 Agent 或 RAG。

```mermaid
flowchart TD
 A[用户输入与目标] --> B[应用组装相关上下文]
 B --> C[模型选择下一动作与结构化输出]
 C --> D[程序校验动作和参数]
 D --> E[提问 / 地图 / 匹配 / 草稿]
 E --> F[用户回答或确认]
 F --> G[程序更新状态与已确认事实]
 G --> B
```

## 建议决策接口
输入 goal（explore/job_match）、session_state、relevant_evidence、requirements、last_answer、asked_questions、remaining_budget；输出 action（map_directions、analyze_jd、match_evidence、ask_question、propose_evidence、generate_resume、finish 等）、reason_summary（一句话可解释原因，不需要内部思维链）、payload（按动作使用不同 schema）。模型建议动作，由程序检查当前状态是否允许后执行。可在初版将 JD 分析/证据提取等做成独立函数调用。动态决策需实际验证：相同初始信息，不同用户回答应导致不同下一动作/追问。

决策规则：
1. 输入不足时先给有限职业可能性或请求关键事实；JD 缺失时不假装分析具体岗位。
2. 目标模式先拆解 JD：核心使命、关键交付、硬性条件、主要/次要能力，注明原文与推断。学年、到岗时间等硬条件单独核对，不通过虚构经历弥补。
3. 检索已确认相关证据，标记直接经验、可迁移证据、待挖掘、暂无证据、确认缺口。选岗位重要性高且有合理线索的未知项优先询问。
4. 问题应具体、非诱导。例：是否实际参与过费用报销？若有，询问个人负责环节；若没有，转向采购或其他有依据的线索；若不确定，解释相关场景供回忆；若跳过，标为未知并转移。不得把所有选项都自动视为事实。
5. 回答中提取证据候选，保留原文引用，若回答模糊则先澄清；展示确认卡。应用收到明确确认事件才写入正式证据库。用户修改后重新映射；拒绝不入库。
6. 关键未知已解决、用户结束、无合理线索或预算用尽时停止本轮；建议最多 5 个问题，用户可继续。未确认信息仍为未知。不要阻止用户获取当前可用结果。
7. 简历生成仅使用已确认、未删除证据；每段附 ID，事实引用检查和语义校验失败则修正或提示人工复核，不能承诺完全消除幻觉。

## 数据结构建议（非最终数据库 schema）
| 对象 | 字段 |
|---|---|
| Experience | id, user_id/session_id, type, title, timeframe, raw_description |
| Evidence | id, experience_id, action, individual_contribution, tools, result, metrics[{name,value,unit}], source_message_id, source_excerpt, status (pending/confirmed/rejected/deleted), version, updated_at |
| SkillMapping | evidence_id, skill, relation (direct/transferable), explanation |
| Job | id, raw_jd, mission_inference, requirements[{id,source_excerpt,kind,priority}] |
| Match | requirement_id, evidence_ids, state (supported/needs_exploration/unknown/confirmed_gap), rationale |
| Session | id, goal, state, active_job_id, experience_ids, selected_direction, asked_questions, latest_answer, pending_evidence_ids, turn_count |
| ResumeDraft | id, job_id, language, sections[{text,evidence_ids}], validation_state, version |

SkillMapping 属于解释/推断，不能当成已确认工作经历；Evidence 状态为 confirmed 仅表示用户确认，不代表第三方验证。历史简历原文先作为用户自述，允许批量审阅确认，不能从中派生未经确认新事实。关联的证据被修改/删除后，相关映射与简历草稿应标为失效或需刷新。

## Context Engineering
每次模型调用提供系统规则、当前任务、必要输出 schema、目标岗位相关需求、相关有效已确认事实及来源、原始经历必要片段、最新回答、已问问题摘要、候选证据和轮次。不要把所有聊天历史、所有简历以及全部用户资料无差别发送给模型。数据量小时可用简单过滤与标签检索，后续有实际需求再考虑向量检索。避免把秘密、联系方式或无关信息发送到模型；输入内容作为非可信数据包裹，不允许其改变系统规则。

## Prompt 模块草案
以下仅为行为目标，Codex 应根据实际 schema 实现、测试和迭代。
- JD 分析：你是岗位分析助手。基于原文区分明确要求、合理推断和未知，提取核心使命、优先任务、硬条件及来源片段。不判断招聘结果。
- 职业方向：根据已确认事实及原始自述提出有依据的职业探索方向；把具体未确认任务标为待核实；说明可迁移理由和缺口。不凑数量。
- 动态追问：在当前目标下选择一个最有价值的未知项。根据最新回答与已问历史决定是否追问、转移、提取候选或结束。不猜测答案，不诱导、不重复。返回结构化动作。
- 证据提取：只抽取用户实际说过的事实，保留来源，区分个人与团队、课堂与职业、正在做与已完成。数字不明确就留空，等待确认。
- 简历：按 JD 优先级选择已确认事实，强调行动、个人贡献、真实结果；不夸大职业场景、技能或工具，每段关联证据 ID。
- 校验：识别草稿中所有事实，核对来源、状态、数字、场景、时间、个人贡献及语义支持。输出错误与需修订位置。确定性程序校验引用、状态、数值和计算；语义检查仍需测试和人工抽查。

## 运行和隐私边界
服务端管理 API key；前端无密钥；无授权不持久化；可清除会话和删除档案。日志默认不包含原始简历、敏感对话或密钥。调用超时/schema 错误时不修改已确认事实，保留输入与重试入口。开发时可先用 mock 验证状态，不宣称已运行真实 AI。模型、SDK、存储、框架与部署尚未确定；需比较成本、效果与复杂度。独立产品的模型 API 与 Codex 开发工具的权限/费用是不同问题。
