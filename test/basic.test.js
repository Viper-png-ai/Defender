"use strict";

const assert = require("node:assert/strict");
const { evaluateShift } = require("../src/engine");

function makeInput(overrides = {}) {
  return {
    workDate: "2026-12-01",
    employee: { id: "E001" },
    shift: {
      start: "09:00",
      end: "18:00",
      breakMinutes: 60
    },
    policy: {
      geofence: {
        center: { lat: 31.2304, lng: 121.4737 },
        radiusMeters: 200,
        points: [
          { id: "P1", lat: 31.2304, lng: 121.4737, radiusMeters: 200 }
        ]
      },
      shiftWindow: {
        earliestCheckIn: "07:00",
        latestCheckIn: "11:00",
        allowPreviousDayCheckIn: false,
        allowNextDayCheckIn: false
      },
      punctuality: {
        allowLateMinutes: 15,
        seriousLateMinutes: 60,
        excludeAllowanceInStats: false
      },
      absence: { absentAfterMinutes: 60 },
      flex: {
        earlyArriveEarlyLeave: true,
        lateArriveLateLeave: true,
        lateLeaveLateArrive: true,
        compensateLate: true
      },
      makeup: {
        maxPerMonth: 3,
        usedThisMonth: 0,
        forbidFullDayMissing: true,
        forbidSeriousLate: true
      },
      fieldWork: {
        allowFieldPunch: true,
        convertFieldToInternal: false
      }
    },
    punches: [
      {
        type: "IN",
        time: "2026-12-01T08:55:00+08:00",
        lat: 31.2304,
        lng: 121.4737,
        mode: "INTERNAL",
        source: "MOBILE"
      },
      {
        type: "OUT",
        time: "2026-12-01T18:05:00+08:00",
        lat: 31.2304,
        lng: 121.4737,
        mode: "INTERNAL",
        source: "MOBILE"
      }
    ],
    makeupRequests: [],
    context: { makeupUsedThisMonth: 0 },
    ...overrides
  };
}

function withPunches(inTime, outTime) {
  return makeInput({
    punches: [
      {
        type: "IN",
        time: `2026-12-01T${inTime}:00+08:00`,
        lat: 31.2304,
        lng: 121.4737,
        mode: "INTERNAL"
      },
      {
        type: "OUT",
        time: `2026-12-01T${outTime}:00+08:00`,
        lat: 31.2304,
        lng: 121.4737,
        mode: "INTERNAL"
      }
    ]
  });
}

const tests = [];

function test(name, callback) {
  tests.push({ name, callback });
}

test("正常出勤", () => {
  const result = evaluateShift(makeInput());
  assert.equal(result.status, "NORMAL");
  assert.equal(result.lateMinutes, 0);
  assert.equal(result.earlyLeaveMinutes, 0);
  assert.equal(result.presenceMinutes, 550);
  assert.equal(result.effectiveWorkMinutes, 490);
  assert.deepEqual(result.missing, { in: false, out: false });
  assert.equal(result.steps.length, 6);
});

test("迟到", () => {
  const result = evaluateShift(withPunches("09:30", "18:00"));
  assert.equal(result.status, "LATE");
  assert.equal(result.isLate, true);
  assert.equal(result.lateMinutes, 30);
});

test("早退", () => {
  const result = evaluateShift(withPunches("09:00", "17:30"));
  assert.equal(result.status, "EARLY_LEAVE");
  assert.equal(result.isEarlyLeave, true);
  assert.equal(result.earlyLeaveMinutes, 30);
});

test("旷工", () => {
  const result = evaluateShift(withPunches("10:10", "18:00"));
  assert.equal(result.status, "ABSENT");
  assert.equal(result.isAbsent, true);
  assert.ok(result.flags.includes("SERIOUS_LATE"));
  assert.ok(result.flags.includes("ABSENT_BY_PUNCTUALITY"));
});

test("缺卡", () => {
  const input = withPunches("08:55", "18:00");
  input.punches.pop();
  const result = evaluateShift(input);
  assert.equal(result.status, "MISSING_PUNCH");
  assert.deepEqual(result.missing, { in: false, out: true });
});

test("早到早走弹性抵消", () => {
  const result = evaluateShift(withPunches("08:40", "17:40"));
  assert.equal(result.status, "NORMAL");
  assert.equal(result.isEarlyLeave, false);
  assert.equal(result.flexApplied.type, "EARLY_EARLY");
});

test("晚到晚走弹性抵消", () => {
  const result = evaluateShift(withPunches("09:20", "18:20"));
  assert.equal(result.status, "NORMAL");
  assert.equal(result.isLate, false);
  assert.equal(result.flexApplied.type, "LATE_LATE");
});

for (const { name, callback } of tests) {
  callback();
  process.stdout.write(`PASS ${name}\n`);
}

process.stdout.write(`通过 ${tests.length} 个用例\n`);
