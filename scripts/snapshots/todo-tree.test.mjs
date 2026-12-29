import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { chromium } from "playwright-core";
import { SESSION, setup } from "./demo.mjs";
import { startServer } from "./server.mjs";
import { bundle, chromePath } from "./shoot.mjs";

test("a live Todo Tree renders only nearby tasks and keeps off-screen drafts", async (t) => {
  const demo = setup();
  t.after(() => demo.cleanup());
  const file = path.join(demo.agentDir, "ext", "todo-tree", "sessions", SESSION, "board.json");
  const tasks = Array.from({ length: 240 }, (_, i) => ({
    id: i + 1, parentId: i % 4 ? i : undefined, subject: `Item ${i + 1}`, status: "pending",
  }));
  const publish = (revision) => writeFileSync(file, JSON.stringify({ epoch: "long", revision, nextId: tasks.length + 1, tasks }));
  publish(1);

  const { server, url } = await startServer(demo, { bundle: await bundle() });
  t.after(() => server.close());
  const browser = await chromium.launch({ executablePath: chromePath() });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(10_000);
  await page.goto(`${url}/?view=composer&compact=1`);
  const rows = page.locator('[aria-label^="Item "]');
  const open = page.getByRole("button", { name: "Open Todo Tree" });
  await open.waitFor();
  assert.equal(await rows.count(), 0);
  await open.click();
  await page.getByText("0 of 60 done").waitFor();
  const last = page.getByRole("button", { name: /^Item 240,/ });
  assert.equal(await last.count(), 0);
  assert.ok((await rows.count()) < 100, "opening should mount only nearby tasks");

  // Variable-height lists extend the scroll range as they measure more rows.
  const list = await page.getByLabel("Todo Tree tasks", { exact: true }).elementHandle();
  const scrollToEnd = () => page.waitForFunction((view) => {
    view.scrollTop = view.scrollHeight;
    return !!view.querySelector('[aria-label^="Item 240,"]');
  }, list);
  await scrollToEnd();
  await last.click();
  await page.getByRole("button", { name: "Add note" }).click();
  const note = page.getByPlaceholder("Write a note");
  await note.fill("Keep this draft");
  await note.blur();
  await list.evaluate((view) => { view.scrollTop = 0; });
  await last.waitFor({ state: "detached" });

  tasks[3].status = "completed";
  publish(2);
  await page.getByText("1 of 60 done").waitFor();
  assert.ok((await rows.count()) < 100, "scrolling back should release distant rows");
  await scrollToEnd();
  assert.equal(await note.inputValue(), "Keep this draft");
  await page.getByText("✕").click();
  await rows.first().waitFor({ state: "detached" });
});
