"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.activate = activate;
exports.deactivate = deactivate;
const path = __importStar(require("path"));
const vscode = __importStar(require("vscode"));
const git_1 = require("./git");
const contentProvider_1 = require("./contentProvider");
const commitsView_1 = require("./commitsView");
const fileHistoryView_1 = require("./fileHistoryView");
const overviewView_1 = require("./overviewView");
const overviewDecorations_1 = require("./overviewDecorations");
const diffHelpers_1 = require("./diffHelpers");
let markedCommit;
async function activate(context) {
    const commitsProvider = new commitsView_1.CommitsProvider();
    const fileHistoryProvider = new fileHistoryView_1.FileHistoryProvider();
    const overviewDecorations = new overviewDecorations_1.OverviewDecorationProvider();
    const overviewProvider = new overviewView_1.OverviewProvider(overviewDecorations);
    context.subscriptions.push(vscode.workspace.registerTextDocumentContentProvider(contentProvider_1.SCHEME, new contentProvider_1.GitContentProvider()), vscode.window.registerFileDecorationProvider(overviewDecorations), vscode.window.registerTreeDataProvider('gitviewer.overview', overviewProvider), vscode.window.registerTreeDataProvider('gitviewer.commits', commitsProvider), vscode.window.registerTreeDataProvider('gitviewer.fileHistory', fileHistoryProvider));
    // Pick an initial repository and react to workspace changes.
    await pickInitialRepository(commitsProvider, overviewProvider);
    context.subscriptions.push(vscode.workspace.onDidChangeWorkspaceFolders(() => pickInitialRepository(commitsProvider, overviewProvider)));
    // File History follows the active editor.
    const syncFileHistory = (editor) => {
        void fileHistoryProvider.setFile(editor?.document.uri.fsPath);
    };
    syncFileHistory(vscode.window.activeTextEditor);
    context.subscriptions.push(vscode.window.onDidChangeActiveTextEditor(syncFileHistory));
    context.subscriptions.push(vscode.commands.registerCommand('gitviewer.refresh', () => {
        overviewProvider.refresh();
        commitsProvider.refresh();
        fileHistoryProvider.refresh();
    }), vscode.commands.registerCommand('gitviewer.selectRepository', () => selectRepository(commitsProvider, overviewProvider)), vscode.commands.registerCommand('gitviewer.openChange', (repoRoot, hash, file) => (0, commitsView_1.openCommitChange)(repoRoot, hash, file)), vscode.commands.registerCommand('gitviewer.openWorkingChange', (repoRoot, file) => (0, diffHelpers_1.openWorkingChange)(repoRoot, file)), vscode.commands.registerCommand('gitviewer.openFileChangeAtCommit', (repoRoot, hash, repoRelPath) => (0, fileHistoryView_1.openFileChangeAtCommit)(repoRoot, hash, repoRelPath)), vscode.commands.registerCommand('gitviewer.markCommitForComparison', (node) => {
        markedCommit = { repoRoot: node.repoRoot, commit: node.commit };
        void vscode.commands.executeCommand('setContext', 'gitviewer.hasMarkedCommit', true);
        commitsProvider.setMarkedHash(node.commit.hash);
        vscode.window.setStatusBarMessage(`Git Viewer: ${node.commit.shortHash} marked — right-click another commit › Compare`, 5000);
    }), vscode.commands.registerCommand('gitviewer.clearComparisonMark', () => {
        markedCommit = undefined;
        void vscode.commands.executeCommand('setContext', 'gitviewer.hasMarkedCommit', false);
        commitsProvider.setMarkedHash(undefined);
    }), vscode.commands.registerCommand('gitviewer.compareWithMarkedCommit', (node) => {
        if (!markedCommit) {
            vscode.window.showWarningMessage('No commit selected for comparison yet.');
            return;
        }
        if (markedCommit.repoRoot !== node.repoRoot) {
            vscode.window.showWarningMessage('The two commits belong to different repositories.');
            return;
        }
        return compareCommits(markedCommit.commit, node.commit, node.repoRoot);
    }));
}
function deactivate() {
    // no-op
}
async function pickInitialRepository(commits, overview) {
    const repos = await (0, git_1.discoverRepositories)();
    if (commits.getRepository() && repos.includes(commits.getRepository())) {
        return; // keep current selection if still valid
    }
    commits.setRepository(repos[0]);
    overview.setRepository(repos[0]);
}
async function selectRepository(commits, overview) {
    const repos = await (0, git_1.discoverRepositories)();
    if (repos.length === 0) {
        vscode.window.showInformationMessage('No git repositories found in the workspace.');
        return;
    }
    const picked = await vscode.window.showQuickPick(repos.map((r) => ({ label: path.basename(r), description: r, repo: r })), { placeHolder: 'Select a repository to browse' });
    if (picked) {
        commits.setRepository(picked.repo);
        overview.setRepository(picked.repo);
    }
}
/**
 * Compare two arbitrary commits. Lists changed files in a QuickPick; selecting
 * one opens a diff of that file between the two commits (from:file vs to:file).
 */
async function compareCommits(from, to, repoRoot) {
    let files;
    try {
        files = await (0, git_1.getDiffFiles)(repoRoot, from.hash, to.hash);
    }
    catch (err) {
        vscode.window.showErrorMessage(`git diff failed: ${err.message}`);
        return;
    }
    if (files.length === 0) {
        vscode.window.showInformationMessage(`No differences between ${from.shortHash} and ${to.shortHash}.`);
        return;
    }
    const picked = await vscode.window.showQuickPick(files.map((f) => ({
        label: `${statusGlyph(f.status)} ${path.basename(f.path)}`,
        description: f.path,
        file: f,
    })), {
        placeHolder: `${files.length} changed file(s): ${from.shortHash} → ${to.shortHash} — pick one to diff`,
        matchOnDescription: true,
    });
    if (!picked) {
        return;
    }
    const f = picked.file;
    const beforePath = f.oldPath ?? f.path;
    const left = (0, contentProvider_1.makeUri)(repoRoot, f.status === 'A' ? '' : from.hash, beforePath, `${beforePath} @ ${from.shortHash}`);
    const right = (0, contentProvider_1.makeUri)(repoRoot, f.status === 'D' ? '' : to.hash, f.path, `${f.path} @ ${to.shortHash}`);
    await vscode.commands.executeCommand('vscode.diff', left, right, `${path.basename(f.path)} (${from.shortHash} ↔ ${to.shortHash})`);
}
function statusGlyph(status) {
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
//# sourceMappingURL=extension.js.map