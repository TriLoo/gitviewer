import * as path from 'path';
import * as vscode from 'vscode';
import { ChangedFile } from './git';
import { makeUri } from './contentProvider';

/**
 * Diff an uncommitted change: HEAD version (left) vs the current file on disk
 * (right). Deleted files show an empty right side; added files an empty left.
 */
export async function openWorkingChange(repoRoot: string, file: ChangedFile): Promise<void> {
  const beforePath = file.oldPath ?? file.path;
  const left = makeUri(
    repoRoot,
    file.status === 'A' ? '' : 'HEAD',
    beforePath,
    `${beforePath} @ HEAD`,
  );
  const right =
    file.status === 'D'
      ? makeUri(repoRoot, '', file.path, `${file.path} (deleted)`)
      : vscode.Uri.file(path.join(repoRoot, file.path));
  const title = `${path.basename(file.path)} (working tree)`;
  await vscode.commands.executeCommand('vscode.diff', left, right, title);
}
