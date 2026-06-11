import * as path from 'path';
import * as vscode from 'vscode';
import { ChangedFile, Commit, getDiffFiles } from './git';
import { makeUri } from './contentProvider';
import { OverviewDecorationProvider } from './overviewDecorations';

type Node = DirNode | CompareFileNode | InfoNode;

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

class DirNode extends vscode.TreeItem {
  constructor(public readonly entry: DirEntry, public readonly state: CompareState) {
    super(entry.name, vscode.TreeItemCollapsibleState.Expanded);
    this.iconPath = vscode.ThemeIcon.Folder;
  }
}

class CompareFileNode extends vscode.TreeItem {
  constructor(public readonly file: ChangedFile, public readonly state: CompareState) {
    super(path.basename(file.path), vscode.TreeItemCollapsibleState.None);
    this.iconPath = vscode.ThemeIcon.File;
    this.resourceUri = vscode.Uri.file(path.join(state.repoRoot, file.path));
    this.description = statLabel(file);
    this.tooltip = `${file.path}  (+${file.additions ?? 0} / -${file.deletions ?? 0})`;
    this.command = {
      command: 'gitviewer.openCompareFile',
      title: 'Open Change',
      arguments: [file],
    };
  }
}

class InfoNode extends vscode.TreeItem {
  constructor(message: string, icon = 'info') {
    super(message, vscode.TreeItemCollapsibleState.None);
    this.iconPath = new vscode.ThemeIcon(icon);
  }
}

function statLabel(f: ChangedFile): string {
  if (f.additions === undefined && f.deletions === undefined) {
    return 'bin';
  }
  const parts: string[] = [];
  if ((f.additions ?? 0) > 0) {
    parts.push(`+${f.additions}`);
  }
  if ((f.deletions ?? 0) > 0) {
    parts.push(`-${f.deletions}`);
  }
  return parts.join(' ');
}

interface CompareState {
  repoRoot: string;
  from: Commit;
  to: Commit;
}

export class CompareProvider implements vscode.TreeDataProvider<Node> {
  private readonly _onDidChange = new vscode.EventEmitter<Node | undefined>();
  readonly onDidChangeTreeData = this._onDidChange.event;

  private state: CompareState | undefined;

  constructor(private readonly decorations: OverviewDecorationProvider) {}

  /** Show the diff between two commits in this view. */
  async show(repoRoot: string, from: Commit, to: Commit): Promise<void> {
    this.state = { repoRoot, from, to };
    this._onDidChange.fire(undefined);
    await vscode.commands.executeCommand('gitviewer.compare.focus');
  }

  clear(): void {
    this.state = undefined;
    this.decorations.setEntries('', [], (p) => p);
    this._onDidChange.fire(undefined);
  }

  refresh(): void {
    this._onDidChange.fire(undefined);
  }

  getState(): CompareState | undefined {
    return this.state;
  }

  getTreeItem(element: Node): vscode.TreeItem {
    return element;
  }

  async getChildren(element?: Node): Promise<Node[]> {
    if (!this.state) {
      return [];
    }
    const { repoRoot, from, to } = this.state;

    if (!element) {
      let files: ChangedFile[];
      try {
        files = await getDiffFiles(repoRoot, from.hash, to.hash);
      } catch (err) {
        return [new InfoNode(`git diff failed: ${(err as Error).message}`, 'error')];
      }
      const header = new InfoNode(
        `${from.shortHash} → ${to.shortHash}  (${files.length} file(s))`,
        'git-compare',
      );
      header.tooltip =
        `From ${from.hash}\n  ${from.subject}\n\nTo ${to.hash}\n  ${to.subject}`;
      if (files.length === 0) {
        return [header, new InfoNode('No differences between these commits.')];
      }
      this.decorations.setEntries(repoRoot, files, (p) => path.join(repoRoot, p));
      return [header, ...this.entryChildren(buildTree(files))];
    }
    if (element instanceof DirNode) {
      return this.entryChildren(element.entry);
    }
    return [];
  }

  private entryChildren(entry: DirEntry): Node[] {
    const dirs = [...entry.dirs.values()].sort((a, b) => a.name.localeCompare(b.name));
    const files = [...entry.files].sort((a, b) => a.path.localeCompare(b.path));
    return [
      ...dirs.map((d) => new DirNode(d, this.state!)),
      ...files.map((f) => new CompareFileNode(f, this.state!)),
    ];
  }
}

/** Open a diff for one file across the two compared commits. */
export async function openCompareFile(state: CompareState, file: ChangedFile): Promise<void> {
  const { repoRoot, from, to } = state;
  const beforePath = file.oldPath ?? file.path;
  const left = makeUri(
    repoRoot,
    file.status === 'A' ? '' : from.hash,
    beforePath,
    `${beforePath} @ ${from.shortHash}`,
  );
  const right = makeUri(
    repoRoot,
    file.status === 'D' ? '' : to.hash,
    file.path,
    `${file.path} @ ${to.shortHash}`,
  );
  await vscode.commands.executeCommand(
    'vscode.diff',
    left,
    right,
    `${path.basename(file.path)} (${from.shortHash} ↔ ${to.shortHash})`,
  );
}
