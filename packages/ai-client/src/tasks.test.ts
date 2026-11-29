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

  it("gives JSON tasks schemas that OpenAI strict mode accepts", () => {
    type Schema = {
      type: string;
      properties?: Record<string, Schema>;
      items?: Schema;
      required?: readonly string[];
      additionalProperties?: false;
    };
    const check = (schema: Schema, where: string) => {
      if (schema.type === "object") {
        const keys = Object.keys(schema.properties ?? {});
        expect(keys.length, where).toBeGreaterThan(0);
        expect([...(schema.required ?? [])].sort(), `${where}: all properties required`).toEqual(
          [...keys].sort()
        );
        expect(schema.additionalProperties, `${where}: additionalProperties`).toBe(false);
        for (const key of keys) check(schema.properties![key]!, `${where}.${key}`);
      }
      if (schema.type === "array") {
        expect(schema.items, `${where}: items`).toBeDefined();
        check(schema.items!, `${where}[]`);
      }
    };
    for (const [id, task] of Object.entries(TASKS)) {
      if (task.output.type !== "json") continue;
      expect(task.output.name, id).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
      expect(task.output.schema.type, id).toBe("object");
      check(task.output.schema, id);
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
