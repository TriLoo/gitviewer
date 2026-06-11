import * as path from 'path';
import * as vscode from 'vscode';
import {
  ChangedFile,
  Commit,
  discoverRepositories,
  getDiffFiles,
} from './git';
import { GitContentProvider, SCHEME, makeUri } from './contentProvider';
import { CommitNode, CommitsProvider, openCommitChange } from './commitsView';
import { FileHistoryProvider, openFileChangeAtCommit } from './fileHistoryView';
import { OverviewProvider } from './overviewView';
import { OverviewDecorationProvider } from './overviewDecorations';
import { openWorkingChange } from './diffHelpers';

let markedCommit: { repoRoot: string; commit: Commit } | undefined;

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const commitsProvider = new CommitsProvider();
  const fileHistoryProvider = new FileHistoryProvider();
  const overviewDecorations = new OverviewDecorationProvider();
  const overviewProvider = new OverviewProvider(overviewDecorations);

  context.subscriptions.push(
    vscode.workspace.registerTextDocumentContentProvider(SCHEME, new GitContentProvider()),
    vscode.window.registerFileDecorationProvider(overviewDecorations),
    vscode.window.registerTreeDataProvider('gitviewer.overview', overviewProvider),
    vscode.window.registerTreeDataProvider('gitviewer.commits', commitsProvider),
    vscode.window.registerTreeDataProvider('gitviewer.fileHistory', fileHistoryProvider),
  );

  // Pick an initial repository and react to workspace changes.
  await pickInitialRepository(commitsProvider, overviewProvider);
  context.subscriptions.push(
    vscode.workspace.onDidChangeWorkspaceFolders(() =>
      pickInitialRepository(commitsProvider, overviewProvider),
    ),
  );

  // File History follows the active editor.
  const syncFileHistory = (editor: vscode.TextEditor | undefined) => {
    void fileHistoryProvider.setFile(editor?.document.uri.fsPath);
  };
  syncFileHistory(vscode.window.activeTextEditor);
  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor(syncFileHistory),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('gitviewer.refresh', () => {
      overviewProvider.refresh();
      commitsProvider.refresh();
      fileHistoryProvider.refresh();
    }),

    vscode.commands.registerCommand('gitviewer.selectRepository', () =>
      selectRepository(commitsProvider, overviewProvider),
    ),

    vscode.commands.registerCommand(
      'gitviewer.openChange',
      (repoRoot: string, hash: string, file: ChangedFile) =>
        openCommitChange(repoRoot, hash, file),
    ),

    vscode.commands.registerCommand(
      'gitviewer.openWorkingChange',
      (repoRoot: string, file: ChangedFile) => openWorkingChange(repoRoot, file),
    ),

    vscode.commands.registerCommand(
      'gitviewer.openFileChangeAtCommit',
      (repoRoot: string, hash: string, repoRelPath: string) =>
        openFileChangeAtCommit(repoRoot, hash, repoRelPath),
    ),

    vscode.commands.registerCommand('gitviewer.markCommitForComparison', (node: CommitNode) => {
      markedCommit = { repoRoot: node.repoRoot, commit: node.commit };
      void vscode.commands.executeCommand('setContext', 'gitviewer.hasMarkedCommit', true);
      commitsProvider.setMarkedHash(node.commit.hash);
      vscode.window.setStatusBarMessage(
        `Git Viewer: ${node.commit.shortHash} marked — right-click another commit › Compare`,
        5000,
      );
    }),

    vscode.commands.registerCommand('gitviewer.clearComparisonMark', () => {
      markedCommit = undefined;
      void vscode.commands.executeCommand('setContext', 'gitviewer.hasMarkedCommit', false);
      commitsProvider.setMarkedHash(undefined);
    }),

    vscode.commands.registerCommand('gitviewer.compareWithMarkedCommit', (node: CommitNode) => {
      if (!markedCommit) {
        vscode.window.showWarningMessage('No commit selected for comparison yet.');
        return;
      }
      if (markedCommit.repoRoot !== node.repoRoot) {
        vscode.window.showWarningMessage('The two commits belong to different repositories.');
        return;
      }
      return compareCommits(markedCommit.commit, node.commit, node.repoRoot);
    }),
  );
}

export function deactivate(): void {
  // no-op
}

async function pickInitialRepository(
  commits: CommitsProvider,
  overview: OverviewProvider,
): Promise<void> {
  const repos = await discoverRepositories();
  if (commits.getRepository() && repos.includes(commits.getRepository()!)) {
    return; // keep current selection if still valid
  }
  commits.setRepository(repos[0]);
  overview.setRepository(repos[0]);
}

async function selectRepository(
  commits: CommitsProvider,
  overview: OverviewProvider,
): Promise<void> {
  const repos = await discoverRepositories();
  if (repos.length === 0) {
    vscode.window.showInformationMessage('No git repositories found in the workspace.');
    return;
  }
  const picked = await vscode.window.showQuickPick(
    repos.map((r) => ({ label: path.basename(r), description: r, repo: r })),
    { placeHolder: 'Select a repository to browse' },
  );
  if (picked) {
    commits.setRepository(picked.repo);
    overview.setRepository(picked.repo);
  }
}

/**
 * Compare two arbitrary commits. Lists changed files in a QuickPick; selecting
 * one opens a diff of that file between the two commits (from:file vs to:file).
 */
async function compareCommits(from: Commit, to: Commit, repoRoot: string): Promise<void> {
  let files: ChangedFile[];
  try {
    files = await getDiffFiles(repoRoot, from.hash, to.hash);
  } catch (err) {
    vscode.window.showErrorMessage(`git diff failed: ${(err as Error).message}`);
    return;
  }
  if (files.length === 0) {
    vscode.window.showInformationMessage(
      `No differences between ${from.shortHash} and ${to.shortHash}.`,
    );
    return;
  }

  const picked = await vscode.window.showQuickPick(
    files.map((f) => ({
      label: `${statusGlyph(f.status)} ${path.basename(f.path)}`,
      description: f.path,
      file: f,
    })),
    {
      placeHolder: `${files.length} changed file(s): ${from.shortHash} → ${to.shortHash} — pick one to diff`,
      matchOnDescription: true,
    },
  );
  if (!picked) {
    return;
  }

  const f = picked.file;
  const beforePath = f.oldPath ?? f.path;
  const left = makeUri(
    repoRoot,
    f.status === 'A' ? '' : from.hash,
    beforePath,
    `${beforePath} @ ${from.shortHash}`,
  );
  const right = makeUri(
    repoRoot,
    f.status === 'D' ? '' : to.hash,
    f.path,
    `${f.path} @ ${to.shortHash}`,
  );
  await vscode.commands.executeCommand(
    'vscode.diff',
    left,
    right,
    `${path.basename(f.path)} (${from.shortHash} ↔ ${to.shortHash})`,
  );
}

function statusGlyph(status: string): string {
  switch (status) {
    case 'A':
      return '[+]';
    case 'D':
      return '[-]';
    case 'R':
      return '[R]';
    default:
      return '[M]';
  }
}
