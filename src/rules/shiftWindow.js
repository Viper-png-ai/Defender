"use strict";

function parseTime(value) {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (match) {
    return Number(match[1]) * 60 + Number(match[2]);
  }

  const date = new Date(value);
  return date.getUTCHours() * 60 + date.getUTCMinutes();
}

function parseDateDay(value) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return Date.parse(`${value}T00:00:00.000Z`) / 86400000;
  }

  const match = /^(\d{4}-\d{2}-\d{2})T/.exec(value);
  return Date.parse(`${match[1]}T00:00:00.000Z`) / 86400000;
}

function parsePunchClock(value) {
  const match =
    /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(value);
  return {
    day: Date.parse(`${match[1]}T00:00:00.000Z`) / 86400000,
    minutes: Number(match[2]) * 60 + Number(match[3])
  };
}

function isInsideCheckInWindow(input, punch) {
  if (punch.type !== "IN") {
    return true;
  }

  const window = input.policy.shiftWindow;
  const punchClock = parsePunchClock(punch.time);
  const workDay = parseDateDay(input.workDate);
  const dayOffset = punchClock.day - workDay;

  if (dayOffset === -1 && window.allowPreviousDayCheckIn !== true) {
    return false;
  }
  if (dayOffset === 1 && window.allowNextDayCheckIn !== true) {
    return false;
  }
  if (dayOffset !== -1 && dayOffset !== 0 && dayOffset !== 1) {
    return false;
  }

  const earliest = parseTime(window.earliestCheckIn);
  const latest = parseTime(window.latestCheckIn);
  return punchClock.minutes >= earliest && punchClock.minutes <= latest;
}

function evaluateShiftWindow(input, punches) {
  const validPunches = punches.filter((punch) =>
    isInsideCheckInWindow(input, punch)
  );

  return {
    validPunches,
    step: {
      rule: "L2_SHIFT_WINDOW",
      input: { punchCount: punches.length },
      output: { validCount: validPunches.length },
      note: "仅按签到时间窗过滤 IN 打卡"
    }
  };
}

module.exports = { evaluateShiftWindow };
