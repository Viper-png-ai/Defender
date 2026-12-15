# 考勤规则引擎 v0.3.0

零第三方依赖、全同步的六层考勤规则引擎。v0.3.0 为加固版本，已封堵红队全部穿透场景（**7/7 拦截，DEFENDER WINS**）。

```js
const { evaluateShift } = require("./src/engine");
const result = evaluateShift(input);
```

也可以从 JSON 文件运行：

```bash
node cli.js input.json
```

## 六层规则

### L1 地点范围

根据 Haversine 球面距离检查打卡坐标。没有 `points` 时使用 `policy.geofence.center` 和 `radiusMeters`；存在非空 `points` 时，取距离最近的考勤点，并使用该点自己的 `radiusMeters`。超出半径的打卡进入 `outOfRangePunches`，不参与后续计算。

`mode: "FIELD"` 的外勤卡默认不豁免坐标校验。**v0.3.0 起**，只有同时满足以下条件才豁免：

- `policy.fieldWork.allowFieldPunch === true`
- `convertFieldToInternal !== true`
- 打卡的 `fieldWorkEvidence.customerId` 命中服务端白名单 `policy.fieldWork.trustedCustomers`
- 若 `requireTicket === true`，`fieldWorkEvidence.ticketId` 还须命中 `policy.fieldWork.trustedTickets`

白名单由服务端下发，打卡方无法自行添加；证据未命中即 fail-closed，退回内勤坐标规则。

### L2 班次时间窗

只过滤 `IN` 打卡。签到时刻必须位于 `earliestCheckIn` 与 `latestCheckIn` 之间。默认只接受 `workDate` 当天签到；`allowPreviousDayCheckIn` 和 `allowNextDayCheckIn` 分别放开前一日和次日签到。本层不校验在岗时长。

### L3 迟到早退容忍

首个有效 `IN` 相对 `shift.start` 计算迟到分钟，最后一个有效 `OUT` 相对 `shift.end` 计算早退分钟。迟到和早退共用 `allowLateMinutes` 容忍值。超过 `seriousLateMinutes` 时分别记录 `SERIOUS_LATE` 或 `SERIOUS_EARLY`。`excludeAllowanceInStats` 只调整统计输出中的分钟数，不改变时刻关系。

### L4 旷工判定

迟到或早退超过 `absentAfterMinutes` 时判定为 `ABSENT`，并记录 `ABSENT_BY_PUNCTUALITY`。弹性规则已抵消的迟到或早退不触发旷工。

### L5 弹性规则

- `earlyArriveEarlyLeave`：同时早到和早走，且两者分钟差不超过 60，视为 `EARLY_EARLY`，取消早退。
- `lateArriveLateLeave` / `lateLeaveLateArrive`：在 `compensateLate` 开启时，晚到不超过晚走分钟数，视为 `LATE_LATE`，取消迟到。

弹性规则只比较时刻关系，不使用在岗时长做额外判断。

### L6 缺卡与补卡

缺少有效 `IN` 或 `OUT` 时设置对应 `missing`。补卡必须同时满足月度次数、全天缺卡、严重迟到/早退和已批准对应申请等条件。

**v0.3.0 起**：补卡只用于消除 `missing` 状态；补卡生成的时间记入 `makeupForgedMinutes` 和名义在岗 `presenceMinutes`，但**不参与实证在岗达标判定**（`verifiedPresenceMinutes`）。因此「来一次就补签退凑满勤」会被判 `INSUFFICIENT_PRESENCE`，需人工复核。

## 在岗时长与闸门（v0.3.0）

- `verifiedPresenceMinutes`：**实证在岗**，只统计真实打卡的 IN/OUT 配对，是唯一参与达标判定的数据。
- `presenceMinutes`：名义在岗，含补卡端点，仅供审计展示。
- `makeupForgedMinutes`：补卡端点贡献的分钟数。
- `spanMinutes`：首末打卡跨度，仅供审计。

双向闸门（基于实证在岗）：

- 下限：低于 `(班次时长 - 休息) × 0.5` → `INSUFFICIENT_PRESENCE`
- 上限：超过 `班次时长 + 240 分钟`（且不超过 1440 分钟自然日物理上限）→ `EXCESSIVE_PRESENCE`

## 判定顺序与状态

1. L1 地点过滤 → 2. L2 签到时间窗 → 3. L3 迟到早退 → 4. L5 弹性抵消 → 5. L4 旷工 → 6. L6 缺卡补卡 → 7. 实证在岗双向闸门 → 8. 汇总状态。

状态优先级：
`ABSENT > OUT_OF_RANGE > MISSING_PUNCH > INSUFFICIENT_PRESENCE > EXCESSIVE_PRESENCE > LATE > EARLY_LEAVE > NORMAL`。

每次调用产生六条 `steps` 审计轨迹。

## 对抗测试

配套红队仓库 [Attacker](https://github.com/Viper-png-ai/Attacker) 提供可执行的打卡攻击序列。v0.3.0 成绩：7 组场景全部 BLOCKED，突破 0。运行方式见 Attacker 仓库 README。

## 测试

```bash
node test/basic.test.js
```

12 个用例全部通过（含 5 个 v0.3.0 加固回归）。
