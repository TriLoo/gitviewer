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
exports.OverviewDecorationProvider = void 0;
const vscode = __importStar(require("vscode"));
/**
 * Colors overview file rows by net change: additions -> green, deletions -> red,
 * using the same theme colors VS Code's SCM view uses. Also adds a status badge.
 *
 * Keyed by the file's on-disk URI; the overview view registers each file with
 * its ChangedFile so we can look up counts here.
 */
class OverviewDecorationProvider {
    constructor() {
        this._onDidChange = new vscode.EventEmitter();
        this.onDidChangeFileDecorations = this._onDidChange.event;
        /** Map fsPath -> ChangedFile for currently displayed rows. */
        this.entries = new Map();
    }
    setEntries(repoRoot, files, join) {
        this.entries.clear();
        for (const f of files) {
            this.entries.set(join(f.path), f);
        }
        this._onDidChange.fire(undefined);
    }
    provideFileDecoration(uri) {
        const f = this.entries.get(uri.fsPath);
        if (!f) {
            return undefined;
        }
        const add = f.additions ?? 0;
        const del = f.deletions ?? 0;
        let colorId;
        if (f.status === 'D') {
            colorId = 'gitDecoration.deletedResourceForeground';
        }
        else if (f.status === 'A') {
            colorId = 'gitDecoration.addedResourceForeground';
        }
        else if (del > add) {
            colorId = 'gitDecoration.deletedResourceForeground';
        }
        else {
            colorId = 'gitDecoration.modifiedResourceForeground';
        }
        return {
            badge: f.status,
            color: colorId ? new vscode.ThemeColor(colorId) : undefined,
            tooltip: `+${add} / -${del}`,
        };
    }
}
exports.OverviewDecorationProvider = OverviewDecorationProvider;
//# sourceMappingURL=overviewDecorations.js.map