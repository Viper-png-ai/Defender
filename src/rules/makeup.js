"use strict";

function approvedRequestFor(requests, punchType) {
  return requests.find(
    (request) =>
      request.punchType === punchType && request.approved === true
  );
}

function evaluateMakeup(input, state) {
  const missing = { ...state.missing };
  const defaultResult = {
    missing,
    effectiveIn: state.effectiveIn,
    effectiveOut: state.effectiveOut,
    makeup: { allowed: false, applied: false, reason: "" },
    step: {
      rule: "L6_MAKEUP",
      input: {
        missing: { ...missing },
        approvedRequestCount: input.makeupRequests.filter(
          (request) => request.approved === true
        ).length
      },
      output: {
        missing: { ...missing },
        allowed: false,
        applied: false
      },
      note: "没有缺卡端点时不执行补卡"
    }
  };

  if (!missing.in && !missing.out) {
    return defaultResult;
  }

  const policy = input.policy.makeup;
  const context = input.context || {};
  const usedThisMonth =
    context.makeupUsedThisMonth === undefined
      ? policy.usedThisMonth || 0
      : context.makeupUsedThisMonth;
  const inRequest = missing.in
    ? approvedRequestFor(input.makeupRequests, "IN")
    : null;
  const outRequest = missing.out
    ? approvedRequestFor(input.makeupRequests, "OUT")
    : null;
  let reason = "";

  if (usedThisMonth >= policy.maxPerMonth) {
    reason = "MONTHLY_LIMIT_REACHED";
  } else if (policy.forbidFullDayMissing && missing.in && missing.out) {
    reason = "FULL_DAY_MISSING";
  } else if (
    policy.forbidSeriousLate &&
    (state.flags.includes("SERIOUS_LATE") ||
      state.flags.includes("SERIOUS_EARLY"))
  ) {
    reason = "SERIOUS_PUNCTUALITY";
  } else if (!inRequest && !outRequest) {
    reason = "NO_APPROVED_REQUEST";
  }

  if (reason) {
    return {
      ...defaultResult,
      makeup: { allowed: false, applied: false, reason },
      step: {
        ...defaultResult.step,
        output: {
          missing: { ...missing },
          allowed: false,
          applied: false
        },
        note: reason
      }
    };
  }

  let effectiveIn = state.effectiveIn;
  let effectiveOut = state.effectiveOut;
  const appliedReasons = [];

  if (inRequest) {
    effectiveIn = parseShiftInstant(input.workDate, input.shift.start);
    missing.in = false;
    appliedReasons.push(inRequest.reason);
  }
  if (outRequest) {
    effectiveOut = parseShiftInstant(input.workDate, input.shift.end);
    missing.out = false;
    appliedReasons.push(outRequest.reason);
  }

  const applied = inRequest !== null || outRequest !== null;
  const makeupReason = appliedReasons.filter(Boolean).join("; ");

  return {
    missing,
    effectiveIn,
    effectiveOut,
    makeup: {
      allowed: applied,
      applied,
      reason: makeupReason
    },
    step: {
      rule: "L6_MAKEUP",
      input: {
        missing: { ...state.missing },
        approvedRequestCount: input.makeupRequests.filter(
          (request) => request.approved === true
        ).length
      },
      output: {
        missing: { ...missing },
        allowed: applied,
        applied
      },
      note: applied ? "按班次端点应用已批准的补卡" : "没有对应端点的批准补卡"
    }
  };
}

function parseShiftInstant(workDate, time) {
  const [year, month, day] = workDate.split("-").map(Number);
  const [hours, minutes] = time.split(":").map(Number);
  return (
    Date.UTC(year, month - 1, day, hours, minutes, 0, 0) - 480 * 60000
  );
}

module.exports = { evaluateMakeup };
