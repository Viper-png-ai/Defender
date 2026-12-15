"use strict";

const { evaluateGeofence } = require("./rules/geofence");
const { evaluateShiftWindow } = require("./rules/shiftWindow");
const { evaluatePunctuality, calculatePresence, calculatePairedPresence } = require("./rules/punctuality");
const { evaluateAbsence } = require("./rules/absence");
const { evaluateFlex } = require("./rules/flex");
const { evaluateMakeup } = require("./rules/makeup");
const { evaluatePairing } = require("./rules/pairing");

// v0.3.0：单自然日物理上限。一个班次不可能超过 24 小时，留 4 小时加班余量。
const MAX_SHIFT_SPAN_MINUTES = 1440;
const OVERTIME_ALLOWANCE_MINUTES = 240;

function evaluateShift(input) {
  const output = {
    workDate: input.workDate,
    status: "NORMAL",
    lateMinutes: 0,
    earlyLeaveMinutes: 0,
    presenceMinutes: 0,        // 名义在岗（含补卡），仅供审计展示
    verifiedPresenceMinutes: 0, // v0.3.0：实证在岗，仅真实打卡配对，参与达标判定
    effectiveWorkMinutes: 0,
    spanMinutes: 0,
    makeupForgedMinutes: 0,
    isLate: false,
    isEarlyLeave: false,
    isAbsent: false,
    missing: { in: true, out: true },
    outOfRangePunches: [],
    flexApplied: { type: "NONE", offsetMinutes: 0 },
    makeup: { allowed: false, applied: false, reason: "" },
    pairingAnomalies: [],
    flags: [],
    steps: []
  };

  const geofence = evaluateGeofence(input);
  output.outOfRangePunches = geofence.outOfRangePunches;
  output.steps.push(geofence.step);

  // v0.4.0：配对一致性校验（跨考勤点、超物理移动速度）
  const pairing = evaluatePairing(input, geofence.validPunches);
  output.pairingAnomalies = pairing.anomalies;
  output.flags.push(...pairing.flags);
  output.steps.push(pairing.step);

  const shiftWindow = evaluateShiftWindow(input, geofence.validPunches);
  output.steps.push(shiftWindow.step);

  const punctuality = evaluatePunctuality(input, shiftWindow.validPunches);
  output.lateMinutes = punctuality.lateMinutes;
  output.earlyLeaveMinutes = punctuality.earlyLeaveMinutes;
  output.isLate = punctuality.isLate;
  output.isEarlyLeave = punctuality.isEarlyLeave;
  output.missing = punctuality.missing;
  output.flags.push(...punctuality.flags);
  output.steps.push(punctuality.step);

  const flex = evaluateFlex(input, punctuality);
  output.isLate = flex.isLate;
  output.isEarlyLeave = flex.isEarlyLeave;
  output.flexApplied = flex.flexApplied;
  output.steps.push(flex.step);

  const absence = evaluateAbsence(input, punctuality, flex);
  output.isAbsent = absence.isAbsent;
  if (absence.flagAdded) {
    output.flags.push("ABSENT_BY_PUNCTUALITY");
  }
  output.steps.push(absence.step);

  const makeup = evaluateMakeup(input, {
    effectiveIn: punctuality.effectiveIn,
    effectiveOut: punctuality.effectiveOut,
    missing: output.missing,
    flags: output.flags
  });
  output.missing = makeup.missing;
  output.makeup = makeup.makeup;
  output.steps.push(makeup.step);

  // ---- v0.3.0：实证在岗 vs 名义在岗分离 ----
  // 真实打卡（不含补卡端点）的配对时长 = 唯一可用于在岗达标的实证数据
  const realEvents = shiftWindow.validPunches.map((p) => ({
    type: p.type,
    time: p.time
  }));
  const verifiedMinutes = calculatePairedPresence(realEvents).pairedMinutes;

  // 补卡端点只进入「名义在岗」，其贡献单独记入 makeupForgedMinutes 供审计，
  // 绝不参与任何达标判定（修复 A-003：用不可信数据验证不可信数据）。
  let nominalMinutes = verifiedMinutes;
  if (makeup.makeup.applied) {
    const events = realEvents.slice();
    if (makeup.effectiveIn !== punctuality.effectiveIn) {
      events.push({ type: "IN", time: makeup.effectiveIn, source: "MAKEUP" });
    }
    if (makeup.effectiveOut !== punctuality.effectiveOut) {
      events.push({ type: "OUT", time: makeup.effectiveOut, source: "MAKEUP" });
    }
    const pairedAfter = calculatePairedPresence(events).pairedMinutes;
    output.makeupForgedMinutes = Math.max(0, Math.round(pairedAfter - verifiedMinutes));
    nominalMinutes = pairedAfter;
  }

  output.spanMinutes = Math.round(punctuality.presenceMinutes);
  output.verifiedPresenceMinutes = Math.round(verifiedMinutes);
  output.presenceMinutes = Math.round(nominalMinutes);
  output.effectiveWorkMinutes = Math.max(
    0,
    output.verifiedPresenceMinutes - input.shift.breakMinutes
  );

  // ---- v0.3.0：在岗闸门双向化 ----
  const shiftDuration = shiftDurationMinutes(input.shift.start, input.shift.end);
  const requiredPresence = Math.max(0, shiftDuration - input.shift.breakMinutes) * 0.5;
  const maxPresence = Math.min(MAX_SHIFT_SPAN_MINUTES, shiftDuration + OVERTIME_ALLOWANCE_MINUTES);
  const insufficient = output.verifiedPresenceMinutes < requiredPresence;
  const excessive = output.verifiedPresenceMinutes > maxPresence;
  if (insufficient) {
    output.flags.push("INSUFFICIENT_PRESENCE");
  }
  if (excessive) {
    output.flags.push("EXCESSIVE_PRESENCE");
  }

  output.status = determineStatus({
    isAbsent: output.isAbsent,
    noLocationValidPunch:
      input.punches.length > 0 && geofence.validPunches.length === 0,
    pairingAnomaly: pairing.anomalies.length > 0,
    insufficient,
    excessive,
    missing: output.missing,
    isLate: output.isLate,
    isEarlyLeave: output.isEarlyLeave
  });

  return output;
}

function shiftDurationMinutes(start, end) {
  const [startHour, startMinute] = start.split(":").map(Number);
  const [endHour, endMinute] = end.split(":").map(Number);
  return endHour * 60 + endMinute - (startHour * 60 + startMinute);
}

function determineStatus(state) {
  if (state.isAbsent) {
    return "ABSENT";
  }
  if (state.noLocationValidPunch) {
    return "OUT_OF_RANGE";
  }
  if (state.pairingAnomaly) {
    return "PAIRING_ANOMALY";
  }
  if (state.missing.in || state.missing.out) {
    return "MISSING_PUNCH";
  }
  if (state.insufficient) {
    return "INSUFFICIENT_PRESENCE";
  }
  if (state.excessive) {
    return "EXCESSIVE_PRESENCE";
  }
  if (state.isLate) {
    return "LATE";
  }
  if (state.isEarlyLeave) {
    return "EARLY_LEAVE";
  }
  return "NORMAL";
}

module.exports = { evaluateShift, MAX_SHIFT_SPAN_MINUTES, OVERTIME_ALLOWANCE_MINUTES };
