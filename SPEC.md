# SPEC — 考勤规则引擎 v0.3.0（守方交付 · 加固版）

## 定位

忠实实现业务方提出的**六层考勤规则**，输入一天/一段的打卡记录，输出判定结果。
v0.3.0 在 v0.2.0 基础上按 CHANGELOG 既定计划做加固，封堵 Attacker 全部穿透场景。

## 技术约束

- Node.js 18+，CommonJS（`module.exports`），**零第三方依赖**
- 时间处理用 `Date` 原生能力，不引入时区库；输入时间均为带偏移的 ISO 字符串
- 不得有 `async`，全部同步纯函数（便于攻方复现）
- 代码注释用中文

## v0.3.0 相对 v0.2.0 的语义变更

### 输出新增字段

- `verifiedPresenceMinutes`：实证在岗分钟数，仅统计真实打卡（不含补卡端点）的 IN/OUT 配对时长。
- 状态枚举新增 `EXCESSIVE_PRESENCE`。

### 在岗时长口径

- `presenceMinutes` 降级为名义在岗（含补卡端点），仅供审计展示，**不参与达标判定**。
- `verifiedPresenceMinutes` 是唯一参与在岗达标的数据。`effectiveWorkMinutes = verifiedPresenceMinutes - breakMinutes`（下限 0）。
- `makeupForgedMinutes` 记录补卡贡献分钟数。补卡可消除 `missing`、可按端点重算工时，但补出的时间不等于实证在岗。

### L1 外勤证据对账（替换 v0.2.0 的「customerId 非空即豁免」）

- `FIELD` 豁免必须：`allowFieldPunch === true`、`convertFieldToInternal !== true`、
  `fieldWorkEvidence.customerId` 命中 `policy.fieldWork.trustedCustomers`；
  若 `requireTicket === true`，`ticketId` 还须命中 `trustedTickets`。
- 白名单由服务端下发，打卡方不可自行添加。证据未命中即 fail-closed，退回内勤坐标规则。
- 合法外勤（证据命中白名单）仍豁免坐标校验并判 NORMAL。

### 在岗闸门（双向，基于实证在岗）

- 下限：`verifiedPresenceMinutes < (班次时长 - 休息) × 0.5` → `INSUFFICIENT_PRESENCE`
- 上限：`verifiedPresenceMinutes > min(1440, 班次时长 + 240)` → `EXCESSIVE_PRESENCE`
- 状态优先级：`ABSENT > OUT_OF_RANGE > MISSING_PUNCH > INSUFFICIENT_PRESENCE > EXCESSIVE_PRESENCE > LATE > EARLY_LEAVE > NORMAL`

## 输入结构增补（v0.3.0）

`policy.fieldWork` 可配置：

```js
fieldWork: {
  allowFieldPunch: true,
  convertFieldToInternal: false,
  trustedCustomers: ["C-0001", "C-0002"], // 服务端客户主数据白名单
  requireTicket: true,                    // 是否要求工单对账
  trustedTickets: ["T-100"]               // 服务端工单白名单
}
```

`punches[].fieldWorkEvidence`：`{ customerId, ticketId }`，由打卡方声明，须命中上述白名单才生效。

## 验收

- `node cli.js example.json` 输出合法 JSON
- `node test/basic.test.js` 全部通过（12 例，含 5 个 v0.3.0 回归）
- Attacker v0.3.0 对抗：7/7 BLOCKED，突破 0
- 严格遵守字段名与状态枚举，不自造字段
- 合法场景不误伤：合法外勤 NORMAL、合法 12 小时加班 NORMAL


## v0.4.0 相对 v0.3.0 的语义变更

### 新增规则层 L1B_PAIRING（配对一致性）

位于 L1 之后、L2 之前。依赖 L1 为每个有效打卡写入的 `matchedPointId` 与 `matchedPointCoord`。

- 同点配对：IN→OUT 两端 `matchedPointId` 必须一致；`FIELD` 视为通配；分属不同具体点判 `CROSS_SITE_PAIR`。
- 移动可行性：按时间排序后，相邻打卡间 `距离 / 时间差 > MAX_TRAVEL_SPEED_MPS (250)` 判 `IMPLAUSIBLE_TRAVEL`。
- 任一异常 → 状态 `PAIRING_ANOMALY`，输出 `pairingAnomalies` 明细数组与 flag。

### L4 旷工改为硬规则

- `isAbsent` 只依据 `rawLateMinutes` / `rawEarlyLeaveMinutes > absentAfterMinutes`，**不再读取 `flex.isLate`**。
- L5 弹性增加前置条件：达到旷工阈值的迟到/早退不参与抵消。容忍区内的弹性不受影响。

### L6 补卡可信来源

- 弃用打卡方自报的 `makeupRequests[].approved` 与 `context.makeupUsedThisMonth`。
- 新增服务端台账 `context.serverMakeup = { usedThisMonth: number, approved: string[] }`。
- 缺台账 → fail-closed（reason `UNTRUSTED_MAKEUP_CONTEXT`）；次数超限 → `MONTHLY_LIMIT_REACHED`。

### 输出与状态枚举

- 新增 `pairingAnomalies`；新增状态 `PAIRING_ANOMALY`。
- 状态优先级：`ABSENT > OUT_OF_RANGE > PAIRING_ANOMALY > MISSING_PUNCH > INSUFFICIENT_PRESENCE > EXCESSIVE_PRESENCE > LATE > EARLY_LEAVE > NORMAL`。
- `steps` 数量 6 → 7。

### 技术约束（不变）

Node.js 18+，CommonJS，零第三方依赖，全同步纯函数，中文注释，不引入新字段以外的自定义输出。

### 验收

- `node test/basic.test.js`：18 例全过。
- Attacker v0.4.0 对抗：10/10 BLOCKED，突破 0；旧 7 场景无回归。
- 合法场景不误伤：早期弹性、合法外勤、合法 12h 加班、服务端批准的合法补卡。
