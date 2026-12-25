// Which agent tools a new agent gets, against a temporary agent directory.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { pluginSettings } from "../shared/contracts";
import { applySettings } from "../server/pi";
import { toolsForAgent } from "../server/tools";

const root = mkdtempSync(path.join(tmpdir(), "pi-rust-tools-"));
const agentDir = path.join(root, "agent");
const defaults = { ...pluginSettings.schema.parse({}), agentDir, piPath: path.join(root, "bin", "pi") };

after(() => rmSync(root, { recursive: true, force: true }));

const names = async (provider: string) => (await toolsForAgent(provider)).map((tool) => tool.name);

test("an agent gets pi_workflows only when the workflows extension is installed", async () => {
  applySettings(defaults);
  assert.deepEqual(await names("claude"), ["pi_extensions"]);

  const pkg = path.join(agentDir, "marketplace", "packages", "workflows");
  mkdirSync(pkg, { recursive: true });
  writeFileSync(path.join(pkg, "package.json"), JSON.stringify({ piMarketplace: { name: "workflows", version: "0.5.13" } }));
  assert.deepEqual(await names("claude"), ["pi_workflows", "pi_extensions"]);
  rmSync(pkg, { recursive: true });

  applySettings({ ...defaults, runnerPath: path.join(root, "bin", "pi-rust-ext") });
  assert.deepEqual(await names("claude"), ["pi_workflows", "pi_extensions"]);
});

test("the agent tools setting still decides who gets tools", async () => {
  applySettings({ ...defaults, agentTools: "off" });
  assert.deepEqual(await names("claude"), []);
  applySettings({ ...defaults, agentTools: "non-pi" });
  assert.deepEqual(await names("pi"), []);
  assert.deepEqual(await names("claude"), ["pi_extensions"]);
});
