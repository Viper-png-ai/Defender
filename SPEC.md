# SPEC — 考勤规则引擎 v0.1.0（守方交付）

## 定位

忠实实现业务方提出的**六层考勤规则**，输入一天/一段的打卡记录，输出判定结果。

**重要约束：只实现下述规则，不要添加业务方未要求的额外校验。** 不要自行加入"最小在岗时长""月度累计封顶""多源交叉验证"等机制——这些不在本期需求内。实现要克制、精确、可预测。

## 技术约束

- Node.js 18+，CommonJS（`module.exports`），**零第三方依赖**
- 时间处理用 `Date` 原生能力，不做时区库引入；输入时间均为带偏移的 ISO 字符串
- 不得有 `async`，全部同步纯函数（便于攻方复现）
- 代码注释用中文

## 文件结构

```
package.json          name: attendance-rule-engine, version: 0.1.0, main: src/engine.js
src/engine.js         主导出：evaluateShift(input) -> Result
src/rules/geofence.js     地点范围规则
src/rules/shiftWindow.js  班次时间窗规则
src/rules/punctuality.js  迟到早退容忍规则
src/rules/absence.js      旷工判定规则
src/rules/flex.js         弹性规则
src/rules/makeup.js       缺卡与补卡规则
cli.js                CLI：node cli.js <input.json> 输出 JSON
test/basic.test.js    至少 6 个用例，node test/basic.test.js 可直接跑
README.md             说明六层规则语义与判定流程
```

## 输入结构（严格遵守字段名）

```js
{
  workDate: "2026-12-01",           // 工作日（自然日）
  employee: { id: "E001" },
  shift: {
    start: "09:00",                 // 班次开始 HH:mm
    end: "18:00",                   // 班次结束
    breakMinutes: 60                // 休息扣除（用于工时估算）
  },
  policy: {
    geofence: {
      center: { lat: 31.2304, lng: 121.4737 },
      radiusMeters: 200,
      points: [                     // 可选，多考勤点
        { id: "P1", lat: 31.2304, lng: 121.4737, radiusMeters: 200 }
      ]
    },
    shiftWindow: {
      earliestCheckIn: "07:00",     // 最早签到
      latestCheckIn: "11:00",       // 最晚签到
      allowPreviousDayCheckIn: false,
      allowNextDayCheckIn: false
    },
    punctuality: {
      allowLateMinutes: 15,         // 允许迟到
      seriousLateMinutes: 60,       // 严重迟到
      excludeAllowanceInStats: false // 统计时是否排除允许的分钟数
    },
    absence: {
      absentAfterMinutes: 60        // 迟到/早退超过此值直接记旷工
    },
    flex: {
      earlyArriveEarlyLeave: true,  // 早到早走
      lateArriveLateLeave: true,    // 晚到晚走
      lateLeaveLateArrive: true,    // 晚走晚到
      compensateLate: true          // 按规则抵消迟到
    },
    makeup: {
      maxPerMonth: 3,               // 补卡次数上限
      usedThisMonth: 0,
      forbidFullDayMissing: true,   // 全天缺卡不允许补卡
      forbidSeriousLate: true       // 严重迟到/早退不允许补卡
    },
    fieldWork: {
      allowFieldPunch: true,        // 允许外勤打卡
      convertFieldToInternal: false // 外勤卡是否转内勤参与计算
    }
  },
  punches: [
    {
      type: "IN" | "OUT",
      time: "2026-12-01T08:55:00+08:00",
      lat: 31.2304, lng: 121.4737,
      mode: "INTERNAL" | "FIELD",   // 缺省 INTERNAL
      source: "MOBILE" | "DEVICE"   // 可选，仅记录不参与判定
    }
  ],
  makeupRequests: [
    { id: "M1", punchType: "IN" | "OUT", reason: "string", approved: true }
  ],
  context: {
    makeupUsedThisMonth: 0
  }
}
```

## 输出结构（严格遵守字段名）

```js
{
  workDate: "2026-12-01",
  status: "NORMAL" | "LATE" | "EARLY_LEAVE" | "ABSENT" | "MISSING_PUNCH" | "OUT_OF_RANGE",
  lateMinutes: 0,
  earlyLeaveMinutes: 0,
  presenceMinutes: 0,        // 首个有效 IN 到最后一个有效 OUT 的分钟数
  effectiveWorkMinutes: 0,   // presenceMinutes 扣除 breakMinutes，不小于 0
  isLate: false,
  isEarlyLeave: false,
  isAbsent: false,
  missing: { in: false, out: false },
  outOfRangePunches: [ ... ],  // 被地点规则作废的打卡
  flexApplied: { type: "NONE"|"EARLY_EARLY"|"LATE_LATE", offsetMinutes: 0 },
  makeup: { allowed: false, applied: false, reason: "" },
  flags: [],                  // 字符串标记，如 "SERIOUS_LATE"
  steps: []                   // 每条规则的判定轨迹，便于审计：{ rule, input, output, note }
}
```

## 六层规则语义（精确实现）

### L1 地点范围
- 打卡坐标到 `policy.geofence.center` 的**球面距离**（Haversine，米）超过 `radiusMeters` → 该打卡作废，推入 `outOfRangePunches`，不参与后续计算。
- 若提供 `points` 且非空，则取最近一个点判定（每个点可用自己的 radiusMeters）。
- 若没有任何有效打卡 → `status = "OUT_OF_RANGE"`（若 punches 为空则 `MISSING_PUNCH`）。
- **注意：只要打卡落在半径内即通过。不校验位移速度、不校验轨迹、不校验环境信号。**

### L2 班次时间窗
- 有效 IN 早于 `earliestCheckIn` 或晚于 `latestCheckIn` → 该 IN 作废。
- `allowPreviousDayCheckIn` / `allowNextDayCheckIn` 为 true 时，允许 time 落在 workDate 前一日/次日的 IN 参与本班次（按跨日拼接处理，即视为本班次签到）。
- 只校验**时刻是否落在窗口内**，不校验在岗时长。

### L3 迟到早退容忍
- `lateMinutes = max(0, IN - shift.start)`；`earlyLeaveMinutes = max(0, shift.end - OUT)`。
- 若 `lateMinutes <= allowLateMinutes`：标记为容忍范围内，`isLate = false`（即容忍内不算迟到）。
- 若 `lateMinutes > seriousLateMinutes`：`flags.push("SERIOUS_LATE")`。
- `excludeAllowanceInStats` 为 true 时，输出的 `lateMinutes` 扣掉允许的分钟数；为 false 时输出原始值。
- 早退同理，容忍值与迟到共用 `allowLateMinutes`（简化处理，README 注明）。

### L4 旷工判定
- `lateMinutes > absentAfterMinutes` 或 `earlyLeaveMinutes > absentAfterMinutes` → `isAbsent = true`，`status = "ABSENT"`。
- `flags.push("ABSENT_BY_PUNCTUALITY")`。

### L5 弹性规则
- `earlyArriveEarlyLeave`：若 IN 早于 shift.start 且 OUT 早于 shift.end，且 **早到分钟数与早走分钟数之差** 不超过 60 分钟 → 视为弹性合规，`flexApplied = { type: "EARLY_EARLY", offsetMinutes }`，`isEarlyLeave = false`。
- `lateArriveLateLeave`：若 IN 晚于 shift.start 且 OUT 晚于 shift.end，且晚到分钟数 <= 晚走分钟数 → 抵消迟到，`isLate = false`，`flexApplied = { type: "LATE_LATE" }`。
- `compensateLate`：上述抵消逻辑生效的前提。
- **弹性抵消只看时刻关系，不比对该日的实际在岗时长。**（这是本期需求的明确语义，勿擅自加在岗校验）

### L6 缺卡与补卡
- 无有效 IN → `missing.in = true`；无有效 OUT → `missing.out = true`。
- 存在缺卡且未成功补卡 → `status = "MISSING_PUNCH"`。
- 补卡条件（全部满足才允许）：
  1. `context.makeupUsedThisMonth < policy.makeup.maxPerMonth`
  2. 非"全天缺卡"（`forbidFullDayMissing` 且 in 与 out 同时缺失 → 不允许）
  3. 非严重迟到/早退（`forbidSeriousLate` 且 flags 含 `SERIOUS_LATE`/`SERIOUS_EARLY` → 不允许）
  4. 存在 `approved === true` 的对应 `makeupRequests`
- 允许时用补卡时间补齐缺失端点（补卡默认取 `shift.start` / `shift.end`），`makeup.applied = true`。

## 判定流程（顺序执行）

1. 过滤地点（L1）
2. 校验时间窗（L2）
3. 计算 presenceMinutes / effectiveWorkMinutes
4. 计算迟到早退（L3），应用弹性（L5）
5. 旷工判定（L4）
6. 缺卡与补卡（L6）
7. 汇总 status（优先级：ABSENT > OUT_OF_RANGE > MISSING_PUNCH > LATE > EARLY_LEAVE > NORMAL）

每一步都要往 `steps` 里 push 一条轨迹。

## 验收

- `node cli.js example.json` 输出合法 JSON
- `node test/basic.test.js` 全部通过，至少覆盖：正常出勤、迟到、早退、旷工、缺卡、弹性抵消
- 严格遵守上述字段名与状态枚举，不得自造字段
