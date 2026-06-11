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
exports.CompareProvider = void 0;
exports.openCompareFile = openCompareFile;
const path = __importStar(require("path"));
const vscode = __importStar(require("vscode"));
const git_1 = require("./git");
const contentProvider_1 = require("./contentProvider");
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
    constructor(entry, state) {
        super(entry.name, vscode.TreeItemCollapsibleState.Expanded);
        this.entry = entry;
        this.state = state;
        this.iconPath = vscode.ThemeIcon.Folder;
    }
}
class CompareFileNode extends vscode.TreeItem {
    constructor(file, state) {
        super(path.basename(file.path), vscode.TreeItemCollapsibleState.None);
        this.file = file;
        this.state = state;
        this.iconPath = vscode.ThemeIcon.File;
        this.resourceUri = vscode.Uri.file(path.join(state.repoRoot, file.path));
        this.description = statLabel(file);
        this.tooltip = `${file.path}  (+${file.additions ?? 0} / -${file.deletions ?? 0})`;
        this.command = {
            command: 'gitviewer.openCompareFile',
            title: 'Open Change',
            arguments: [file],
        };
    }
}
class InfoNode extends vscode.TreeItem {
    constructor(message, icon = 'info') {
        super(message, vscode.TreeItemCollapsibleState.None);
        this.iconPath = new vscode.ThemeIcon(icon);
    }
}
function statLabel(f) {
    if (f.additions === undefined && f.deletions === undefined) {
        return 'bin';
    }
    const parts = [];
    if ((f.additions ?? 0) > 0) {
        parts.push(`+${f.additions}`);
    }
    if ((f.deletions ?? 0) > 0) {
        parts.push(`-${f.deletions}`);
    }
    return parts.join(' ');
}
class CompareProvider {
    constructor(decorations) {
        this.decorations = decorations;
        this._onDidChange = new vscode.EventEmitter();
        this.onDidChangeTreeData = this._onDidChange.event;
    }
    /** Show the diff between two commits in this view. */
    async show(repoRoot, from, to) {
        this.state = { repoRoot, from, to };
        this._onDidChange.fire(undefined);
        await vscode.commands.executeCommand('gitviewer.compare.focus');
    }
    clear() {
        this.state = undefined;
        this.decorations.setEntries('', [], (p) => p);
        this._onDidChange.fire(undefined);
    }
    refresh() {
        this._onDidChange.fire(undefined);
    }
    getState() {
        return this.state;
    }
    getTreeItem(element) {
        return element;
    }
    async getChildren(element) {
        if (!this.state) {
            return [];
        }
        const { repoRoot, from, to } = this.state;
        if (!element) {
            let files;
            try {
                files = await (0, git_1.getDiffFiles)(repoRoot, from.hash, to.hash);
            }
            catch (err) {
                return [new InfoNode(`git diff failed: ${err.message}`, 'error')];
            }
            const header = new InfoNode(`${from.shortHash} → ${to.shortHash}  (${files.length} file(s))`, 'git-compare');
            header.tooltip =
                `From ${from.hash}\n  ${from.subject}\n\nTo ${to.hash}\n  ${to.subject}`;
            if (files.length === 0) {
                return [header, new InfoNode('No differences between these commits.')];
            }
            this.decorations.setEntries(repoRoot, files, (p) => path.join(repoRoot, p));
            return [header, ...this.entryChildren(buildTree(files))];
        }
        if (element instanceof DirNode) {
            return this.entryChildren(element.entry);
        }
        return [];
    }
    entryChildren(entry) {
        const dirs = [...entry.dirs.values()].sort((a, b) => a.name.localeCompare(b.name));
        const files = [...entry.files].sort((a, b) => a.path.localeCompare(b.path));
        return [
            ...dirs.map((d) => new DirNode(d, this.state)),
            ...files.map((f) => new CompareFileNode(f, this.state)),
        ];
    }
}
exports.CompareProvider = CompareProvider;
/** Open a diff for one file across the two compared commits. */
async function openCompareFile(state, file) {
    const { repoRoot, from, to } = state;
    const beforePath = file.oldPath ?? file.path;
    const left = (0, contentProvider_1.makeUri)(repoRoot, file.status === 'A' ? '' : from.hash, beforePath, `${beforePath} @ ${from.shortHash}`);
    const right = (0, contentProvider_1.makeUri)(repoRoot, file.status === 'D' ? '' : to.hash, file.path, `${file.path} @ ${to.shortHash}`);
    await vscode.commands.executeCommand('vscode.diff', left, right, `${path.basename(file.path)} (${from.shortHash} ↔ ${to.shortHash})`);
}
//# sourceMappingURL=compareView.js.map