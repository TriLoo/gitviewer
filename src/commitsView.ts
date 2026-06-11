import * as path from 'path';
import * as vscode from 'vscode';
import { ChangedFile, Commit, getCommitFiles, getLog, getParent } from './git';
import { makeUri } from './contentProvider';

type Node = CommitNode | FileNode | MessageNode;

export class CommitNode extends vscode.TreeItem {
  constructor(public readonly commit: Commit, public readonly repoRoot: string, isMarked = false) {
    super(commit.subject, vscode.TreeItemCollapsibleState.Collapsed);
    this.description = `${commit.shortHash} · ${commit.author} · ${commit.relativeDate}`;
    this.tooltip = `${commit.hash}\n${commit.author} <${commit.date}>\n\n${commit.subject}`;
    this.iconPath = new vscode.ThemeIcon(isMarked ? 'check' : 'git-commit');
    this.contextValue = 'gitviewer.commit';
    if (isMarked) {
      this.description = `✓ compare base · ${this.description}`;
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
    this.description = file.path;
    this.resourceUri = vscode.Uri.file(path.join(repoRoot, file.path));
    this.iconPath = statusIcon(file.status);
    this.contextValue = 'gitviewer.file';
    this.command = {
      command: 'gitviewer.openChange',
      title: 'Open Change',
      arguments: [repoRoot, hash, file],
    };
  }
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
  private markedHash: string | undefined;

  setRepository(repoRoot: string | undefined): void {
    this.repoRoot = repoRoot;
    this.refresh();
  }

  setMarkedHash(hash: string | undefined): void {
    this.markedHash = hash;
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
        return commits.map((c) => new CommitNode(c, this.repoRoot!, c.hash === this.markedHash));
      } catch (err) {
        return [new MessageNode(`git log failed: ${(err as Error).message}`)];
      }
    }
    if (element instanceof CommitNode) {
      const files = await getCommitFiles(element.repoRoot, element.commit.hash);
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
