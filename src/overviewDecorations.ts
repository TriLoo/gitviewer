import * as vscode from 'vscode';
import { ChangedFile } from './git';

/**
 * Colors overview file rows by net change: additions -> green, deletions -> red,
 * using the same theme colors VS Code's SCM view uses. Also adds a status badge.
 *
 * Keyed by the file's on-disk URI; the overview view registers each file with
 * its ChangedFile so we can look up counts here.
 */
export class OverviewDecorationProvider implements vscode.FileDecorationProvider {
  private readonly _onDidChange = new vscode.EventEmitter<vscode.Uri | vscode.Uri[] | undefined>();
  readonly onDidChangeFileDecorations = this._onDidChange.event;

  /** Map fsPath -> ChangedFile for currently displayed rows. */
  private readonly entries = new Map<string, ChangedFile>();

  setEntries(repoRoot: string, files: ChangedFile[], join: (p: string) => string): void {
    this.entries.clear();
    for (const f of files) {
      this.entries.set(join(f.path), f);
    }
    this._onDidChange.fire(undefined);
  }

  provideFileDecoration(uri: vscode.Uri): vscode.FileDecoration | undefined {
    const f = this.entries.get(uri.fsPath);
    if (!f) {
      return undefined;
    }
    const add = f.additions ?? 0;
    const del = f.deletions ?? 0;

    let colorId: string | undefined;
    if (f.status === 'D') {
      colorId = 'gitDecoration.deletedResourceForeground';
    } else if (f.status === 'A') {
      colorId = 'gitDecoration.addedResourceForeground';
    } else if (del > add) {
      colorId = 'gitDecoration.deletedResourceForeground';
    } else {
      colorId = 'gitDecoration.modifiedResourceForeground';
    }

    return {
      badge: f.status,
      color: colorId ? new vscode.ThemeColor(colorId) : undefined,
      tooltip: `+${add} / -${del}`,
    };
  }
}
