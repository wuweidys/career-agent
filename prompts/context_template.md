# Context Builder 模板

> V2 设计参考。V3.1 实际运行的四个任务指令和输入输出契约见 [src/tasks.ts](../src/tasks.ts)。
固定可信指令：system.md + 当前 skill 或 decision.md + 输出 schema + allowed_actions（由程序生成）。
非可信数据 JSON：user_profile_minimal, goal, mode, raw_jd, structured_requirements, relevant_experiences, confirmed_evidence_with_sources_and_versions, pending_evidence, unknowns, scoped_denials, asked_topics, recent_messages, latest_user_message, tool_results, remaining_question_budget。
不要把模板中的示例当成实际信息；缺失字段设 null/空数组，明确未知。不发送 eval hidden_ground_truth/expected、无关个人信息、密钥。检索不足可扩大范围；不可无依据生成。
