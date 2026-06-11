import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

export interface Commit {
  hash: string;
  shortHash: string;
  author: string;
  date: string;
  relativeDate: string;
  subject: string;
}

export interface ChangedFile {
  /** Git status letter: A/M/D/R/C/T */
  status: string;
  /** Path relative to repo root (post-rename path for renames). */
  path: string;
  /** Original path for renames, otherwise undefined. */
  oldPath?: string;
}

const FIELD = '\x1f'; // unit separator
const RECORD = '\x1e'; // record separator

function run(repoRoot: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      args,
      { cwd: repoRoot, maxBuffer: 1024 * 1024 * 64, encoding: 'utf8' },
      (err, stdout, stderr) => {
        if (err) {
          reject(new Error(stderr || err.message));
          return;
        }
        resolve(stdout);
      },
    );
  });
}

/** Walk up from a starting directory to find the enclosing git repo root. */
async function findRepoRootFrom(startDir: string): Promise<string | undefined> {
  let dir = startDir;
  // Guard against infinite loop at filesystem root.
  for (let i = 0; i < 64; i++) {
    if (fs.existsSync(path.join(dir, '.git'))) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      return undefined;
    }
    dir = parent;
  }
  return undefined;
}

/**
 * Discover git repositories inside the open workspace folders.
 * Handles the case where the workspace root itself is NOT a repo but
 * contains sub-projects that are (e.g. a monorepo of independent repos).
 */
export async function discoverRepositories(): Promise<string[]> {
  const folders = vscode.workspace.workspaceFolders ?? [];
  const found = new Set<string>();

  for (const folder of folders) {
    const root = folder.uri.fsPath;
    // Case 1: the folder itself is a repo.
    if (fs.existsSync(path.join(root, '.git'))) {
      found.add(root);
      continue;
    }
    // Case 2: scan immediate children for repos.
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) {
        continue;
      }
      const childPath = path.join(root, entry.name);
      if (fs.existsSync(path.join(childPath, '.git'))) {
        found.add(childPath);
      }
    }
  }

  return [...found].sort();
}

/** Resolve the repo root that owns a given file, or undefined. */
export async function repoRootForFile(filePath: string): Promise<string | undefined> {
  return findRepoRootFrom(path.dirname(filePath));
}

export async function getLog(repoRoot: string, maxCount = 200, file?: string): Promise<Commit[]> {
  const format = ['%H', '%h', '%an', '%aI', '%ar', '%s'].join(FIELD) + RECORD;
  const args = ['log', `--max-count=${maxCount}`, `--format=${format}`];
  if (file) {
    args.push('--follow', '--', file);
  }
  const out = await run(repoRoot, args);
  const commits: Commit[] = [];
  for (const record of out.split(RECORD)) {
    const line = record.replace(/^\n/, '');
    if (!line.trim()) {
      continue;
    }
    const [hash, shortHash, author, date, relativeDate, subject] = line.split(FIELD);
    commits.push({ hash, shortHash, author, date, relativeDate, subject });
  }
  return commits;
}

/** Files changed by a single commit (vs its first parent). */
export async function getCommitFiles(repoRoot: string, hash: string): Promise<ChangedFile[]> {
  const out = await run(repoRoot, [
    'show',
    '--first-parent',
    '--name-status',
    '--format=',
    '-M',
    hash,
  ]);
  return parseNameStatus(out);
}

/** Files that differ between two arbitrary commits. */
export async function getDiffFiles(repoRoot: string, from: string, to: string): Promise<ChangedFile[]> {
  const out = await run(repoRoot, ['diff', '--name-status', '-M', `${from}..${to}`]);
  return parseNameStatus(out);
}

function parseNameStatus(out: string): ChangedFile[] {
  const files: ChangedFile[] = [];
  for (const raw of out.split('\n')) {
    const line = raw.trim();
    if (!line) {
      continue;
    }
    const parts = line.split('\t');
    const code = parts[0];
    if (code.startsWith('R') || code.startsWith('C')) {
      // Rename/copy: "R100\told\tnew"
      files.push({ status: code[0], oldPath: parts[1], path: parts[2] });
    } else {
      files.push({ status: code[0], path: parts[1] });
    }
  }
  return files;
}

/**
 * Content of a file at a specific commit. `ref` may be a commit hash, or the
 * empty-tree sentinel handled by the caller. Returns '' if the file did not
 * exist at that ref (e.g. it was added in this commit).
 */
export async function getFileAtRef(repoRoot: string, ref: string, filePath: string): Promise<string> {
  try {
    return await run(repoRoot, ['show', `${ref}:${filePath}`]);
  } catch {
    // File absent at this ref (added/deleted) -> show empty side in the diff.
    return '';
  }
}

/** First parent of a commit, or undefined for a root commit. */
export async function getParent(repoRoot: string, hash: string): Promise<string | undefined> {
  try {
    const out = await run(repoRoot, ['rev-parse', `${hash}^`]);
    return out.trim();
  } catch {
    return undefined;
  }
}
