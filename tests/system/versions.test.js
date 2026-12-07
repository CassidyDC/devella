/**
 * Version Requirement Tests
 * @file Verify version parsing, comparisons, and the Node.js check at the start of install.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { readdir } from "node:fs/promises";
import { runInstaller } from "../../src/install/run.js";
import { assertNodeVersion, compareVersions, meetsMinimum, parseVersion } from "../../src/system/versions.js";
import { commandRunner, recordingReporter, temporaryProject } from "../fixtures/project.js";

test("versions are read from tool output and compared numerically", () => {
  assert.deepEqual(parseVersion("ddev version v1.25.6"), [1, 25, 6]);
  assert.deepEqual(parseVersion("Composer version 2.7 2024-01-01"), [2, 7, 0]);
  assert.equal(parseVersion("no version here"), null);
  assert.ok(compareVersions("1.10.0", "1.9.9") > 0);
  assert.equal(compareVersions("v24.15.0", "24.15"), 0);
  assert.ok(meetsMinimum("git version 2.54.0 (Apple Git-157)", "2.0.0"));
  assert.ok(!meetsMinimum("ddev version v1.23.5", "1.24.0"));
  assert.ok(!meetsMinimum("unknown", "1.0.0"));
});

test("Node.js older than 24.15 is rejected and newer releases are accepted", () => {
  for (const version of ["24.15.0", "24.22.3", "26.0.0"]) assert.doesNotThrow(() => assertNodeVersion(version));
  for (const version of ["24.14.9", "22.13.0", "20.0.0"]) assert.throws(() => assertNodeVersion(version), /24\.15\.0/);
});

test("install stops on an old Node.js before the Docker check or any question", async (t) => {
  const rootDir = await temporaryProject(t);
  const { calls, runCommand } = commandRunner();

  const prompt = async () => {
    throw new Error("No question should be asked.");
  };

  await assert.rejects(
    runInstaller({ rootDir, prompt, reporter: recordingReporter().reporter, runCommand, nodeVersion: "22.13.0" }),
    /requires Node\.js 24\.15\.0/,
  );

  assert.equal(calls.length, 0);
  assert.deepEqual(await readdir(rootDir), []);
});
