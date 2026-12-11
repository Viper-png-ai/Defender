#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { evaluateShift } = require("./src/engine");

function main() {
  const inputPath = process.argv[2];

  if (!inputPath) {
    process.stderr.write("用法: node cli.js <input.json>\n");
    process.exitCode = 1;
    return;
  }

  try {
    const absolutePath = path.resolve(inputPath);
    const input = JSON.parse(fs.readFileSync(absolutePath, "utf8"));
    const result = evaluateShift(input);
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}

main();
