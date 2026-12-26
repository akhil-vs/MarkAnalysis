import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  __test,
  bootstrapAuthSchema,
  bootstrapSchema,
  getLastSchemaBootstrap,
  markerMatchesContract,
} from "./migrateOnStart.js";

describe("migrateOnStart", () => {
  it("resolves prisma directory under server/prisma", () => {
    assert.match(__test.prismaDir.replace(/\\/g, "/"), /server\/prisma$/);
  });

  it("treats a matching contract marker as already migrated", () => {
    const contract = { storageHash: "abc", profileHash: "def" };
    assert.equal(markerMatchesContract({ core_hash: "abc", profile_hash: "def" }, contract), true);
    assert.equal(markerMatchesContract({ core_hash: "old", profile_hash: "def" }, contract), false);
    assert.equal(markerMatchesContract(null, contract), false);
  });

  it("exports bootstrapSchema and bootstrapAuthSchema", () => {
    assert.equal(typeof bootstrapSchema, "function");
    assert.equal(typeof bootstrapAuthSchema, "function");
    assert.equal(typeof getLastSchemaBootstrap, "function");
    assert.equal(getLastSchemaBootstrap(), null);
  });
});
