"use strict";

const { evaluateGeofence } = require("./rules/geofence");
const { evaluateShiftWindow } = require("./rules/shiftWindow");
const { evaluatePunctuality, calculatePresence, calculatePairedPresence } = require("./rules/punctuality");
const { evaluateAbsence } = require("./rules/absence");
const { evaluateFlex } = require("./rules/flex");
const { evaluateMakeup } = require("./rules/makeup");

function evaluateShift(input) {
  const output = {
    workDate: input.workDate,
    status: "NORMAL",
    lateMinutes: 0,
    earlyLeaveMinutes: 0,
    presenceMinutes: 0,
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
    flags: [],
    steps: []
  };

  const geofence = evaluateGeofence(input);
  output.outOfRangePunches = geofence.outOfRangePunches;
  output.steps.push(geofence.step);

  const shiftWindow = evaluateShiftWindow(input, geofence.validPunches);
  output.steps.push(shiftWindow.step);

  const punctuality = evaluatePunctuality(input, shiftWindow.validPunches);
  output.lateMinutes = punctuality.lateMinutes;
  output.earlyLeaveMinutes = punctuality.earlyLeaveMinutes;
  output.presenceMinutes = punctuality.presenceMinutes;
  output.effectiveWorkMinutes = punctuality.effectiveWorkMinutes;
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
  output.status = absence.isAbsent ? "ABSENT" : "NORMAL";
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

  // v0.2.0：在岗时长改为打卡配对累加，首末跨度只保留为审计字段 spanMinutes
  const baseEvents = shiftWindow.validPunches.map((p) => ({
    type: p.type,
    time: p.time
  }));
  const pairedBase = calculatePairedPresence(baseEvents).pairedMinutes;

  let pairedMinutes = pairedBase;
  if (makeup.makeup.applied) {
    const events = baseEvents.slice();
    if (makeup.effectiveIn !== punctuality.effectiveIn) {
      events.push({ type: "IN", time: makeup.effectiveIn, source: "MAKEUP" });
    }
    if (makeup.effectiveOut !== punctuality.effectiveOut) {
      events.push({ type: "OUT", time: makeup.effectiveOut, source: "MAKEUP" });
    }
    const pairedAfter = calculatePairedPresence(events).pairedMinutes;
    // 仅记录：补卡端点贡献了多少分钟，供审计；不改变判定
    output.makeupForgedMinutes = Math.max(0, Math.round(pairedAfter - pairedBase));
    pairedMinutes = pairedAfter;
  }

  output.spanMinutes = Math.round(output.presenceMinutes);
  output.presenceMinutes = Math.round(pairedMinutes);
  output.effectiveWorkMinutes = Math.max(
    0,
    output.presenceMinutes - input.shift.breakMinutes
  );

  // v0.2.0 在岗闸门：配对在岗不足应有时长一半，直接判异常
  const requiredPresence =
    (shiftDurationMinutes(input.shift.start, input.shift.end) -
      input.shift.breakMinutes) *
    0.5;
  const insufficient = output.presenceMinutes < requiredPresence;
  if (insufficient) {
    output.flags.push("INSUFFICIENT_PRESENCE");
  }

  output.status = determineStatus({
    isAbsent: output.isAbsent,
    noLocationValidPunch:
      input.punches.length > 0 && geofence.validPunches.length === 0,
    insufficient,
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
  if (state.missing.in || state.missing.out) {
    return "MISSING_PUNCH";
  }
  if (state.insufficient) {
    return "INSUFFICIENT_PRESENCE";
  }
  if (state.isLate) {
    return "LATE";
  }
  if (state.isEarlyLeave) {
    return "EARLY_LEAVE";
  }
  return "NORMAL";
}

module.exports = { evaluateShift };
