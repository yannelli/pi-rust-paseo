// Paseo workspaces grouped by project. A workspace can belong to no project; Paseo then sends its
// project fields as null.
export type WorkspaceKind = "worktree" | "checkout" | "directory";

export interface WorkspaceInfo {
  id: string;
  projectId: string | null;
  projectName: string | null;
  directory: string;
  /** The workspace title, else its branch, else its name. */
  label: string;
  branch: string | null;
  kind: WorkspaceKind;
  /** The project's own checkout, not a worktree of it. */
  isMain: boolean;
  dirty: boolean;
  pr: { number: number | null; title: string; url: string; state: string } | null;
}

export interface ProjectInfo {
  id: string;
  name: string;
  root: string;
  workspaces: WorkspaceInfo[];
}

export interface WorkspaceLookup {
  projects: ProjectInfo[];
  workspaces: WorkspaceInfo[];
  /** Workspaces that belong to no project. */
  projectless: WorkspaceInfo[];
  /** The workspace whose directory holds `dir`, preferring the deepest match. */
  find(dir: string | null | undefined): { workspace: WorkspaceInfo | null; project: ProjectInfo | null };
}

export interface RawWorkspace {
  id: string;
  projectId: string | null;
  projectDisplayName: string | null;
  projectCustomName?: string | null;
  projectRootPath: string | null;
  workspaceDirectory?: string;
  workspaceKind?: string;
  name: string;
  title?: string | null;
  internal?: boolean;
  archivingAt?: string | null;
  gitRuntime?: { currentBranch?: string | null; isPaseoOwnedWorktree?: boolean; isDirty?: boolean | null } | null;
  githubRuntime?: { pullRequest?: { number?: number; title: string; url: string; state: string } | null } | null;
}

function trimSlash(dir: string): string {
  return dir.length > 1 ? dir.replace(/[\\/]+$/, "") : dir;
}

function within(dir: string, parent: string): boolean {
  return parent !== "" && (dir === parent || dir.startsWith(`${parent}/`) || dir.startsWith(`${parent}\\`));
}

export function toWorkspace(raw: RawWorkspace): WorkspaceInfo {
  const root = trimSlash(raw.projectRootPath ?? "");
  const directory = trimSlash(raw.workspaceDirectory ?? root);
  const kind: WorkspaceKind = raw.workspaceKind === "worktree" ? "worktree" : raw.workspaceKind === "directory" ? "directory" : "checkout";
  const branch = raw.gitRuntime?.currentBranch ?? null;
  const pr = raw.githubRuntime?.pullRequest;
  return {
    id: raw.id,
    projectId: raw.projectId,
    projectName: raw.projectCustomName || raw.projectDisplayName,
    directory,
    label: raw.title || branch || raw.name,
    branch,
    kind,
    isMain: raw.projectId !== null && kind !== "worktree" && directory === root,
    dirty: Boolean(raw.gitRuntime?.isDirty),
    pr: pr ? { number: pr.number ?? null, title: pr.title, url: pr.url, state: pr.state } : null,
  };
}

/** `Project · branch`, or only the label of a workspace without a project. */
export function workspaceTitle({ projectName, label }: Pick<WorkspaceInfo, "projectName" | "label">): string {
  return projectName && label !== projectName ? `${projectName} · ${label}` : label;
}

export function buildIndex(raw: RawWorkspace[]): WorkspaceLookup {
  const byProject = new Map<string, ProjectInfo>();
  const workspaces: WorkspaceInfo[] = [];
  const projectless: WorkspaceInfo[] = [];
  for (const entry of raw) {
    if (entry.internal || entry.archivingAt) continue;
    const workspace = toWorkspace(entry);
    workspaces.push(workspace);
    if (workspace.projectId === null) {
      projectless.push(workspace);
      continue;
    }
    const project = byProject.get(workspace.projectId) ?? {
      id: workspace.projectId,
      name: workspace.projectName ?? workspace.label,
      root: trimSlash(entry.projectRootPath ?? workspace.directory),
      workspaces: [],
    };
    project.workspaces.push(workspace);
    byProject.set(workspace.projectId, project);
  }
  const projects = [...byProject.values()].sort((a, b) => a.name.localeCompare(b.name));
  for (const project of projects) {
    project.workspaces.sort((a, b) => Number(b.isMain) - Number(a.isMain) || a.label.localeCompare(b.label));
  }
  projectless.sort((a, b) => a.label.localeCompare(b.label));
  const find = (dir: string | null | undefined) => {
    if (!dir) return { workspace: null, project: null };
    const target = trimSlash(dir);
    let best: WorkspaceInfo | null = null;
    for (const workspace of workspaces) {
      if (within(target, workspace.directory) && (!best || workspace.directory.length > best.directory.length)) best = workspace;
    }
    if (best) return { workspace: best, project: best.projectId === null ? null : (byProject.get(best.projectId) ?? null) };
    return { workspace: null, project: projects.find((p) => within(target, p.root)) ?? null };
  };
  return { projects, workspaces, projectless, find };
}
