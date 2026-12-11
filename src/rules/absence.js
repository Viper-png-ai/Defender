"use strict";

function evaluateAbsence(input, punctuality, flex) {
  const threshold = input.policy.absence.absentAfterMinutes;
  const lateCausesAbsence =
    flex.isLate &&
    punctuality.rawLateMinutes > threshold;
  const earlyCausesAbsence =
    flex.isEarlyLeave &&
    punctuality.rawEarlyLeaveMinutes > threshold;
  const isAbsent = lateCausesAbsence || earlyCausesAbsence;

  return {
    isAbsent,
    flagAdded: isAbsent,
    step: {
      rule: "L4_ABSENCE",
      input: {
        lateMinutes: punctuality.rawLateMinutes,
        earlyLeaveMinutes: punctuality.rawEarlyLeaveMinutes,
        absentAfterMinutes: threshold
      },
      output: { isAbsent },
      note: "仅按迟到或早退分钟是否超过阈值判定旷工"
    }
  };
}

module.exports = { evaluateAbsence };
