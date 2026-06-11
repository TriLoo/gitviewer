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
exports.OverviewProvider = exports.OverviewFileNode = exports.DirNode = void 0;
const path = __importStar(require("path"));
const vscode = __importStar(require("vscode"));
const git_1 = require("./git");
function buildTree(files) {
    const root = { name: '', dirs: new Map(), files: [] };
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
    constructor(entry, mode, ctx) {
        super(entry.name, vscode.TreeItemCollapsibleState.Expanded);
        this.entry = entry;
        this.mode = mode;
        this.ctx = ctx;
        this.iconPath = vscode.ThemeIcon.Folder;
        this.contextValue = 'gitviewer.overviewDir';
    }
}
exports.DirNode = DirNode;
class OverviewFileNode extends vscode.TreeItem {
    constructor(file, mode, ctx) {
        super(path.basename(file.path), vscode.TreeItemCollapsibleState.None);
        this.file = file;
        this.mode = mode;
        this.ctx = ctx;
        this.iconPath = vscode.ThemeIcon.File;
        this.resourceUri = vscode.Uri.file(path.join(ctx.repoRoot, file.path));
        this.contextValue = 'gitviewer.overviewFile';
        this.description = statLabel(file);
        this.tooltip = `${statusWord(file.status)} ${file.path}${statTooltip(file)}`;
        if (mode === 'commit') {
            this.command = {
                command: 'gitviewer.openChange',
                title: 'Open Change',
                arguments: [ctx.repoRoot, ctx.hash, file],
            };
        }
        else {
            this.command = {
                command: 'gitviewer.openWorkingChange',
                title: 'Open Change',
                arguments: [ctx.repoRoot, file],
            };
        }
    }
}
exports.OverviewFileNode = OverviewFileNode;
class InfoNode extends vscode.TreeItem {
    constructor(message, icon = 'info') {
        super(message, vscode.TreeItemCollapsibleState.None);
        this.iconPath = new vscode.ThemeIcon(icon);
    }
}
function statLabel(f) {
    const parts = [];
    if (f.additions !== undefined && f.additions > 0) {
        parts.push(`+${f.additions}`);
    }
    if (f.deletions !== undefined && f.deletions > 0) {
        parts.push(`-${f.deletions}`);
    }
    if (parts.length === 0 && (f.additions === undefined || f.deletions === undefined)) {
        return 'bin';
    }
    return parts.join(' ');
}
function statTooltip(f) {
    if (f.additions === undefined && f.deletions === undefined) {
        return ' (binary)';
    }
    return `  (+${f.additions ?? 0} / -${f.deletions ?? 0})`;
}
function statusWord(status) {
    switch (status) {
        case 'A':
            return 'Added';
        case 'D':
            return 'Deleted';
        case 'R':
            return 'Renamed';
        case 'M':
            return 'Modified';
        default:
            return 'Changed';
    }
}
class OverviewProvider {
    constructor(decorations) {
        this.decorations = decorations;
        this._onDidChange = new vscode.EventEmitter();
        this.onDidChangeTreeData = this._onDidChange.event;
    }
    setRepository(repoRoot) {
        this.repoRoot = repoRoot;
        this.refresh();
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
            return this.rootChildren();
        }
        if (element instanceof DirNode) {
            return this.entryChildren(element.entry, element.mode, element.ctx);
        }
        return [];
    }
    async rootChildren() {
        const repoRoot = this.repoRoot;
        let clean;
        try {
            clean = await (0, git_1.isClean)(repoRoot);
        }
        catch (err) {
            return [new InfoNode(`git status failed: ${err.message}`, 'error')];
        }
        if (clean) {
            const head = await (0, git_1.getHeadCommit)(repoRoot);
            if (!head) {
                return [new InfoNode('No commits in this repository.')];
            }
            const files = await (0, git_1.getCommitFilesWithStats)(repoRoot, head.hash);
            this.decorations.setEntries(repoRoot, files, (p) => path.join(repoRoot, p));
            const header = new InfoNode(`Last commit ${head.shortHash}: ${head.subject}`, 'git-commit');
            header.tooltip = `${head.hash}\n${head.author} · ${head.relativeDate}`;
            const ctx = { repoRoot, hash: head.hash };
            return [header, ...this.entryChildren(buildTree(files), 'commit', ctx)];
        }
        // Dirty working tree.
        const files = await (0, git_1.getWorkingChanges)(repoRoot);
        if (files.length === 0) {
            return [new InfoNode('No changes.')];
        }
        this.decorations.setEntries(repoRoot, files, (p) => path.join(repoRoot, p));
        const header = new InfoNode(`Uncommitted changes (${files.length} file(s))`, 'git-compare');
        const ctx = { repoRoot, hash: 'HEAD' };
        return [header, ...this.entryChildren(buildTree(files), 'working', ctx)];
    }
    entryChildren(entry, mode, ctx) {
        const dirs = [...entry.dirs.values()].sort((a, b) => a.name.localeCompare(b.name));
        const files = [...entry.files].sort((a, b) => a.path.localeCompare(b.path));
        return [
            ...dirs.map((d) => new DirNode(d, mode, ctx)),
            ...files.map((f) => new OverviewFileNode(f, mode, ctx)),
        ];
    }
}
exports.OverviewProvider = OverviewProvider;
//# sourceMappingURL=overviewView.js.map