import assert from "node:assert/strict";
import { test } from "node:test";
import { buildIndex, workspaceTitle, type RawWorkspace } from "../shared/workspaces";

const inProject: RawWorkspace = { id: "main", projectId: "p1", projectDisplayName: "api", projectRootPath: "/code/api/", workspaceDirectory: "/code/api", workspaceKind: "local_checkout", name: "api", gitRuntime: { currentBranch: "main" } };
const projectless: RawWorkspace = { id: "wks_1", projectId: null, projectDisplayName: null, projectRootPath: null, workspaceDirectory: "/home/.paseo/workspaces/wks_1", workspaceKind: "directory", name: "wks_1", title: "Review scans" };

test("a workspace without a project keeps its place in the index", () => {
  const index = buildIndex([projectless, inProject]);
  assert.deepEqual(index.projects.map((p) => [p.name, p.root, p.workspaces.map((w) => w.id)]), [["api", "/code/api", ["main"]]]);
  assert.deepEqual(index.projectless.map((w) => w.id), ["wks_1"]);
  const found = index.find("/home/.paseo/workspaces/wks_1/out");
  assert.deepEqual([found.workspace?.id, found.workspace?.isMain, found.project], ["wks_1", false, null]);
  assert.equal(workspaceTitle(found.workspace!), "Review scans");
});

test("a directory finds its project", () => {
  const index = buildIndex([projectless, inProject]);
  const found = index.find("/code/api/src");
  assert.deepEqual([found.workspace?.isMain, found.project?.id], [true, "p1"]);
  assert.equal(workspaceTitle(found.workspace!), "api · main");
  assert.deepEqual(index.find("/elsewhere"), { workspace: null, project: null });
});
