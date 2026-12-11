"use strict";

const { evaluateGeofence } = require("./rules/geofence");
const { evaluateShiftWindow } = require("./rules/shiftWindow");
const { evaluatePunctuality, calculatePresence } = require("./rules/punctuality");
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

  if (makeup.makeup.applied) {
    const presence = calculatePresence(
      makeup.effectiveIn,
      makeup.effectiveOut,
      input.shift.breakMinutes
    );
    output.presenceMinutes = presence.presenceMinutes;
    output.effectiveWorkMinutes = presence.effectiveWorkMinutes;
  }

  output.status = determineStatus({
    isAbsent: output.isAbsent,
    noLocationValidPunch:
      input.punches.length > 0 && geofence.validPunches.length === 0,
    missing: output.missing,
    isLate: output.isLate,
    isEarlyLeave: output.isEarlyLeave
  });

  return output;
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
  if (state.isLate) {
    return "LATE";
  }
  if (state.isEarlyLeave) {
    return "EARLY_LEAVE";
  }
  return "NORMAL";
}

module.exports = { evaluateShift };
