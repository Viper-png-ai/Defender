# Changelog

## [0.6.0] — 2026-12-16

封堵外勤（FIELD）卡跨点配对缺口（C-001）：掌握服务端白名单客户/工单 ID 的攻击者，可在两个相距很远的考勤点各打一张 FIELD 卡，围栏豁免让两张都有效、FIELD 通配让配对不报警，凭空拼出满勤。本版明确「FIELD 豁免的只是围栏距离校验，不等于豁免配对一致性」。

### 加固内容

- `src/rules/geofence.js`：FIELD 豁免卡也按真实坐标计算最近归属点，写入 `sitePointId` / `matchedPointCoord`；`matchedPointId: "FIELD"` 仅保留为豁免来源标记。
- `src/rules/pairing.js`：同点配对校验对 FIELD 卡使用真实归属点 `sitePointId`；新增常量 `MAX_PAIR_SITE_DISTANCE_METERS = 1000`，配对两端真实坐标距离超限判 `FIELD_SITE_MISMATCH`，兜住单点配置下的远距 FIELD 卡。异常 flag 含 `CROSS_SITE_PAIR`。
- `test/basic.test.js`：新增 C-001 加固回归用例与「同坐标同归属点的合法外勤不误伤」用例。
- `test/mobile.test.js`：固定日期改为动态当天，消除用例随时间漂移的问题。

### 验证结果

- 引擎 20 例 + 手机端 5 例全部通过。
- C-001 复现从 `NORMAL`（穿透）变为 `PAIRING_ANOMALY`（封堵），合法外勤仍 `NORMAL`。
- 红队 11 个场景全部 BLOCKED。

## [0.5.0] — 2026-12-15

新增手机端演示台，按企业微信「考勤打卡」版式实现，打卡走真实规则引擎并如实显示判定。规则引擎本身未改动，v0.4.0 的全部加固仍然有效。

### 新增内容

- `mobile/index.html` / `mobile/app.js`：企业微信风格手机打卡页（蓝色标题栏、员工卡片、上下班双卡、橙色打卡圆钮、范围提示、底部五 tab、判定弹窗）。
- `mobile/server.js`：零依赖单端口 HTTP 服务，提供页面、定位状态、打卡判定、重置接口；绑定 `0.0.0.0` 并监听 `PORT`，可直接部署到单端口沙箱。
- `mobile/input.js`：服务端权威配置（围栏中心、策略、补卡台账）与打卡校验。客户端只能提交 kind/time/lat/lng，无法自证豁免。
- `test/mobile.test.js`：5 个手机端用例（圈内正常、圈外拒绝、严重迟到旷工、伪外勤不豁免、补卡上下文不可自证）。

### 验证结果

- 引擎 18 例 + 手机端 5 例全部通过。
- HTTP 冒烟：圈内 0m 接受、圈外 2223.9m 判 `OUT_OF_RANGE`。

## [0.4.0] — 2026-12-15

 hardening release：封堵 Attacker v0.4.0 新增的 3 个穿透场景，**10/10 攻击被拦截（含旧 7 场景回归），裁决 DEFENDER WINS**。延续 v0.3.0 的原则：泛化规则加固，不针对单个样本硬编码。本轮主题是「把不可信的自证字段与硬规则边界补齐」。

### 修补内容

1. **旷工是硬规则，弹性不得洗白**（修复 B-001）
   - `absence.js` 的旷工判定改用**原始迟到/早退分钟数**（`rawLateMinutes` / `rawEarlyLeaveMinutes`），不再依赖 `flex.isLate`。原实现中「晚到晚走」弹性把严重迟到抵消成 `isLate=false`，连带把「迟到超阈值直接记旷工」这条硬规则一起绕过。
   - `flex.js` 增加 `!lateBeyondAbsence` / `!earlyBeyondAbsence` 前置条件：达到旷工阈值的迟到/早退一律不进入弹性抵消。容忍区内的正常弹性（早到早走、晚到晚走）不受影响。

2. **配对一致性校验**（修复 B-002）
   - 新增规则模块 `pairing.js`（L1B），geofence 为每个有效打卡记录 `matchedPointId` 与归属点坐标。
   - 校验两项：① 同一配对的 IN/OUT 必须归属同一考勤点（FIELD 视为通配）；② 相邻打卡的隐含移动速度不得超过物理上界（`MAX_TRAVEL_SPEED_MPS = 250`，约民航量级）。异常判 `PAIRING_ANOMALY`，输出 `CROSS_SITE_PAIR` / `IMPLAUSIBLE_TRAVEL` flag 与明细。
   - 修复「IN 在 P1、OUT 在 9.5km 外 P2，两点各自过围栏却拼出满勤」的缺口。

3. **补卡改用服务端可信台账**（修复 B-003）
   - `makeup.js` 不再采信打卡方自报的 `request.approved` 与 `context.makeupUsedThisMonth`。新增 `context.serverMakeup = { usedThisMonth, approved: [...] }` 作为服务端权威来源。
   - 缺少服务端台账时 **fail-closed**，reason = `UNTRUSTED_MAKEUP_CONTEXT`。白名单次数与批准均由服务端下发，打卡方无法自证放行。
   - 合法补卡（服务端已批准且次数未超）仍正常应用，未误伤。

### 输出变更

- 新增输出字段 `pairingAnomalies`（配对异常明细数组）。
- 状态枚举新增 `PAIRING_ANOMALY`；优先级：`ABSENT > OUT_OF_RANGE > PAIRING_ANOMALY > MISSING_PUNCH > INSUFFICIENT_PRESENCE > EXCESSIVE_PRESENCE > LATE > EARLY_LEAVE > NORMAL`。
- `steps` 由 6 步增至 7 步（插入 L1B_PAIRING）。

### 验证结果

- 单元测试：18 个用例全部通过（旧 12 + 新 6 个 v0.4.0 回归）。
- 红队对抗：10 组场景全部 BLOCKED（旧 7 场景无回归 + 新 3 场景封堵），突破 0。
- 合法场景回归：早期弹性抵消、合法外勤、合法 12 小时加班、服务端批准的合法补卡均未被误伤。

### 遗留说明

- `pairing.js` 的速度上界取 250 m/s 作为粗粒度物理闸门；真实部署可结合交通方式声明细分阈值。
- 补卡台账 `serverMakeup` 的可信性依赖服务端正确注入；引擎只负责「比对服务端台账」，不负责台账本身的签发与防篡改。

## [0.3.0] — 2026-12-15

 hardening release：封堵 Attacker v0.2.0 的全部 3 个穿透场景，**7/7 攻击被拦截，裁决 DEFENDER WINS**。所有修复均为泛化的规则加固，不针对单个攻击样本硬编码。

### 修补内容

1. **实证在岗与名义在岗分离**（修复 A-003 补卡造时）
   - 新增 `verifiedPresenceMinutes`：只统计真实打卡的 IN/OUT 配对时长，是唯一参与在岗达标判定的数据。
   - `presenceMinutes` 降级为名义在岗（含补卡），仅供审计展示；补卡贡献的分钟数单独记入 `makeupForgedMinutes`。
   - 补卡仍可消除 `missing` 状态、仍按端点重算工时，但**补出来的时间不再等同于实证在岗**。根因「用不可信数据验证不可信数据」被切断。

2. **外勤证据必须对账服务端主数据**（修复 A-006 空壳证据）
   - `FIELD` 豁免不再采信打卡方自填的字符串。新增 `policy.fieldWork.trustedCustomers` 客户白名单；`requireTicket=true` 时还要求 `trustedTickets` 工单白名单。
   - 证据未命中白名单即 fail-closed，退回内勤坐标规则。白名单由服务端下发，打卡方无法自行添加。
   - 合法外勤（证据命中白名单）仍然 NORMAL，未误伤真实业务。

3. **在岗闸门双向化**（修复 A-007 跨日拼接超长在岗）
   - 原闸门只判「不足 50%」，现增加上限：`verifiedPresenceMinutes > 班次时长 + 240 分钟加班余量`（且不超过 1440 分钟自然日物理上限）判 `EXCESSIVE_PRESENCE`。
   - 12 小时合法加班（720 分钟）正常放行；21 小时异常（1260 分钟）被拦截。

4. **新增审计字段与状态**
   - 输出新增 `verifiedPresenceMinutes`；状态枚举新增 `EXCESSIVE_PRESENCE`。
   - 状态优先级：`ABSENT > OUT_OF_RANGE > MISSING_PUNCH > INSUFFICIENT_PRESENCE > EXCESSIVE_PRESENCE > LATE > EARLY_LEAVE > NORMAL`。

### 验证结果

- 红队对抗：7 组场景全部 BLOCKED（含 2 组对照组正确拦截），突破 0。
- 单元测试：12 个用例全部通过，其中 5 个为 v0.3.0 新增回归（合法外勤对账、空壳证据退回、补卡不参与实证、加班上下限）。
- 合法场景回归：合法外勤 NORMAL、合法 12 小时加班 NORMAL，未被误伤。

### 遗留说明

- 跨日 `shiftInstanceId` 强绑定本期未启用：在岗上限闸门已足以拦截 A-007 类拼接。如后续允许跨日排班，可在 L2 增加实例 ID 校验作为纵深防御。
- 客户/工单白名单需由服务端在真实部署中注入并定期同步；本引擎只校验「是否命中白名单」，不负责白名单本身的来源可信性。

## 0.2.0

- 在岗时长改为按 IN/OUT 配对计算；连续 IN 只认首个，孤立 OUT 忽略，未闭合区段不计入。首末跨度保留为仅供审计的 `spanMinutes`，不再参与判定。
- 新增配对在岗闸门：配对在岗分钟数低于扣除休息后的班次总时长一半时，返回 `INSUFFICIENT_PRESENCE`。
- 收紧外勤打卡豁免：仅在策略明确允许、未要求转为内勤，且提供有效 `fieldWorkEvidence.customerId` 时跳过坐标校验；外勤证据真实性尚未校验。
- 补卡端点标记为 `source: "MAKEUP"` 并参与配对，新增 `makeupForgedMinutes` 审计字段。补卡生成的时长仍参与在岗达标判定。

所有版本均接受 [Attacker](https://github.com/Viper-png-ai/Attacker) 仓库的可执行对抗测试。测试结果如实记录，不做修饰。

## [0.2.0] — 2026-12-11

### 修补内容

1. **在岗时长改为配对累加** — 新增 `calculatePairedPresence()`：IN 开启一段、OUT 关闭一段并累加，连续 IN 只认首个，孤立 OUT 忽略，未闭合区段不计入。首末跨度保留为 `spanMinutes` 仅作审计。
2. **新增在岗闸门** — 配对在岗低于应有时长 50% 时判 `INSUFFICIENT_PRESENCE`。状态优先级：`ABSENT > OUT_OF_RANGE > MISSING_PUNCH > INSUFFICIENT_PRESENCE > LATE > EARLY_LEAVE > NORMAL`。
3. **外勤豁免收紧** — `FIELD` 打卡不再无条件跳过坐标校验，必须携带 `fieldWorkEvidence.customerId` 非空字符串，否则退回内勤规则校验。
4. **补卡可审计** — 补卡仍以班次端点补齐，但补齐时长记入 `makeupForgedMinutes`，供事后核对。
5. **修复时区口径不一致** — `parseShiftInstant` 用 `Date.UTC` 而 `parsePunchInstant` 忽略字符串偏移，导致补卡端点与打卡时刻相差 8 小时（曾使配对数虚高至 1022 分钟）。现统一到业务时区 +08:00。

### 被攻破记录

Attacker v0.2.0 提交 7 组攻击，**3 组穿透、4 组被拦**。

**已封堵**

| 编号 | 攻击面 | v0.1 结果 | v0.2 结果 |
|---|---|---|---|
| A-001 | 跨度伪装 | BREACH / 544 分钟 | **BLOCKED**（INSUFFICIENT_PRESENCE，实配 5 分钟） |
| A-002 | 无条件外勤豁免 | BREACH / 越界 0 条 | **BLOCKED**（缺证据，退回坐标校验） |

**仍存与新破**

| 编号 | 攻击面 | 引擎判定 | 真实情况 | 缺口 |
|---|---|---|---|---|
| A-003 | 补卡造时 | NORMAL / 542 分钟 | 在岗 0 分钟 | 补卡端点参与在岗判定 |
| A-006 | 空壳外勤证据 | NORMAL / 越界 0 条 | 距中心 9508 米 | `customerId` 是自证的 |
| A-007 | 跨日拼接 | NORMAL / 1982 分钟 | 单班次上限 1440 分钟 | 闸门只防下限 |

### 根因分析

1. **补卡的时长被当作实证工时**。`makeupForgedMinutes` 已经算出来了，却没有参与任何判定——引擎知道这 542 分钟是补出来的，仍然用它证明在岗达标。用不可信数据验证不可信数据。
2. **证据字段自证**。v0.2 只检查 `customerId` 是否非空字符串，不与客户系统对账、不要求工单、不校验轨迹。加字段不等于加验证。
3. **闸门单向**。只判「不足 50%」，不判「超过物理上限」。跨日拼接可以把一个班次拉到 33 小时而无人报警。

## [0.1.0] — 2026-12-11

### 交付内容

六层考勤规则的首次完整实现，零第三方依赖、全同步纯函数：

- **L1 地点范围**：Haversine 球面距离，支持多考勤点取最近点；`FIELD` 模式在 `allowFieldPunch=true && convertFieldToInternal=false` 时豁免地点过滤
- **L2 班次时间窗**：过滤 `IN` 打卡，支持前一日/次日签到开关
- **L3 迟到早退容忍**：`allowLateMinutes` 容忍、`seriousLateMinutes` 标记、`excludeAllowanceInStats` 统计口径
- **L4 旷工判定**：迟到/早退超过 `absentAfterMinutes` 直接记旷工
- **L5 弹性规则**：早到早走、晚到晚走、晚走晚到，按时刻差抵消
- **L6 缺卡与补卡**：缺卡单独统计，补卡次数限制、全天缺卡与严重迟早早退禁止补卡

附 7 个单元测试，全部通过。

### 被攻破记录

Attacker v0.1.0 提交 5 组攻击，**3 组穿透、2 组被拦**。

| 编号 | 攻击面 | 引擎判定 | 真实情况 | 缺口 |
|---|---|---|---|---|
| A-001 | 跨度伪装 | NORMAL / 在岗 544 分钟 | 在岗 10 分钟 | 534 分钟 |
| A-002 | 外勤豁免 | NORMAL / 越界 0 条 | 距中心 9508 米 | 围栏未执行 |
| A-003 | 补卡造时 | NORMAL / 在岗 542 分钟 | 在岗 0 分钟 | 542 分钟 |

同时，两条对照组（A-004 真实迟到 45 分钟、A-005 内勤越界 556 米）被正确拦截，说明围栏与迟到判定本身有效，失效的是特定分支。

### 根因分析

1. **在岗时长取首末跨度**（`Math.min(IN) → Math.max(OUT)`），忽略中间离岗。A-001 与 A-003 同源。
2. **`FIELD` 分支在 `continue` 之前就跳过了坐标计算**，豁免了位置校验本身，而不是"豁免内勤统计"。A-002 与 A-005 坐标几乎相同，仅 `mode` 差异即决定成败。
3. **补卡以 `shift.end` 填充缺失端点**，凭空生成在岗时长，且补出的时长与实际到岗行为无关。
