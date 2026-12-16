# 考勤规则引擎 v0.6.0

零第三方依赖、全同步的考勤规则引擎。v0.6.0 为加固版本，新增封堵外勤跨点配对缺口（C-001）；连同 v0.4.0 已封堵红队全部穿透场景（**11/11 拦截，DEFENDER WINS**）。

```js
const { evaluateShift } = require("./src/engine");
const result = evaluateShift(input);
```

也可以从 JSON 文件运行：

```bash
node cli.js input.json
```

## 规则层

### L1 地点范围

根据 Haversine 球面距离检查打卡坐标。没有 `points` 时使用 `policy.geofence.center` 和 `radiusMeters`；存在非空 `points` 时，取距离最近的考勤点，并使用该点自己的 `radiusMeters`。超出半径的打卡进入 `outOfRangePunches`，不参与后续计算。每个有效打卡会记录其归属的 `matchedPointId` 与点坐标，供 L1B 使用。

`mode: "FIELD"` 的外勤卡默认不豁免坐标校验。只有同时满足以下条件才豁免：

- `policy.fieldWork.allowFieldPunch === true`
- `convertFieldToInternal !== true`
- 打卡的 `fieldWorkEvidence.customerId` 命中服务端白名单 `policy.fieldWork.trustedCustomers`
- 若 `requireTicket === true`，`fieldWorkEvidence.ticketId` 还须命中 `policy.fieldWork.trustedTickets`

白名单由服务端下发，打卡方无法自行添加；证据未命中即 fail-closed，退回内勤坐标规则。

### L1B 配对一致性（v0.4.0 新增）

在 L1 之后、L2 之前运行，检查打卡序列的物理合理性：

- **同点配对**：同一 IN→OUT 配对的两端必须归属同一考勤点（`FIELD` 视为通配）；分属不同点判 `CROSS_SITE_PAIR`。
- **移动可行性**：相邻两次打卡的隐含移动速度不得超过 `MAX_TRAVEL_SPEED_MPS`（250 m/s，民航量级）；超过判 `IMPLAUSIBLE_TRAVEL`。

任何异常都会置状态 `PAIRING_ANOMALY`，并在 `pairingAnomalies` 中给出明细。这封堵了「IN 在 P1、OUT 在 9.5km 外 P2，两点各自过围栏」的拼接攻击。

### L2 班次时间窗

只过滤 `IN` 打卡。签到时刻必须位于 `earliestCheckIn` 与 `latestCheckIn` 之间。默认只接受 `workDate` 当天签到；`allowPreviousDayCheckIn` 和 `allowNextDayCheckIn` 分别放开前一日和次日签到。本层不校验在岗时长。

### L3 迟到早退容忍

首个有效 `IN` 相对 `shift.start` 计算迟到分钟，最后一个有效 `OUT` 相对 `shift.end` 计算早退分钟。迟到和早退共用 `allowLateMinutes` 容忍值。超过 `seriousLateMinutes` 时分别记录 `SERIOUS_LATE` 或 `SERIOUS_EARLY`。`excludeAllowanceInStats` 只调整统计输出中的分钟数，不改变时刻关系。

### L4 旷工判定

迟到或早退超过 `absentAfterMinutes` 时判定为 `ABSENT`，并记录 `ABSENT_BY_PUNCTUALITY`。**v0.4.0 起**：本层基于原始迟到/早退分钟数判定，是硬规则，弹性抵消不再影响它（修复「晚到晚走把旷工洗白」）。

### L5 弹性规则

- `earlyArriveEarlyLeave`：同时早到和早走，且两者分钟差不超过 60，视为 `EARLY_EARLY`，取消早退。
- `lateArriveLateLeave` / `lateLeaveLateArrive`：在 `compensateLate` 开启时，晚到不超过晚走分钟数，视为 `LATE_LATE`，取消迟到。

弹性只比较时刻关系。**v0.4.0 起**：达到旷工阈值的迟到/早退不进入弹性抵消。

### L6 缺卡与补卡

缺少有效 `IN` 或 `OUT` 时设置对应 `missing`。补卡生成的时间记入 `makeupForgedMinutes` 和名义在岗 `presenceMinutes`，但**不参与实证在岗达标判定**（`verifiedPresenceMinutes`）。因此「来一次就补签退凑满勤」会被判 `INSUFFICIENT_PRESENCE`，需人工复核。

**v0.4.0 起**：补卡的次数与批准必须来自服务端可信台账 `context.serverMakeup`：

```js
context: {
  serverMakeup: {
    usedThisMonth: 1,          // 服务端台账本月已用次数
    approved: ["OUT"]          // 服务端已批准的端点
  }
}
```

打卡方自报的 `request.approved` 和 `context.makeupUsedThisMonth` 一律不采信。缺少 `serverMakeup` 时 fail-closed，reason = `UNTRUSTED_MAKEUP_CONTEXT`。

## 在岗时长与闸门

- `verifiedPresenceMinutes`：**实证在岗**，只统计真实打卡的 IN/OUT 配对，是唯一参与达标判定的数据。
- `presenceMinutes`：名义在岗，含补卡端点，仅供审计展示。
- `makeupForgedMinutes`：补卡端点贡献的分钟数。
- `spanMinutes`：首末打卡跨度，仅供审计。

双向闸门（基于实证在岗）：

- 下限：低于 `(班次时长 - 休息) × 0.5` → `INSUFFICIENT_PRESENCE`
- 上限：超过 `班次时长 + 240 分钟`（且不超过 1440 分钟自然日物理上限）→ `EXCESSIVE_PRESENCE`

## 判定顺序与状态

1. L1 地点过滤 → 2. **L1B 配对一致性** → 3. L2 签到时间窗 → 4. L3 迟到早退 → 5. L5 弹性抵消 → 6. L4 旷工 → 7. L6 缺卡补卡 → 8. 实证在岗双向闸门 → 9. 汇总状态。

状态优先级：
`ABSENT > OUT_OF_RANGE > PAIRING_ANOMALY > MISSING_PUNCH > INSUFFICIENT_PRESENCE > EXCESSIVE_PRESENCE > LATE > EARLY_LEAVE > NORMAL`。

每次调用产生七条 `steps` 审计轨迹（含 L1B_PAIRING）。新增输出字段 `pairingAnomalies`。

## 对抗测试

配套红队仓库 [Attacker](https://github.com/Viper-png-ai/Attacker) 提供可执行的打卡攻击序列。v0.6.0 成绩：11 组场景全部 BLOCKED，突破 0（新增 C-001 外勤跨点配对缺口，已被 FIELD 真实归属点 + 配对坐标距离校验封堵）。运行方式见 Attacker 仓库 README。

## 手机端演示台（mobile/）

提供一个企业微信风格的手机端打卡页面，复刻「考勤打卡」界面：蓝色标题栏、员工卡片、上下班双卡、橙色打卡圆钮、范围提示、底部五 tab。每次打卡都将客户端坐标 + 时间提交给服务端，由 `evaluateShift()` 走完七层规则后把判定如实显示（含实证在岗、迟到早退、缺卡、告警 flags 与七条审计轨迹）。演示台**不做任何定位伪造或检测绕过**。

```bash
PORT=3000 node mobile/server.js
# 手机浏览器访问 http://<主机地址>:3000
```

- 围栏中心泛微软件园 `31.082371, 121.519783`，半径 400m，由 `mobile/input.js` 在服务端下发；客户端提交的 `mode` 无法豁免围栏（策略 `allowFieldPunch=false`）。
- 补卡台账 `context.serverMakeup` 由服务端注入，客户端自报无效，与引擎 v0.4.0 保持一致。
- 会话按 `device_id` 在内存中保存当日打卡，仅用于靶场演示，非生产存储。
- 单端口、零第三方依赖，可直接部署到单端口沙箱。

## 测试

```bash
node test/basic.test.js
node test/mobile.test.js
```

20 + 5 个用例全部通过（含 8 个 v0.4.0/v0.6.0 加固回归）。
