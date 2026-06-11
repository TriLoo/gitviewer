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
const compareView_1 = require("./compareView");
const diffHelpers_1 = require("./diffHelpers");
let markedCommit;
async function activate(context) {
    const commitsProvider = new commitsView_1.CommitsProvider();
    const fileHistoryProvider = new fileHistoryView_1.FileHistoryProvider();
    const overviewDecorations = new overviewDecorations_1.OverviewDecorationProvider();
    const overviewProvider = new overviewView_1.OverviewProvider(overviewDecorations);
    const compareDecorations = new overviewDecorations_1.OverviewDecorationProvider();
    const compareProvider = new compareView_1.CompareProvider(compareDecorations);
    context.subscriptions.push(vscode.workspace.registerTextDocumentContentProvider(contentProvider_1.SCHEME, new contentProvider_1.GitContentProvider()), vscode.window.registerFileDecorationProvider(overviewDecorations), vscode.window.registerFileDecorationProvider(compareDecorations), vscode.window.registerTreeDataProvider('gitviewer.overview', overviewProvider), vscode.window.registerTreeDataProvider('gitviewer.commits', commitsProvider), vscode.window.registerTreeDataProvider('gitviewer.compare', compareProvider), vscode.window.registerTreeDataProvider('gitviewer.fileHistory', fileHistoryProvider));
    // Pick an initial repository and react to workspace changes.
    await pickInitialRepository(commitsProvider, overviewProvider);
    context.subscriptions.push(vscode.workspace.onDidChangeWorkspaceFolders(() => pickInitialRepository(commitsProvider, overviewProvider)));
    // File History follows the active editor, but only real on-disk files.
    // Opening a diff makes the active editor a virtual document (e.g. our own
    // gitviewer:// URIs); ignoring those keeps the history of the last real file
    // visible instead of clearing it.
    const syncFileHistory = (editor) => {
        if (editor && editor.document.uri.scheme !== 'file') {
            return;
        }
        void fileHistoryProvider.setFile(editor?.document.uri.fsPath);
    };
    syncFileHistory(vscode.window.activeTextEditor);
    context.subscriptions.push(vscode.window.onDidChangeActiveTextEditor(syncFileHistory));
    const setMarked = (node) => {
        markedCommit = { repoRoot: node.repoRoot, commit: node.commit };
        void vscode.commands.executeCommand('setContext', 'gitviewer.hasMarkedCommit', true);
        commitsProvider.setMarkedHash(node.commit.hash);
    };
    const clearMarked = () => {
        markedCommit = undefined;
        void vscode.commands.executeCommand('setContext', 'gitviewer.hasMarkedCommit', false);
        commitsProvider.setMarkedHash(undefined);
    };
    context.subscriptions.push(vscode.commands.registerCommand('gitviewer.refresh', () => {
        overviewProvider.refresh();
        commitsProvider.refresh();
        compareProvider.refresh?.();
        fileHistoryProvider.refresh();
    }), vscode.commands.registerCommand('gitviewer.selectRepository', () => selectRepository(commitsProvider, overviewProvider, compareProvider, clearMarked)), vscode.commands.registerCommand('gitviewer.openChange', (repoRoot, hash, file) => (0, commitsView_1.openCommitChange)(repoRoot, hash, file)), vscode.commands.registerCommand('gitviewer.openWorkingChange', (repoRoot, file) => (0, diffHelpers_1.openWorkingChange)(repoRoot, file)), vscode.commands.registerCommand('gitviewer.openFileChangeAtCommit', (repoRoot, hash, repoRelPath) => (0, fileHistoryView_1.openFileChangeAtCommit)(repoRoot, hash, repoRelPath)), vscode.commands.registerCommand('gitviewer.openCompareFile', (file) => {
        const state = compareProvider.getState();
        if (state) {
            return (0, compareView_1.openCompareFile)(state, file);
        }
    }), 
    // Toggle compare mode: in this mode a single left-click picks commits.
    vscode.commands.registerCommand('gitviewer.enableCompareMode', () => {
        commitsProvider.setCompareMode(true);
        void vscode.commands.executeCommand('setContext', 'gitviewer.compareMode', true);
        vscode.window.setStatusBarMessage('Git Viewer: compare mode ON — click a commit to set base, then click another', 5000);
    }), vscode.commands.registerCommand('gitviewer.disableCompareMode', () => {
        commitsProvider.setCompareMode(false);
        void vscode.commands.executeCommand('setContext', 'gitviewer.compareMode', false);
        clearMarked();
    }), 
    // Left-click handler while in compare mode: 1st click = base, 2nd = compare.
    vscode.commands.registerCommand('gitviewer.pickCompareCommit', (node) => {
        if (!markedCommit) {
            setMarked(node);
            vscode.window.setStatusBarMessage(`Git Viewer: base ${node.commit.shortHash} — click another commit to compare`, 5000);
            return;
        }
        if (markedCommit.commit.hash === node.commit.hash) {
            // Clicking the base again clears it.
            clearMarked();
            return;
        }
        if (markedCommit.repoRoot !== node.repoRoot) {
            vscode.window.showWarningMessage('The two commits belong to different repositories.');
            return;
        }
        const base = markedCommit.commit;
        void compareProvider.show(node.repoRoot, base, node.commit);
        clearMarked();
    }), vscode.commands.registerCommand('gitviewer.markCommitForComparison', (node) => {
        setMarked(node);
        vscode.window.setStatusBarMessage(`Git Viewer: ${node.commit.shortHash} marked — right-click another commit › Compare`, 5000);
    }), vscode.commands.registerCommand('gitviewer.clearComparisonMark', () => clearMarked()), vscode.commands.registerCommand('gitviewer.compareWithMarkedCommit', (node) => {
        if (!markedCommit) {
            vscode.window.showWarningMessage('No commit selected for comparison yet.');
            return;
        }
        if (markedCommit.repoRoot !== node.repoRoot) {
            vscode.window.showWarningMessage('The two commits belong to different repositories.');
            return;
        }
        const base = markedCommit.commit;
        clearMarked();
        return compareProvider.show(node.repoRoot, base, node.commit);
    }), vscode.commands.registerCommand('gitviewer.clearCompareView', () => compareProvider.clear()));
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
async function selectRepository(commits, overview, compare, clearMarked) {
    const repos = await (0, git_1.discoverRepositories)();
    if (repos.length === 0) {
        vscode.window.showInformationMessage('No git repositories found in the workspace.');
        return;
    }
    const picked = await vscode.window.showQuickPick(repos.map((r) => ({ label: path.basename(r), description: r, repo: r })), { placeHolder: 'Select a repository to browse' });
    if (picked) {
        commits.setRepository(picked.repo);
        overview.setRepository(picked.repo);
        // A comparison from another repo is no longer valid.
        compare.clear();
        clearMarked();
    }
}
//# sourceMappingURL=extension.js.map