"use strict";

const TIMEZONE_OFFSET_MINUTES = 480; // 业务时区 +08:00

function parseShiftInstant(workDate, time) {
  const [year, month, day] = workDate.split("-").map(Number);
  const [hours, minutes] = time.split(":").map(Number);
  return (
    Date.UTC(year, month - 1, day, hours, minutes, 0, 0) -
    TIMEZONE_OFFSET_MINUTES * 60000
  );
}

function parsePunchInstant(value) {
  // 尊重打卡字符串自带的时区偏移，与班次时刻统一到同一时间轴
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) {
    throw new Error(`无法解析打卡时间：${value}`);
  }
  return parsed;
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
function calculatePairedPresence(segments) {
  const ordered = [...(Array.isArray(segments) ? segments : [])]
    .map((segment, index) => ({
      segment,
      index,
      type: String(segment && (segment.type || segment.direction || segment.event || segment.kind) || '').toUpperCase(),
      time: toTimestamp(segment && (segment.time || segment.timestamp || segment.punchedAt || segment.at)),
    }))
    .filter((entry) => entry.type === 'IN' || entry.type === 'OUT')
    .filter((entry) => Number.isFinite(entry.time))
    .sort((left, right) => left.time - right.time || left.index - right.index);

  const pairedSegments = [];
  const dangling = [];
  let open = null;
  let pairedMinutes = 0;

  for (const entry of ordered) {
    if (entry.type === 'IN') {
      if (!open) {
        open = entry;
      }
      continue;
    }

    if (!open) {
      continue;
    }

    const minutes = (entry.time - open.time) / 60000;
    pairedSegments.push({
      start: open.segment,
      end: entry.segment,
      minutes,
    });
    pairedMinutes += minutes;
    open = null;
  }

  if (open) {
    dangling.push(open.segment);
  }

  return { pairedMinutes, segments: pairedSegments, dangling };
}

function toTimestamp(value) {
  if (value instanceof Date) {
    return value.getTime();
  }
  if (typeof value === 'number') {
    return value;
  }
  return typeof value === 'string' ? Date.parse(value) : Number.NaN;
}
module.exports.calculatePairedPresence = calculatePairedPresence;
