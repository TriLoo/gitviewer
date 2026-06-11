import * as vscode from 'vscode';
import { getFileAtRef } from './git';

/**
 * Serves the content of a file as it existed at a specific commit, via a
 * virtual URI so it can be fed to the built-in `vscode.diff` command.
 *
 * URI shape:
 *   gitviewer:<repo-relative-display-path>?repo=<repoRoot>&ref=<hash>&path=<repoRelPath>
 *
 * The query carries the real data; the path segment is only for a readable
 * editor title.
 */
export const SCHEME = 'gitviewer';

export class GitContentProvider implements vscode.TextDocumentContentProvider {
  async provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
    const params = new URLSearchParams(uri.query);
    const repo = params.get('repo');
    const ref = params.get('ref');
    const filePath = params.get('path');
    if (!repo || !ref || filePath === null) {
      return '';
    }
    // Empty ref => intentionally-empty side (file added/deleted).
    if (ref === '') {
      return '';
    }
    return getFileAtRef(repo, ref, filePath);
  }
}

export function makeUri(
  repoRoot: string,
  ref: string,
  repoRelPath: string,
  label: string,
): vscode.Uri {
  const query = new URLSearchParams({ repo: repoRoot, ref, path: repoRelPath }).toString();
  // Encode label into the path so the diff title is human-readable.
  return vscode.Uri.parse(`${SCHEME}:${label}`).with({ query });
}
