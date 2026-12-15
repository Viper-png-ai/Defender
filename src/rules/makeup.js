"use strict";

/**
 * v0.4.0：补卡的"已批准"与"本月已用次数"必须以服务端下发的可信数据为准。
 * 修复 B-003：打卡方自报的 request.approved 与 context.makeupUsedThisMonth
 * 都是自证字段，可被随意伪造，不能作为放行依据。
 *
 * 服务端可信来源：context.serverMakeup = {
 *   usedThisMonth: <int>,                 // 服务端台账中的本月已用次数
 *   approved: [ "IN", "OUT" ]             // 服务端已批准的端点列表
 * }
 * 没有任何服务端数据时 fail-closed：一律拒绝补卡。
 */
function trustedServerMakeup(input) {
  const context = input.context || {};
  const server = context.serverMakeup;
  if (!server || typeof server !== "object") {
    return null;
  }
  const usedThisMonth =
    Number.isFinite(server.usedThisMonth) && server.usedThisMonth >= 0
      ? server.usedThisMonth
      : null;
  const approved = Array.isArray(server.approved) ? server.approved : [];
  if (usedThisMonth === null) {
    return null;
  }
  return { usedThisMonth, approved };
}

function approvedByServer(trusted, punchType) {
  return Boolean(trusted && trusted.approved.includes(punchType));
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
  const trusted = trustedServerMakeup(input);
  // v0.4.0：不再采信打卡方自报的次数与批准标记，只用服务端台账。
  const usedThisMonth = trusted ? trusted.usedThisMonth : 0;
  const inRequest = missing.in && approvedByServer(trusted, "IN")
    ? { reason: "服务端已批准补签 IN" }
    : null;
  const outRequest = missing.out && approvedByServer(trusted, "OUT")
    ? { reason: "服务端已批准补签 OUT" }
    : null;
  let reason = "";

  if (!trusted) {
    // fail-closed：缺少服务端可信台账时一律拒绝，杜绝自证放行。
    reason = "UNTRUSTED_MAKEUP_CONTEXT";
  } else if (usedThisMonth >= policy.maxPerMonth) {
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
