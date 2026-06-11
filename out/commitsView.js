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
exports.CommitsProvider = exports.FileNode = exports.CommitNode = void 0;
exports.openCommitChange = openCommitChange;
const path = __importStar(require("path"));
const vscode = __importStar(require("vscode"));
const git_1 = require("./git");
const contentProvider_1 = require("./contentProvider");
class CommitNode extends vscode.TreeItem {
    constructor(commit, repoRoot, mark = undefined, compareMode = false) {
        super(commit.subject, compareMode
            ? vscode.TreeItemCollapsibleState.None
            : vscode.TreeItemCollapsibleState.Collapsed);
        this.commit = commit;
        this.repoRoot = repoRoot;
        this.description = `${commit.shortHash} · ${commit.author} · ${commit.relativeDate}`;
        this.tooltip = `${commit.hash}\n${commit.author} <${commit.date}>\n\n${commit.subject}`;
        this.contextValue = 'gitviewer.commit';
        if (mark === 'base') {
            this.iconPath = new vscode.ThemeIcon('arrow-right', new vscode.ThemeColor('charts.blue'));
            this.description = `◀ base · ${this.description}`;
        }
        else if (mark === 'target') {
            this.iconPath = new vscode.ThemeIcon('check', new vscode.ThemeColor('charts.green'));
            this.description = `▶ target · ${this.description}`;
        }
        else {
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
exports.CommitNode = CommitNode;
class FileNode extends vscode.TreeItem {
    constructor(file, repoRoot, hash) {
        super(path.basename(file.path), vscode.TreeItemCollapsibleState.None);
        this.file = file;
        this.repoRoot = repoRoot;
        this.hash = hash;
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
exports.FileNode = FileNode;
function describeFile(file) {
    const dir = path.dirname(file.path);
    const loc = dir === '.' ? '' : dir + '/';
    const stats = [];
    if (file.additions === undefined && file.deletions === undefined) {
        stats.push('bin');
    }
    else {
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
    constructor(message) {
        super(message, vscode.TreeItemCollapsibleState.None);
        this.iconPath = new vscode.ThemeIcon('info');
    }
}
function statusIcon(status) {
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
class CommitsProvider {
    constructor() {
        this._onDidChange = new vscode.EventEmitter();
        this.onDidChangeTreeData = this._onDidChange.event;
        this.compareMode = false;
    }
    setRepository(repoRoot) {
        this.repoRoot = repoRoot;
        this.refresh();
    }
    setCompareMode(on) {
        this.compareMode = on;
        this.refresh();
    }
    isCompareMode() {
        return this.compareMode;
    }
    setMarks(baseHash, targetHash) {
        this.baseHash = baseHash;
        this.targetHash = targetHash;
        this.refresh();
    }
    getRepository() {
        return this.repoRoot;
    }
    refresh() {
        this._onDidChange.fire(undefined);
    }
    getTreeItem(element) {
        return element;
    }
    async getChildren(element) {
        if (!this.repoRoot) {
            return [];
        }
        if (!element) {
            try {
                const commits = await (0, git_1.getLog)(this.repoRoot);
                if (commits.length === 0) {
                    return [new MessageNode('No commits in this repository.')];
                }
                return commits.map((c) => {
                    const mark = c.hash === this.baseHash ? 'base' : c.hash === this.targetHash ? 'target' : undefined;
                    return new CommitNode(c, this.repoRoot, mark, this.compareMode);
                });
            }
            catch (err) {
                return [new MessageNode(`git log failed: ${err.message}`)];
            }
        }
        if (element instanceof CommitNode) {
            const files = await (0, git_1.getCommitFilesWithStats)(element.repoRoot, element.commit.hash);
            if (files.length === 0) {
                return [new MessageNode('No file changes (merge or empty commit).')];
            }
            return files.map((f) => new FileNode(f, element.repoRoot, element.commit.hash));
        }
        return [];
    }
}
exports.CommitsProvider = CommitsProvider;
/**
 * Open a diff of one file as changed by a single commit: parent vs commit.
 */
async function openCommitChange(repoRoot, hash, file) {
    const parent = await (0, git_1.getParent)(repoRoot, hash);
    // For renames the "before" side lives at the old path under the parent.
    const beforePath = file.oldPath ?? file.path;
    const left = (0, contentProvider_1.makeUri)(repoRoot, file.status === 'A' ? '' : parent ?? '', beforePath, `${beforePath} @ ${parent ? parent.slice(0, 7) : 'none'}`);
    const right = (0, contentProvider_1.makeUri)(repoRoot, file.status === 'D' ? '' : hash, file.path, `${file.path} @ ${hash.slice(0, 7)}`);
    const title = `${path.basename(file.path)} (${hash.slice(0, 7)})`;
    await vscode.commands.executeCommand('vscode.diff', left, right, title);
}
//# sourceMappingURL=commitsView.js.map