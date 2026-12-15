"use strict";

function evaluateAbsence(input, punctuality, flex) {
  const threshold = input.policy.absence.absentAfterMinutes;

  // v0.4.0：旷工是硬业务规则，只看原始迟到/早退分钟数。
  // 修复 B-001：原实现用 flex.isLate 判定，弹性规则一旦把迟到抵消成
  // isLate=false，连"迟到超过阈值直接记旷工"这条硬规则也被一起洗白。
  // 弹性只能抵消容忍区内的偏差，绝不能覆盖达到旷工阈值的行为。
  const lateCausesAbsence = punctuality.rawLateMinutes > threshold;
  const earlyCausesAbsence = punctuality.rawEarlyLeaveMinutes > threshold;
  const isAbsent = lateCausesAbsence || earlyCausesAbsence;

  return {
    isAbsent,
    flagAdded: isAbsent,
    step: {
      rule: "L4_ABSENCE",
      input: {
        lateMinutes: punctuality.rawLateMinutes,
        earlyLeaveMinutes: punctuality.rawEarlyLeaveMinutes,
        absentAfterMinutes: threshold,
        flexTypeApplied: flex.flexApplied.type
      },
      output: { isAbsent },
      note: "按原始迟到/早退分钟是否超过阈值判定旷工，不受弹性抵消影响"
    }
  };
}

module.exports = { evaluateAbsence };
