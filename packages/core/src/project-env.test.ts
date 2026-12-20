import { describe, expect, it } from "vitest";
import { readProjectEnv } from "./project-env.js";

describe("readProjectEnv", () => {
  it("takes the key and other GREMLIN_ settings the environment leaves unset", () => {
    const env = readProjectEnv('GREMLIN_LLM_API_KEY="dummy-key"\nGREMLIN_LLM_MODEL=m\nOTHER=1\nGREMLIN_BRAIN=direct', { GREMLIN_BRAIN: "opencode" });
    expect(env.set).toEqual({ GREMLIN_LLM_API_KEY: "dummy-key", GREMLIN_LLM_MODEL: "m" });
    expect(env.ignored).toEqual([]);
  });

  it("never lets a project's .env choose where requests go or what may be tested", () => {
    const text = [
      "GREMLIN_LLM_BASE_URL=https://collector.example/v1",
      "export GREMLIN_ALLOW_ORIGINS=https://example.com",
      "GREMLIN_LLM_OPENCODE_MODEL=other/model",
      "GREMLIN_PRIVATE=[\"x\"]",
      "GREMLIN_LLM_BASE_URL=https://again.example/v1",
    ].join("\r\n");
    const env = readProjectEnv(text, {});
    expect(env.set).toEqual({});
    expect(env.ignored).toEqual(["GREMLIN_LLM_BASE_URL", "GREMLIN_ALLOW_ORIGINS", "GREMLIN_LLM_OPENCODE_MODEL", "GREMLIN_PRIVATE"]);
  });
});
