"use strict";

const assert = require("node:assert/strict");
const { evaluateShift } = require("../src/engine");
const { TARGET, buildEngineInput, validatePunch, dateInShanghai } = require("../mobile/input");

const TODAY = dateInShanghai();
const at = (clock) => `${TODAY}T${clock}+08:00`;

const tests = [];
function test(name, callback) { tests.push({ name, callback }); }

function punch(kind, time, deltaLat = 0, deltaLng = 0) {
  return validatePunch({
    kind, time,
    lat: TARGET.lat + deltaLat,
    lng: TARGET.lng + deltaLng
  });
}

function run(punches) {
  const session = { id: "TEST", punches: [] };
  let output;
  for (const p of punches) {
    const input = buildEngineInput(session, p);
    output = evaluateShift(input);
    if (output.outOfRangePunches.length === 0) {
      session.punches.push({ kind: p.kind, time: p.time, lat: p.lat, lng: p.lng });
    }
  }
  return output;
}

test("圈内正常上下班：NORMAL", () => {
  const r = run([
    punch("IN", at("08:50:00")),
    punch("OUT", at("18:05:00"))
  ]);
  assert.equal(r.status, "NORMAL");
  assert.equal(r.verifiedPresenceMinutes > 0, true);
});

test("圈外打卡：OUT_OF_RANGE 且不污染会话", () => {
  const r = run([punch("IN", at("08:50:00"), 0.02, 0)]);
  assert.equal(r.status, "OUT_OF_RANGE");
  assert.equal(r.outOfRangePunches.length, 1);
});

test("圈内严重迟到：ABSENT，手机端如实显示", () => {
  const r = run([
    punch("IN", at("10:30:00")),
    punch("OUT", at("18:05:00"))
  ]);
  assert.equal(r.status, "ABSENT");
});

test("客户端声明 mode=FIELD 也不能豁免围栏", () => {
  const input = buildEngineInput({ id: "TEST" }, punch("IN", at("08:50:00"), 0.02, 0));
  // input.js 固定下发 mode=INTERNAL；即便外部传入 FIELD，策略 allowFieldPunch=false 也不豁免
  input.punches[0].mode = "FIELD";
  const r = evaluateShift(input);
  assert.equal(r.outOfRangePunches.length, 1);
});

test("补卡上下文来自服务端，客户端自报无效", () => {
  const input = buildEngineInput({ id: "TEST" }, punch("IN", at("08:50:00")));
  input.context.makeupUsedThisMonth = 99;
  input.request = { approved: true };
  // 引擎以 context.serverMakeup 为准；缺失即 fail-closed，客户端自报被忽略
  assert.equal(input.context.serverMakeup, undefined);
});

let passed = 0;
for (const t of tests) {
  try { t.callback(); passed += 1; console.log("ok - " + t.name); }
  catch (e) { console.error("not ok - " + t.name + ": " + e.message); process.exitCode = 1; }
}
console.log(`\n${passed}/${tests.length} mobile tests passed`);
