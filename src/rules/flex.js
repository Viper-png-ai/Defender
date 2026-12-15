"use strict";

function evaluateFlex(input, punctuality) {
  const policy = input.policy.flex;
  // v0.4.0：达到旷工阈值的迟到/早退是硬规则，弹性不得介入抵消。
  // 修复 B-001：否则"晚到晚走"能把本该记旷工的严重迟到洗成 NORMAL。
  const absenceThreshold = input.policy.absence.absentAfterMinutes;
  const lateBeyondAbsence = punctuality.rawLateMinutes > absenceThreshold;
  const earlyBeyondAbsence = punctuality.rawEarlyLeaveMinutes > absenceThreshold;
  const earlyArrivalMinutes = Math.max(
    0,
    (punctuality.shiftStart - punctuality.effectiveIn) / 60000
  );
  const lateLeaveMinutes = Math.max(
    0,
    (punctuality.effectiveOut - punctuality.shiftEnd) / 60000
  );
  let isLate = punctuality.isLate;
  let isEarlyLeave = punctuality.isEarlyLeave;
  let flexApplied = { type: "NONE", offsetMinutes: 0 };

  if (
    policy.earlyArriveEarlyLeave &&
    !earlyBeyondAbsence &&
    earlyArrivalMinutes > 0 &&
    punctuality.rawEarlyLeaveMinutes > 0 &&
    Math.abs(earlyArrivalMinutes - punctuality.rawEarlyLeaveMinutes) <= 60
  ) {
    flexApplied = {
      type: "EARLY_EARLY",
      offsetMinutes: Math.min(
        earlyArrivalMinutes,
        punctuality.rawEarlyLeaveMinutes
      )
    };
    isEarlyLeave = false;
  }

  const lateFlexEnabled =
    policy.lateArriveLateLeave || policy.lateLeaveLateArrive;
  if (
    policy.compensateLate &&
    !lateBeyondAbsence &&
    lateFlexEnabled &&
    punctuality.rawLateMinutes > 0 &&
    lateLeaveMinutes > 0 &&
    punctuality.rawLateMinutes <= lateLeaveMinutes
  ) {
    flexApplied = {
      type: "LATE_LATE",
      offsetMinutes: punctuality.rawLateMinutes
    };
    isLate = false;
  }

  return {
    isLate,
    isEarlyLeave,
    flexApplied,
    step: {
      rule: "L5_FLEX",
      input: {
        earlyArrivalMinutes,
        lateLeaveMinutes
      },
      output: flexApplied,
      note: "仅按签到、签退时刻关系应用弹性抵消"
    }
  };
}

module.exports = { evaluateFlex };
