import { describe, expect, it } from "vitest";
import { TASKS, getTask } from "./server/tasks";
import { PARITY_CASES } from "./parity.fixtures";

const KNOWN_MODELS = new Set(["gpt-4o", "gpt-4o-mini"]);

describe("task registry", () => {
  it("gives every task a known model, owners and an output type", () => {
    for (const [id, task] of Object.entries(TASKS)) {
      expect(KNOWN_MODELS.has(task.model), id).toBe(true);
      expect(task.toolIds.length, id).toBeGreaterThan(0);
      expect(["text", "json"], id).toContain(task.output.type);
    }
  });

  it("prefixes each task id with one of its tool ids", () => {
    for (const [id, task] of Object.entries(TASKS)) {
      const prefix = id.split(".")[0];
      const owners: readonly string[] = task.toolIds;
      // tool-starter's tool id is a placeholder the template asks you to replace.
      expect(owners.includes(prefix) || prefix === "tool-starter", id).toBe(true);
    }
  });

  it("has a parity case for every task", () => {
    expect(PARITY_CASES.map((c) => c.task).sort()).toEqual(Object.keys(TASKS).sort());
  });

  it("looks tasks up by own keys only", () => {
    expect(getTask("video-curator.segment-transcript")).not.toBeNull();
    expect(getTask("constructor")).toBeNull();
    expect(getTask(42)).toBeNull();
  });
});
