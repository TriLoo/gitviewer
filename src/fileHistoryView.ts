import * as path from 'path';
import * as vscode from 'vscode';
import { Commit, getLog, getParent, repoRootForFile } from './git';
import { makeUri } from './contentProvider';

type Node = FileCommitNode | MessageNode;

export class FileCommitNode extends vscode.TreeItem {
  constructor(
    public readonly commit: Commit,
    public readonly repoRoot: string,
    public readonly repoRelPath: string,
  ) {
    super(commit.subject, vscode.TreeItemCollapsibleState.None);
    this.description = `${commit.shortHash} · ${commit.relativeDate}`;
    this.tooltip = `${commit.hash}\n${commit.author} <${commit.date}>\n\n${commit.subject}`;
    this.iconPath = new vscode.ThemeIcon('git-commit');
    this.contextValue = 'gitviewer.fileCommit';
    // Clicking shows what THIS commit did to THIS file: parent:file vs commit:file.
    this.command = {
      command: 'gitviewer.openFileChangeAtCommit',
      title: 'Open File Change',
      arguments: [repoRoot, commit.hash, repoRelPath],
    };
  }
}

class MessageNode extends vscode.TreeItem {
  constructor(message: string) {
    super(message, vscode.TreeItemCollapsibleState.None);
    this.iconPath = new vscode.ThemeIcon('info');
  }
}

export class FileHistoryProvider implements vscode.TreeDataProvider<Node> {
  private readonly _onDidChange = new vscode.EventEmitter<Node | undefined>();
  readonly onDidChangeTreeData = this._onDidChange.event;

  private repoRoot: string | undefined;
  private repoRelPath: string | undefined;
  private absPath: string | undefined;

  async setFile(filePath: string | undefined): Promise<void> {
    if (!filePath) {
      this.repoRoot = undefined;
      this.repoRelPath = undefined;
      this.absPath = undefined;
      this.refresh();
      return;
    }
    const root = await repoRootForFile(filePath);
    if (!root) {
      this.repoRoot = undefined;
      this.repoRelPath = undefined;
      this.absPath = undefined;
      this.refresh();
      return;
    }
    this.repoRoot = root;
    this.absPath = filePath;
    this.repoRelPath = path.relative(root, filePath).split(path.sep).join('/');
    this.refresh();
  }

  refresh(): void {
    this._onDidChange.fire(undefined);
  }

  hasFile(): boolean {
    return this.repoRoot !== undefined && this.repoRelPath !== undefined;
  }

  getTreeItem(element: Node): vscode.TreeItem {
    return element;
  }

  async getChildren(element?: Node): Promise<Node[]> {
    if (element) {
      return [];
    }
    if (!this.repoRoot || !this.repoRelPath) {
      return [];
    }
    try {
      const commits = await getLog(this.repoRoot, 200, this.repoRelPath);
      if (commits.length === 0) {
        return [new MessageNode('No history for this file.')];
      }
      return commits.map((c) => new FileCommitNode(c, this.repoRoot!, this.repoRelPath!));
    } catch (err) {
      return [new MessageNode(`git log failed: ${(err as Error).message}`)];
    }
  }
}

/**
 * Diff one file across a single commit: parent:path vs commit:path.
 */
export async function openFileChangeAtCommit(
  repoRoot: string,
  hash: string,
  repoRelPath: string,
): Promise<void> {
  const parent = await getParent(repoRoot, hash);
  const left = makeUri(
    repoRoot,
    parent ?? '',
    repoRelPath,
    `${repoRelPath} @ ${parent ? parent.slice(0, 7) : 'none'}`,
  );
  const right = makeUri(repoRoot, hash, repoRelPath, `${repoRelPath} @ ${hash.slice(0, 7)}`);
  const title = `${path.basename(repoRelPath)} (${hash.slice(0, 7)})`;
  await vscode.commands.executeCommand('vscode.diff', left, right, title);
}
