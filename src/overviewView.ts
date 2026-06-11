import * as path from 'path';
import * as vscode from 'vscode';
import {
  ChangedFile,
  Commit,
  getCommitFilesWithStats,
  getHeadCommit,
  getWorkingChanges,
  isClean,
} from './git';
import { openWorkingChange } from './diffHelpers';
import { OverviewDecorationProvider } from './overviewDecorations';

type Node = DirNode | OverviewFileNode | InfoNode;

/** Internal tree built from flat file paths. */
interface DirEntry {
  name: string;
  dirs: Map<string, DirEntry>;
  files: ChangedFile[];
}

function buildTree(files: ChangedFile[]): DirEntry {
  const root: DirEntry = { name: '', dirs: new Map(), files: [] };
  for (const f of files) {
    const parts = f.path.split('/');
    let cur = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const seg = parts[i];
      let next = cur.dirs.get(seg);
      if (!next) {
        next = { name: seg, dirs: new Map(), files: [] };
        cur.dirs.set(seg, next);
      }
      cur = next;
    }
    cur.files.push(f);
  }
  return root;
}

export class DirNode extends vscode.TreeItem {
  constructor(public readonly entry: DirEntry, public readonly mode: Mode, public readonly ctx: ViewContext) {
    super(entry.name, vscode.TreeItemCollapsibleState.Expanded);
    this.iconPath = vscode.ThemeIcon.Folder;
    this.contextValue = 'gitviewer.overviewDir';
  }
}

export class OverviewFileNode extends vscode.TreeItem {
  constructor(public readonly file: ChangedFile, public readonly mode: Mode, public readonly ctx: ViewContext) {
    super(path.basename(file.path), vscode.TreeItemCollapsibleState.None);
    this.iconPath = vscode.ThemeIcon.File;
    this.resourceUri = vscode.Uri.file(path.join(ctx.repoRoot, file.path));
    this.contextValue = 'gitviewer.overviewFile';
    this.description = statLabel(file);
    this.tooltip = `${statusWord(file.status)} ${file.path}${statTooltip(file)}`;
    if (mode === 'commit') {
      this.command = {
        command: 'gitviewer.openChange',
        title: 'Open Change',
        arguments: [ctx.repoRoot, ctx.hash, file],
      };
    } else {
      this.command = {
        command: 'gitviewer.openWorkingChange',
        title: 'Open Change',
        arguments: [ctx.repoRoot, file],
      };
    }
  }
}

class InfoNode extends vscode.TreeItem {
  constructor(message: string, icon = 'info') {
    super(message, vscode.TreeItemCollapsibleState.None);
    this.iconPath = new vscode.ThemeIcon(icon);
  }
}

type Mode = 'commit' | 'working';
interface ViewContext {
  repoRoot: string;
  hash: string; // HEAD commit hash, used for diff base in commit mode
}

function statLabel(f: ChangedFile): string {
  const parts: string[] = [];
  if (f.additions !== undefined && f.additions > 0) {
    parts.push(`+${f.additions}`);
  }
  if (f.deletions !== undefined && f.deletions > 0) {
    parts.push(`-${f.deletions}`);
  }
  if (parts.length === 0 && (f.additions === undefined || f.deletions === undefined)) {
    return 'bin';
  }
  return parts.join(' ');
}

function statTooltip(f: ChangedFile): string {
  if (f.additions === undefined && f.deletions === undefined) {
    return ' (binary)';
  }
  return `  (+${f.additions ?? 0} / -${f.deletions ?? 0})`;
}

function statusWord(status: string): string {
  switch (status) {
    case 'A':
      return 'Added';
    case 'D':
      return 'Deleted';
    case 'R':
      return 'Renamed';
    case 'M':
      return 'Modified';
    default:
      return 'Changed';
  }
}

export class OverviewProvider implements vscode.TreeDataProvider<Node> {
  private readonly _onDidChange = new vscode.EventEmitter<Node | undefined>();
  readonly onDidChangeTreeData = this._onDidChange.event;

  private repoRoot: string | undefined;

  constructor(private readonly decorations: OverviewDecorationProvider) {}

  setRepository(repoRoot: string | undefined): void {
    this.repoRoot = repoRoot;
    this.refresh();
  }

  refresh(): void {
    this._onDidChange.fire(undefined);
  }

  getTreeItem(element: Node): vscode.TreeItem {
    return element;
  }

  async getChildren(element?: Node): Promise<Node[]> {
    if (!this.repoRoot) {
      return [];
    }

    if (!element) {
      return this.rootChildren();
    }
    if (element instanceof DirNode) {
      return this.entryChildren(element.entry, element.mode, element.ctx);
    }
    return [];
  }

  private async rootChildren(): Promise<Node[]> {
    const repoRoot = this.repoRoot!;
    let clean: boolean;
    try {
      clean = await isClean(repoRoot);
    } catch (err) {
      return [new InfoNode(`git status failed: ${(err as Error).message}`, 'error')];
    }

    if (clean) {
      const head = await getHeadCommit(repoRoot);
      if (!head) {
        return [new InfoNode('No commits in this repository.')];
      }
      const files = await getCommitFilesWithStats(repoRoot, head.hash);
      this.decorations.setEntries(repoRoot, files, (p) => path.join(repoRoot, p));
      const header = new InfoNode(
        `Last commit ${head.shortHash}: ${head.subject}`,
        'git-commit',
      );
      header.tooltip = `${head.hash}\n${head.author} · ${head.relativeDate}`;
      const ctx: ViewContext = { repoRoot, hash: head.hash };
      return [header, ...this.entryChildren(buildTree(files), 'commit', ctx)];
    }

    // Dirty working tree.
    const files = await getWorkingChanges(repoRoot);
    if (files.length === 0) {
      return [new InfoNode('No changes.')];
    }
    this.decorations.setEntries(repoRoot, files, (p) => path.join(repoRoot, p));
    const header = new InfoNode(`Uncommitted changes (${files.length} file(s))`, 'git-compare');
    const ctx: ViewContext = { repoRoot, hash: 'HEAD' };
    return [header, ...this.entryChildren(buildTree(files), 'working', ctx)];
  }

  private entryChildren(entry: DirEntry, mode: Mode, ctx: ViewContext): Node[] {
    const dirs = [...entry.dirs.values()].sort((a, b) => a.name.localeCompare(b.name));
    const files = [...entry.files].sort((a, b) => a.path.localeCompare(b.path));
    return [
      ...dirs.map((d) => new DirNode(d, mode, ctx)),
      ...files.map((f) => new OverviewFileNode(f, mode, ctx)),
    ];
  }
}
