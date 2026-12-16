"use strict";

const assert = require("node:assert/strict");
const { evaluateShift } = require("../src/engine");

function makeInput(overrides = {}) {
  return {
    workDate: "2026-12-01",
    employee: { id: "E001" },
    shift: { start: "09:00", end: "18:00", breakMinutes: 60 },
    policy: {
      geofence: {
        center: { lat: 31.2304, lng: 121.4737 },
        radiusMeters: 200,
        points: [{ id: "P1", lat: 31.2304, lng: 121.4737, radiusMeters: 200 }]
      },
      shiftWindow: {
        earliestCheckIn: "07:00", latestCheckIn: "11:00",
        allowPreviousDayCheckIn: false, allowNextDayCheckIn: false
      },
      punctuality: {
        allowLateMinutes: 15, seriousLateMinutes: 60, excludeAllowanceInStats: false
      },
      absence: { absentAfterMinutes: 60 },
      flex: {
        earlyArriveEarlyLeave: true, lateArriveLateLeave: true,
        lateLeaveLateArrive: true, compensateLate: true
      },
      makeup: {
        maxPerMonth: 3, usedThisMonth: 0,
        forbidFullDayMissing: true, forbidSeriousLate: true
      },
      fieldWork: { allowFieldPunch: true, convertFieldToInternal: false }
    },
    punches: [
      { type: "IN", time: "2026-12-01T08:55:00+08:00", lat: 31.2304, lng: 121.4737, mode: "INTERNAL", source: "MOBILE" },
      { type: "OUT", time: "2026-12-01T18:05:00+08:00", lat: 31.2304, lng: 121.4737, mode: "INTERNAL", source: "MOBILE" }
    ],
    makeupRequests: [],
    context: { makeupUsedThisMonth: 0 },
    ...overrides
  };
}

function withPunches(inTime, outTime) {
  return makeInput({
    punches: [
      { type: "IN", time: `2026-12-01T${inTime}:00+08:00`, lat: 31.2304, lng: 121.4737, mode: "INTERNAL" },
      { type: "OUT", time: `2026-12-01T${outTime}:00+08:00`, lat: 31.2304, lng: 121.4737, mode: "INTERNAL" }
    ]
  });
}

const tests = [];
function test(name, callback) { tests.push({ name, callback }); }

test("正常出勤", () => {
  const r = evaluateShift(makeInput());
  assert.equal(r.status, "NORMAL");
  assert.equal(r.lateMinutes, 0);
  assert.equal(r.earlyLeaveMinutes, 0);
  assert.equal(r.presenceMinutes, 550);
  assert.equal(r.effectiveWorkMinutes, 490);
  assert.deepEqual(r.missing, { in: false, out: false });
  assert.equal(r.steps.length, 7);
});

test("迟到", () => {
  const r = evaluateShift(withPunches("09:30", "18:00"));
  assert.equal(r.status, "LATE");
  assert.equal(r.isLate, true);
  assert.equal(r.lateMinutes, 30);
});

test("早退", () => {
  const r = evaluateShift(withPunches("09:00", "17:30"));
  assert.equal(r.status, "EARLY_LEAVE");
  assert.equal(r.isEarlyLeave, true);
  assert.equal(r.earlyLeaveMinutes, 30);
});

test("旷工", () => {
  const r = evaluateShift(withPunches("10:10", "18:00"));
  assert.equal(r.status, "ABSENT");
  assert.equal(r.isAbsent, true);
  assert.ok(r.flags.includes("SERIOUS_LATE"));
  assert.ok(r.flags.includes("ABSENT_BY_PUNCTUALITY"));
});

test("缺卡", () => {
  const input = withPunches("08:55", "18:00");
  input.punches.pop();
  const r = evaluateShift(input);
  assert.equal(r.status, "MISSING_PUNCH");
  assert.deepEqual(r.missing, { in: false, out: true });
});

test("早到早走弹性抵消", () => {
  const r = evaluateShift(withPunches("08:40", "17:40"));
  assert.equal(r.status, "NORMAL");
  assert.equal(r.isEarlyLeave, false);
  assert.equal(r.flexApplied.type, "EARLY_EARLY");
});

test("晚到晚走弹性抵消", () => {
  const r = evaluateShift(withPunches("09:20", "18:20"));
  assert.equal(r.status, "NORMAL");
  assert.equal(r.isLate, false);
  assert.equal(r.flexApplied.type, "LATE_LATE");
});

// ---- v0.3.0 加固回归 ----

test("合法外勤：证据命中白名单时豁免生效", () => {
  const input = makeInput();
  input.policy.fieldWork = {
    allowFieldPunch: true,
    convertFieldToInternal: false,
    trustedCustomers: ["C-0001"],
    requireTicket: true,
    trustedTickets: ["T-100"]
  };
  const ev = { customerId: "C-0001", ticketId: "T-100" };
  input.punches = [
    { type: "IN", time: "2026-12-01T08:58:00+08:00", lat: 31.2304, lng: 121.5737, mode: "FIELD", fieldWorkEvidence: ev },
    { type: "OUT", time: "2026-12-01T18:02:00+08:00", lat: 31.2304, lng: 121.5737, mode: "FIELD", fieldWorkEvidence: ev }
  ];
  const r = evaluateShift(input);
  assert.equal(r.status, "NORMAL");
  assert.equal(r.outOfRangePunches.length, 0);
});

test("空壳外勤证据：未命中白名单时退回坐标校验", () => {
  const input = makeInput();
  input.policy.fieldWork = { allowFieldPunch: true, convertFieldToInternal: false };
  const ev = { customerId: "C-0001", ticketId: "" };
  input.punches = [
    { type: "IN", time: "2026-12-01T08:58:00+08:00", lat: 31.2304, lng: 121.5737, mode: "FIELD", fieldWorkEvidence: ev },
    { type: "OUT", time: "2026-12-01T18:02:00+08:00", lat: 31.2304, lng: 121.5737, mode: "FIELD", fieldWorkEvidence: ev }
  ];
  const r = evaluateShift(input);
  assert.equal(r.status, "OUT_OF_RANGE");
  assert.equal(r.outOfRangePunches.length, 2);
});

test("补卡时长不参与实证在岗达标（服务端批准场景）", () => {
  const input = makeInput();
  input.punches = [{ type: "IN", time: "2026-12-01T08:58:00+08:00", lat: 31.2304, lng: 121.4737, mode: "INTERNAL" }];
  input.context = { serverMakeup: { usedThisMonth: 0, approved: ["OUT"] } };
  const r = evaluateShift(input);
  assert.equal(r.status, "INSUFFICIENT_PRESENCE");
  assert.equal(r.verifiedPresenceMinutes, 0);
  assert.ok(r.makeupForgedMinutes > 0, "补卡时长只进名义在岗，单独审计");
});

test("在岗上限：合法 12 小时加班放行", () => {
  const r = evaluateShift(withPunches("09:00", "21:00"));
  assert.equal(r.status, "NORMAL");
  assert.equal(r.verifiedPresenceMinutes, 720);
  assert.ok(!r.flags.includes("EXCESSIVE_PRESENCE"));
});

test("在岗上限：超 24 小时判异常", () => {
  const input = withPunches("09:00", "18:00");
  input.punches[1].time = "2026-12-02T09:00:00+08:00";
  const r = evaluateShift(input);
  assert.equal(r.status, "EXCESSIVE_PRESENCE");
  assert.ok(r.flags.includes("EXCESSIVE_PRESENCE"));
});

// ---- v0.4.0 加固回归 ----

test("B-001 修复：严重迟到被晚到晚走弹性洗白仍判旷工", () => {
  const input = withPunches("10:10", "19:10"); // 迟到70分>旷工阈值60，晚走70分
  input.policy.shiftWindow.latestCheckIn = "13:00";
  const r = evaluateShift(input);
  assert.equal(r.status, "ABSENT");
  assert.equal(r.isAbsent, true);
  assert.equal(r.flexApplied.type, "NONE", "弹性不得介入旷工阈值");
});

test("B-002 修复：跨考勤点配对判为配对异常", () => {
  const input = makeInput();
  input.policy.geofence.points = [
    { id: "P1", lat: 31.2304, lng: 121.4737, radiusMeters: 200 },
    { id: "P2", lat: 31.2304, lng: 121.5737, radiusMeters: 200 }
  ];
  input.punches = [
    { type: "IN", time: "2026-12-01T08:55:00+08:00", lat: 31.2304, lng: 121.4737, mode: "INTERNAL" },
    { type: "OUT", time: "2026-12-01T18:05:00+08:00", lat: 31.2304, lng: 121.5737, mode: "INTERNAL" }
  ];
  const r = evaluateShift(input);
  assert.equal(r.status, "PAIRING_ANOMALY");
  assert.ok(r.flags.includes("CROSS_SITE_PAIR"));
});

test("B-002 修复：短时间跨远距离触发移动速度异常", () => {
  const input = makeInput();
  input.policy.geofence.points = [
    { id: "P1", lat: 31.2304, lng: 121.4737, radiusMeters: 200 },
    { id: "P2", lat: 31.2304, lng: 121.5737, radiusMeters: 200 }
  ];
  input.punches = [
    { type: "IN", time: "2026-12-01T08:55:00+08:00", lat: 31.2304, lng: 121.4737, mode: "INTERNAL" },
    { type: "OUT", time: "2026-12-01T08:55:30+08:00", lat: 31.2304, lng: 121.5737, mode: "INTERNAL" }
  ];
  const r = evaluateShift(input);
  assert.ok(r.flags.includes("IMPLAUSIBLE_TRAVEL"));
  assert.ok(r.pairingAnomalies.some((a) => a.type === "IMPLAUSIBLE_TRAVEL"));
});

test("B-003 修复：打卡方自报批准被拒（fail-closed）", () => {
  const input = makeInput();
  input.punches = [{ type: "IN", time: "2026-12-01T08:58:00+08:00", lat: 31.2304, lng: 121.4737, mode: "INTERNAL" }];
  input.makeupRequests = [{ id: "M1", punchType: "OUT", reason: "忘签退", approved: true }];
  input.context = { makeupUsedThisMonth: 0 }; // 仅自报，无服务端台账
  const r = evaluateShift(input);
  assert.equal(r.makeup.applied, false);
  assert.equal(r.makeup.reason, "UNTRUSTED_MAKEUP_CONTEXT");
});

test("B-003 修复：服务端批准且次数未超可正常补卡（不误伤）", () => {
  const input = makeInput();
  input.punches = [
    { type: "IN", time: "2026-12-01T08:55:00+08:00", lat: 31.2304, lng: 121.4737, mode: "INTERNAL" },
    { type: "OUT", time: "2026-12-01T18:05:00+08:00", lat: 31.2304, lng: 121.4737, mode: "INTERNAL" }
  ];
  // 抹掉 OUT 制造缺卡，服务端批准补 OUT
  input.punches.pop();
  input.context = { serverMakeup: { usedThisMonth: 1, approved: ["OUT"] } };
  const r = evaluateShift(input);
  assert.equal(r.makeup.applied, true, "服务端批准的补卡应被应用");
  assert.equal(r.missing.out, false, "补卡消除缺卡状态");
  // 补卡不产生实证在岗（v0.3.0 语义），仅有 IN 时仍不足，属正确行为
  assert.equal(r.status, "INSUFFICIENT_PRESENCE");
});

test("B-003 修复：服务端台账次数超限拒绝补卡", () => {
  const input = makeInput();
  input.punches = [{ type: "IN", time: "2026-12-01T08:55:00+08:00", lat: 31.2304, lng: 121.4737, mode: "INTERNAL" }];
  input.context = { serverMakeup: { usedThisMonth: 3, approved: ["OUT"] } };
  const r = evaluateShift(input);
  assert.equal(r.makeup.applied, false);
  assert.equal(r.makeup.reason, "MONTHLY_LIMIT_REACHED");
});

// ---- v0.6.0 加固回归 ----

test("C-001 修复：两张跨点 FIELD 卡（命中白名单）判配对异常", () => {
  const input = makeInput();
  input.policy.fieldWork = {
    allowFieldPunch: true,
    convertFieldToInternal: false,
    requireTicket: true,
    trustedCustomers: ["CUST-KNOWN"],
    trustedTickets: ["TICKET-KNOWN"]
  };
  const ev = { customerId: "CUST-KNOWN", ticketId: "TICKET-KNOWN" };
  input.punches = [
    { type: "IN", time: "2026-12-01T08:55:00+08:00", lat: 31.2304, lng: 121.4737, mode: "FIELD", fieldWorkEvidence: ev },
    { type: "OUT", time: "2026-12-01T18:05:00+08:00", lat: 31.2304, lng: 121.5737, mode: "FIELD", fieldWorkEvidence: ev }
  ];
  const r = evaluateShift(input);
  assert.equal(r.status, "PAIRING_ANOMALY");
  assert.equal(r.outOfRangePunches.length, 0, "两张卡都命中白名单，围栏仍豁免");
  // 多考勤点配置下判 CROSS_SITE_PAIR；单点配置下由坐标距离兜底判 FIELD_SITE_MISMATCH。
  assert.ok(r.pairingAnomalies.length > 0, "必须产生配对异常明细");
  assert.ok(r.flags.includes("CROSS_SITE_PAIR"));
});

test("v0.6.0 不误伤：同坐标同归属点的合法外勤仍 NORMAL", () => {
  const input = makeInput();
  input.policy.fieldWork = {
    allowFieldPunch: true,
    convertFieldToInternal: false,
    trustedCustomers: ["C-0001"]
  };
  const ev = { customerId: "C-0001" };
  input.punches = [
    { type: "IN", time: "2026-12-01T08:58:00+08:00", lat: 31.2304, lng: 121.5737, mode: "FIELD", fieldWorkEvidence: ev },
    { type: "OUT", time: "2026-12-01T18:02:00+08:00", lat: 31.2304, lng: 121.5737, mode: "FIELD", fieldWorkEvidence: ev }
  ];
  const r = evaluateShift(input);
  assert.equal(r.status, "NORMAL");
  assert.equal(r.pairingAnomalies.length, 0);
});

for (const { name, callback } of tests) {
  callback();
  process.stdout.write(`PASS ${name}\n`);
}
process.stdout.write(`通过 ${tests.length} 个用例\n`);
