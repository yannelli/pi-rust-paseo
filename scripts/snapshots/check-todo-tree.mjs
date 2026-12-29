import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { SESSION } from "./demo.mjs";

/** Run after the screenshots: replace the demo board and let the open popover poll it. */
export async function checkLongTodoTree(browser, url, demo) {
  const file = path.join(demo.agentDir, "ext", "todo-tree", "sessions", SESSION, "board.json");
  const tasks = Array.from({ length: 256 }, (_, i) => ({
    id: i + 1, parentId: i % 4 ? i : undefined, subject: `Task ${i + 1}`, status: "pending",
  }));
  const write = (revision) => writeFileSync(file, JSON.stringify({ epoch: "long", revision, nextId: tasks.length + 1, tasks }));
  write(1);
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(10_000);
  try {
    await page.goto(`${url}/?view=composer&compact=1`);
    await page.getByRole("button", { name: "Open Todo Tree" }).click();
    const list = page.getByLabel("Todo Tree tasks", { exact: true });
    const rows = list.locator('[aria-label^="Task "]');
    const last = list.getByRole("button", { name: /^Task 256,/ });
    await rows.first().waitFor();
    assert.ok(await rows.count() < 100, "the modal mounted offscreen tasks on open");

    // FlatList extends the scroll range as it measures variable-height rows.
    const viewport = await list.elementHandle();
    const scrollToEnd = () => page.waitForFunction((view) => {
      view.scrollTop = view.scrollHeight;
      return !!view.querySelector('[aria-label^="Task 256,"]');
    }, viewport);
    await scrollToEnd();
    await last.click();
    await page.getByRole("button", { name: "Add note" }).click();
    const field = page.getByPlaceholder("Write a note");
    await field.fill("Still editing");
    await field.blur();
    await list.evaluate((view) => { view.scrollTop = 0; });
    await last.waitFor({ state: "detached" });
    tasks[3].status = "completed";
    write(2);
    await list.getByText("1 of 64 done").waitFor();
    await scrollToEnd();
    assert.equal(await field.inputValue(), "Still editing");
    assert.ok(await rows.count() < 100, "scrolling kept earlier tasks mounted");
    console.log("  Long Todo Tree: live refresh and offscreen draft passed");
  } finally {
    await page.close();
  }
}
