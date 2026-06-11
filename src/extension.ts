import * as path from 'path';
import * as vscode from 'vscode';
import { ChangedFile, Commit, discoverRepositories } from './git';
import { GitContentProvider, SCHEME } from './contentProvider';
import { CommitNode, CommitsProvider, openCommitChange } from './commitsView';
import { FileHistoryProvider, openFileChangeAtCommit } from './fileHistoryView';
import { OverviewProvider } from './overviewView';
import { OverviewDecorationProvider } from './overviewDecorations';
import { CompareProvider, openCompareFile } from './compareView';
import { openWorkingChange } from './diffHelpers';

let markedCommit: { repoRoot: string; commit: Commit } | undefined;

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const commitsProvider = new CommitsProvider();
  const fileHistoryProvider = new FileHistoryProvider();
  const overviewDecorations = new OverviewDecorationProvider();
  const overviewProvider = new OverviewProvider(overviewDecorations);
  const compareDecorations = new OverviewDecorationProvider();
  const compareProvider = new CompareProvider(compareDecorations);

  context.subscriptions.push(
    vscode.workspace.registerTextDocumentContentProvider(SCHEME, new GitContentProvider()),
    vscode.window.registerFileDecorationProvider(overviewDecorations),
    vscode.window.registerFileDecorationProvider(compareDecorations),
    vscode.window.registerTreeDataProvider('gitviewer.overview', overviewProvider),
    vscode.window.registerTreeDataProvider('gitviewer.commits', commitsProvider),
    vscode.window.registerTreeDataProvider('gitviewer.compare', compareProvider),
    vscode.window.registerTreeDataProvider('gitviewer.fileHistory', fileHistoryProvider),
  );

  // Pick an initial repository and react to workspace changes.
  await pickInitialRepository(commitsProvider, overviewProvider);
  context.subscriptions.push(
    vscode.workspace.onDidChangeWorkspaceFolders(() =>
      pickInitialRepository(commitsProvider, overviewProvider),
    ),
  );

  // File History follows the active editor, but only real on-disk files.
  // Opening a diff or focusing a side-bar view makes the active editor either a
  // virtual document (our gitviewer:// URIs) or undefined; in those cases we
  // keep showing the last real file's history instead of clearing it.
  const syncFromEditor = (editor: vscode.TextEditor | undefined) => {
    if (!editor || editor.document.uri.scheme !== 'file') {
      return; // keep previous file history
    }
    void fileHistoryProvider.setFile(editor.document.uri.fsPath);
  };
  // Initial fill: prefer the active editor, else any visible real-file editor.
  const initialEditor =
    vscode.window.activeTextEditor ??
    vscode.window.visibleTextEditors.find((e) => e.document.uri.scheme === 'file');
  syncFromEditor(initialEditor);
  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor(syncFromEditor),
    vscode.window.onDidChangeVisibleTextEditors((editors) => {
      // Covers the case where no editor is "active" yet on startup/reload.
      if (!fileHistoryProvider.hasFile()) {
        syncFromEditor(editors.find((e) => e.document.uri.scheme === 'file'));
      }
    }),
  );

  // `markedCommit` is the pending base waiting for a second pick.
  // After a comparison runs, both commits stay visually highlighted via
  // commitsProvider.setMarks until the user clears or starts a new selection.
  const setBase = (node: CommitNode) => {
    markedCommit = { repoRoot: node.repoRoot, commit: node.commit };
    void vscode.commands.executeCommand('setContext', 'gitviewer.hasMarkedCommit', true);
    commitsProvider.setMarks(node.commit.hash, undefined);
  };
  const clearMarks = () => {
    markedCommit = undefined;
    void vscode.commands.executeCommand('setContext', 'gitviewer.hasMarkedCommit', false);
    commitsProvider.setMarks(undefined, undefined);
  };
  const runCompare = (base: Commit, target: Commit, repoRoot: string) => {
    markedCommit = undefined; // base consumed; next click starts fresh
    commitsProvider.setMarks(base.hash, target.hash); // keep both highlighted
    void vscode.commands.executeCommand('setContext', 'gitviewer.hasMarkedCommit', false);
    return compareProvider.show(repoRoot, base, target);
  };

  context.subscriptions.push(
    vscode.commands.registerCommand('gitviewer.refresh', () => {
      overviewProvider.refresh();
      commitsProvider.refresh();
      compareProvider.refresh?.();
      fileHistoryProvider.refresh();
    }),

    vscode.commands.registerCommand('gitviewer.selectRepository', () =>
      selectRepository(commitsProvider, overviewProvider, compareProvider, clearMarks),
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

    vscode.commands.registerCommand('gitviewer.openCompareFile', (file: ChangedFile) => {
      const state = compareProvider.getState();
      if (state) {
        return openCompareFile(state, file);
      }
    }),

    // Toggle compare mode: in this mode a single left-click picks commits.
    vscode.commands.registerCommand('gitviewer.enableCompareMode', () => {
      commitsProvider.setCompareMode(true);
      void vscode.commands.executeCommand('setContext', 'gitviewer.compareMode', true);
      vscode.window.setStatusBarMessage(
        'Git Viewer: compare mode ON — click a commit to set base, then click another',
        5000,
      );
    }),
    vscode.commands.registerCommand('gitviewer.disableCompareMode', () => {
      commitsProvider.setCompareMode(false);
      void vscode.commands.executeCommand('setContext', 'gitviewer.compareMode', false);
      clearMarks();
    }),

    // Left-click handler while in compare mode: 1st click = base, 2nd = compare.
    vscode.commands.registerCommand('gitviewer.pickCompareCommit', (node: CommitNode) => {
      if (!markedCommit) {
        setBase(node);
        vscode.window.setStatusBarMessage(
          `Git Viewer: base ${node.commit.shortHash} — click another commit to compare`,
          5000,
        );
        return;
      }
      if (markedCommit.commit.hash === node.commit.hash) {
        clearMarks(); // clicking the base again deselects it
        return;
      }
      if (markedCommit.repoRoot !== node.repoRoot) {
        vscode.window.showWarningMessage('The two commits belong to different repositories.');
        return;
      }
      void runCompare(markedCommit.commit, node.commit, node.repoRoot);
    }),

    vscode.commands.registerCommand('gitviewer.markCommitForComparison', (node: CommitNode) => {
      setBase(node);
      vscode.window.setStatusBarMessage(
        `Git Viewer: ${node.commit.shortHash} marked — right-click another commit › Compare`,
        5000,
      );
    }),

    vscode.commands.registerCommand('gitviewer.clearComparisonMark', () => clearMarks()),

    vscode.commands.registerCommand('gitviewer.compareWithMarkedCommit', (node: CommitNode) => {
      if (!markedCommit) {
        vscode.window.showWarningMessage('No commit selected for comparison yet.');
        return;
      }
      if (markedCommit.repoRoot !== node.repoRoot) {
        vscode.window.showWarningMessage('The two commits belong to different repositories.');
        return;
      }
      return runCompare(markedCommit.commit, node.commit, node.repoRoot);
    }),

    vscode.commands.registerCommand('gitviewer.clearCompareView', () => {
      compareProvider.clear();
      clearMarks();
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
  compare: CompareProvider,
  clearMarked: () => void,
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
    // A comparison from another repo is no longer valid.
    compare.clear();
    clearMarked();
  }
}
