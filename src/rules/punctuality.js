"use strict";

function parseShiftInstant(workDate, time) {
  const [year, month, day] = workDate.split("-").map(Number);
  const [hours, minutes] = time.split(":").map(Number);
  return Date.UTC(year, month - 1, day, hours, minutes, 0, 0);
}

function parsePunchInstant(value) {
  const match =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?/;
  const parts = match.exec(value);
  const milliseconds = parts[7] ? Number(parts[7].padEnd(3, "0")) : 0;

  return Date.UTC(
    Number(parts[1]),
    Number(parts[2]) - 1,
    Number(parts[3]),
    Number(parts[4]),
    Number(parts[5]),
    Number(parts[6] || 0),
    milliseconds
  );
}

function firstAndLast(punches, type, pick) {
  const matching = punches
    .filter((punch) => punch.type === type)
    .map((punch) => parsePunchInstant(punch.time));

  if (matching.length === 0) {
    return null;
  }

  return pick(...matching);
}

function calculatePresence(effectiveIn, effectiveOut, breakMinutes) {
  if (effectiveIn === null || effectiveOut === null) {
    return { presenceMinutes: 0, effectiveWorkMinutes: 0 };
  }

  const presenceMinutes = Math.max(0, (effectiveOut - effectiveIn) / 60000);
  const effectiveWorkMinutes = Math.max(0, presenceMinutes - breakMinutes);
  return { presenceMinutes, effectiveWorkMinutes };
}

function evaluatePunctuality(input, punches) {
  const shiftStart = parseShiftInstant(input.workDate, input.shift.start);
  const shiftEnd = parseShiftInstant(input.workDate, input.shift.end);
  const effectiveIn = firstAndLast(punches, "IN", Math.min);
  const effectiveOut = firstAndLast(punches, "OUT", Math.max);
  const policy = input.policy.punctuality;
  const rawLateMinutes =
    effectiveIn === null ? 0 : Math.max(0, (effectiveIn - shiftStart) / 60000);
  const rawEarlyLeaveMinutes =
    effectiveOut === null ? 0 : Math.max(0, (shiftEnd - effectiveOut) / 60000);
  const lateMinutes = policy.excludeAllowanceInStats
    ? Math.max(0, rawLateMinutes - policy.allowLateMinutes)
    : rawLateMinutes;
  const earlyLeaveMinutes = policy.excludeAllowanceInStats
    ? Math.max(0, rawEarlyLeaveMinutes - policy.allowLateMinutes)
    : rawEarlyLeaveMinutes;
  const isLate = rawLateMinutes > policy.allowLateMinutes;
  const isEarlyLeave = rawEarlyLeaveMinutes > policy.allowLateMinutes;
  const flags = [];

  if (rawLateMinutes > policy.seriousLateMinutes) {
    flags.push("SERIOUS_LATE");
  }
  if (rawEarlyLeaveMinutes > policy.seriousLateMinutes) {
    flags.push("SERIOUS_EARLY");
  }

  const presence = calculatePresence(
    effectiveIn,
    effectiveOut,
    input.shift.breakMinutes
  );

  return {
    effectiveIn,
    effectiveOut,
    shiftStart,
    shiftEnd,
    rawLateMinutes,
    rawEarlyLeaveMinutes,
    lateMinutes,
    earlyLeaveMinutes,
    presenceMinutes: presence.presenceMinutes,
    effectiveWorkMinutes: presence.effectiveWorkMinutes,
    isLate,
    isEarlyLeave,
    missing: {
      in: effectiveIn === null,
      out: effectiveOut === null
    },
    flags,
    step: {
      rule: "L3_PUNCTUALITY",
      input: {
        punchCount: punches.length,
        allowLateMinutes: policy.allowLateMinutes
      },
      output: {
        lateMinutes,
        earlyLeaveMinutes,
        presenceMinutes: presence.presenceMinutes,
        effectiveWorkMinutes: presence.effectiveWorkMinutes
      },
      note: "计算迟到、早退、在岗时长与严重分钟标记"
    }
  };
}

module.exports = { evaluatePunctuality, calculatePresence };
