# 考勤规则引擎 v0.1.0

零第三方依赖、全同步的六层考勤规则引擎。主入口为：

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

根据 Haversine 球面距离检查打卡坐标。没有 `points` 时使用
`policy.geofence.center` 和 `radiusMeters`；存在非空 `points` 时，取距离最近的
考勤点，并使用该点自己的 `radiusMeters`。超出半径的打卡进入
`outOfRangePunches`，不参与后续计算。

`mode` 为 `FIELD`、`allowFieldPunch` 为 true 且
`convertFieldToInternal` 为 false 的外勤卡不执行地点过滤；其它打卡均按内勤地点规则判定。

### L2 班次时间窗

只过滤 `IN` 打卡。签到时刻必须位于 `earliestCheckIn` 与
`latestCheckIn` 之间。默认只接受 `workDate` 当天签到；
`allowPreviousDayCheckIn` 和 `allowNextDayCheckIn` 分别放开前一日和次日签到。
本层不校验在岗时长。

### L3 迟到早退容忍

首个有效 `IN` 相对 `shift.start` 计算迟到分钟，最后一个有效 `OUT` 相对
`shift.end` 计算早退分钟。迟到和早退共用 `allowLateMinutes` 容忍值。
超过 `seriousLateMinutes` 时分别记录 `SERIOUS_LATE` 或 `SERIOUS_EARLY`。
`excludeAllowanceInStats` 只调整统计输出中的分钟数，不改变时刻关系。

在岗分钟数是首个有效 `IN` 到最后一个有效 `OUT` 的分钟数；
`effectiveWorkMinutes` 再扣除 `breakMinutes`，最小为 0。

### L4 旷工判定

迟到或早退超过 `absentAfterMinutes` 时判定为 `ABSENT`，并记录
`ABSENT_BY_PUNCTUALITY`。弹性规则已抵消的迟到或早退不触发旷工。

### L5 弹性规则

- `earlyArriveEarlyLeave`：同时早到和早走，且两者分钟差不超过 60，视为
  `EARLY_EARLY`，取消早退。
- `lateArriveLateLeave` / `lateLeaveLateArrive`：在 `compensateLate` 开启时，
  晚到不超过晚走分钟数，视为 `LATE_LATE`，取消迟到。

弹性规则只比较时刻关系，不使用在岗时长做额外判断。

### L6 缺卡与补卡

缺少有效 `IN` 或 `OUT` 时设置对应 `missing`。补卡必须同时满足月度次数、
全天缺卡、严重迟到/早退和已批准对应申请等条件。应用补卡时，
缺 `IN` 取 `shift.start`，缺 `OUT` 取 `shift.end`，并按补齐后的端点重新计算在岗分钟。

## 判定顺序

1. L1 地点过滤
2. L2 签到时间窗
3. L3 在岗时长、迟到和早退
4. L5 弹性抵消
5. L4 旷工判定
6. L6 缺卡与补卡

状态优先级为：
`ABSENT` > `OUT_OF_RANGE` > `MISSING_PUNCH` > `LATE` >
`EARLY_LEAVE` > `NORMAL`。每次调用都会产生六条 `steps` 审计轨迹。

## 测试

```bash
node test/basic.test.js
```
