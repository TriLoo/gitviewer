import * as path from 'path';
import * as vscode from 'vscode';
import { ChangedFile, Commit, getCommitFilesWithStats, getLog, getParent } from './git';
import { makeUri } from './contentProvider';

type Node = CommitNode | FileNode | MessageNode;

export type CommitMark = 'base' | 'target' | undefined;

export class CommitNode extends vscode.TreeItem {
  constructor(
    public readonly commit: Commit,
    public readonly repoRoot: string,
    mark: CommitMark = undefined,
    compareMode = false,
  ) {
    super(
      commit.subject,
      compareMode
        ? vscode.TreeItemCollapsibleState.None
        : vscode.TreeItemCollapsibleState.Collapsed,
    );
    this.description = `${commit.shortHash} · ${commit.author} · ${commit.relativeDate}`;
    this.tooltip = `${commit.hash}\n${commit.author} <${commit.date}>\n\n${commit.subject}`;
    this.contextValue = 'gitviewer.commit';
    if (mark === 'base') {
      this.iconPath = new vscode.ThemeIcon(
        'arrow-right',
        new vscode.ThemeColor('charts.blue'),
      );
      this.description = `◀ base · ${this.description}`;
    } else if (mark === 'target') {
      this.iconPath = new vscode.ThemeIcon(
        'check',
        new vscode.ThemeColor('charts.green'),
      );
      this.description = `▶ target · ${this.description}`;
    } else {
      this.iconPath = new vscode.ThemeIcon('git-commit');
    }
    if (compareMode) {
      this.command = {
        command: 'gitviewer.pickCompareCommit',
        title: 'Pick for Compare',
        arguments: [this],
      };
    }
  }
}

export class FileNode extends vscode.TreeItem {
  constructor(
    public readonly file: ChangedFile,
    public readonly repoRoot: string,
    public readonly hash: string,
  ) {
    super(path.basename(file.path), vscode.TreeItemCollapsibleState.None);
    this.description = describeFile(file);
    this.resourceUri = vscode.Uri.file(path.join(repoRoot, file.path));
    this.iconPath = statusIcon(file.status);
    this.contextValue = 'gitviewer.file';
    this.tooltip = `${file.path}  (+${file.additions ?? 0} / -${file.deletions ?? 0})`;
    this.command = {
      command: 'gitviewer.openChange',
      title: 'Open Change',
      arguments: [repoRoot, hash, file],
    };
  }
}

function describeFile(file: ChangedFile): string {
  const dir = path.dirname(file.path);
  const loc = dir === '.' ? '' : dir + '/';
  const stats: string[] = [];
  if (file.additions === undefined && file.deletions === undefined) {
    stats.push('bin');
  } else {
    if ((file.additions ?? 0) > 0) {
      stats.push(`+${file.additions}`);
    }
    if ((file.deletions ?? 0) > 0) {
      stats.push(`-${file.deletions}`);
    }
  }
  return stats.length ? `${loc}  ${stats.join(' ')}` : loc;
}

class MessageNode extends vscode.TreeItem {
  constructor(message: string) {
    super(message, vscode.TreeItemCollapsibleState.None);
    this.iconPath = new vscode.ThemeIcon('info');
  }
}

function statusIcon(status: string): vscode.ThemeIcon {
  switch (status) {
    case 'A':
      return new vscode.ThemeIcon('diff-added');
    case 'D':
      return new vscode.ThemeIcon('diff-removed');
    case 'R':
      return new vscode.ThemeIcon('diff-renamed');
    default:
      return new vscode.ThemeIcon('diff-modified');
  }
}

export class CommitsProvider implements vscode.TreeDataProvider<Node> {
  private readonly _onDidChange = new vscode.EventEmitter<Node | undefined>();
  readonly onDidChangeTreeData = this._onDidChange.event;

  private repoRoot: string | undefined;
  private baseHash: string | undefined;
  private targetHash: string | undefined;
  private compareMode = false;

  setRepository(repoRoot: string | undefined): void {
    this.repoRoot = repoRoot;
    this.refresh();
  }

  setCompareMode(on: boolean): void {
    this.compareMode = on;
    this.refresh();
  }

  isCompareMode(): boolean {
    return this.compareMode;
  }

  setMarks(baseHash: string | undefined, targetHash: string | undefined): void {
    this.baseHash = baseHash;
    this.targetHash = targetHash;
    this.refresh();
  }

  getRepository(): string | undefined {
    return this.repoRoot;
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
      try {
        const commits = await getLog(this.repoRoot);
        if (commits.length === 0) {
          return [new MessageNode('No commits in this repository.')];
        }
        return commits.map((c) => {
          const mark: CommitMark =
            c.hash === this.baseHash ? 'base' : c.hash === this.targetHash ? 'target' : undefined;
          return new CommitNode(c, this.repoRoot!, mark, this.compareMode);
        });
      } catch (err) {
        return [new MessageNode(`git log failed: ${(err as Error).message}`)];
      }
    }
    if (element instanceof CommitNode) {
      const files = await getCommitFilesWithStats(element.repoRoot, element.commit.hash);
      if (files.length === 0) {
        return [new MessageNode('No file changes (merge or empty commit).')];
      }
      return files.map((f) => new FileNode(f, element.repoRoot, element.commit.hash));
    }
    return [];
  }
}

/**
 * Open a diff of one file as changed by a single commit: parent vs commit.
 */
export async function openCommitChange(
  repoRoot: string,
  hash: string,
  file: ChangedFile,
): Promise<void> {
  const parent = await getParent(repoRoot, hash);
  // For renames the "before" side lives at the old path under the parent.
  const beforePath = file.oldPath ?? file.path;
  const left = makeUri(
    repoRoot,
    file.status === 'A' ? '' : parent ?? '',
    beforePath,
    `${beforePath} @ ${parent ? parent.slice(0, 7) : 'none'}`,
  );
  const right = makeUri(
    repoRoot,
    file.status === 'D' ? '' : hash,
    file.path,
    `${file.path} @ ${hash.slice(0, 7)}`,
  );
  const title = `${path.basename(file.path)} (${hash.slice(0, 7)})`;
  await vscode.commands.executeCommand('vscode.diff', left, right, title);
}
