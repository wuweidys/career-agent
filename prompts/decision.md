# Decision v1.0

> V2 设计参考。V3.1 实际运行的四个任务指令和输入输出契约见 [src/tasks.ts](../src/tasks.ts)。
输入：goal, mode, session_state, job requirements, relevant evidence, last user input, asked topics, pending candidates, allowed_actions, remaining budget。
在 schemas/decision.schema.json 的动作枚举及程序允许列表中选择一个下一行动。优先停止/跳过意愿；已有候选待确认时请求确认，不自行 SAVE；收到新事实可 EXTRACT；已知/否认/跳过主题不重复；未知且有关联线索才 ASK，按岗位重要性、信息缺失、新增价值、回答便利性排序；无有效线索则 SWITCH 或 STOP。只有收到真实确认事件且程序允许时请求 SAVE。用户请求生成且证据有效才 GENERATE。输出简短 reason、target、相关证据ID、action 与用户交互文字；不要输出内部思维链。程序校验所有行动参数与状态，任何模型自报 status 不构成授权。
