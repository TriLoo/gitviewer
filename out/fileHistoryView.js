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
exports.FileHistoryProvider = exports.FileCommitNode = void 0;
exports.openFileChangeAtCommit = openFileChangeAtCommit;
const path = __importStar(require("path"));
const vscode = __importStar(require("vscode"));
const git_1 = require("./git");
const contentProvider_1 = require("./contentProvider");
class FileCommitNode extends vscode.TreeItem {
    constructor(commit, repoRoot, repoRelPath) {
        super(commit.subject, vscode.TreeItemCollapsibleState.None);
        this.commit = commit;
        this.repoRoot = repoRoot;
        this.repoRelPath = repoRelPath;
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
exports.FileCommitNode = FileCommitNode;
class MessageNode extends vscode.TreeItem {
    constructor(message) {
        super(message, vscode.TreeItemCollapsibleState.None);
        this.iconPath = new vscode.ThemeIcon('info');
    }
}
class FileHistoryProvider {
    constructor() {
        this._onDidChange = new vscode.EventEmitter();
        this.onDidChangeTreeData = this._onDidChange.event;
    }
    async setFile(filePath) {
        if (!filePath) {
            this.repoRoot = undefined;
            this.repoRelPath = undefined;
            this.absPath = undefined;
            this.refresh();
            return;
        }
        const root = await (0, git_1.repoRootForFile)(filePath);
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
    refresh() {
        this._onDidChange.fire(undefined);
    }
    hasFile() {
        return this.repoRoot !== undefined && this.repoRelPath !== undefined;
    }
    getTreeItem(element) {
        return element;
    }
    async getChildren(element) {
        if (element) {
            return [];
        }
        if (!this.repoRoot || !this.repoRelPath) {
            return [];
        }
        try {
            const commits = await (0, git_1.getLog)(this.repoRoot, 200, this.repoRelPath);
            if (commits.length === 0) {
                return [new MessageNode('No history for this file.')];
            }
            return commits.map((c) => new FileCommitNode(c, this.repoRoot, this.repoRelPath));
        }
        catch (err) {
            return [new MessageNode(`git log failed: ${err.message}`)];
        }
    }
}
exports.FileHistoryProvider = FileHistoryProvider;
/**
 * Diff one file across a single commit: parent:path vs commit:path.
 */
async function openFileChangeAtCommit(repoRoot, hash, repoRelPath) {
    const parent = await (0, git_1.getParent)(repoRoot, hash);
    const left = (0, contentProvider_1.makeUri)(repoRoot, parent ?? '', repoRelPath, `${repoRelPath} @ ${parent ? parent.slice(0, 7) : 'none'}`);
    const right = (0, contentProvider_1.makeUri)(repoRoot, hash, repoRelPath, `${repoRelPath} @ ${hash.slice(0, 7)}`);
    const title = `${path.basename(repoRelPath)} (${hash.slice(0, 7)})`;
    await vscode.commands.executeCommand('vscode.diff', left, right, title);
}
//# sourceMappingURL=fileHistoryView.js.map