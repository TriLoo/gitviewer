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
  /** Lines added in this change, if known. */
  additions?: number;
  /** Lines deleted in this change, if known. */
  deletions?: number;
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

/** True if the working tree (tracked + untracked) has no changes. */
export async function isClean(repoRoot: string): Promise<boolean> {
  const out = await run(repoRoot, ['status', '--porcelain']);
  return out.trim().length === 0;
}

/** The most recent commit, or undefined for a repo with no commits. */
export async function getHeadCommit(repoRoot: string): Promise<Commit | undefined> {
  const commits = await getLog(repoRoot, 1);
  return commits[0];
}

/**
 * Parse `git diff --numstat -M` output into a map keyed by post-change path.
 * Binary files report '-' for both counts; we store undefined for those.
 */
function parseNumstat(out: string): Map<string, { additions?: number; deletions?: number }> {
  const map = new Map<string, { additions?: number; deletions?: number }>();
  for (const raw of out.split('\n')) {
    const line = raw.trimEnd();
    if (!line) {
      continue;
    }
    const parts = line.split('\t');
    if (parts.length < 3) {
      continue;
    }
    const addStr = parts[0];
    const delStr = parts[1];
    // For renames numstat emits the new path in the 3rd column.
    const filePath = parts[parts.length - 1];
    map.set(filePath, {
      additions: addStr === '-' ? undefined : Number(addStr),
      deletions: delStr === '-' ? undefined : Number(delStr),
    });
  }
  return map;
}

function mergeNumstat(files: ChangedFile[], stats: Map<string, { additions?: number; deletions?: number }>): void {
  for (const f of files) {
    const s = stats.get(f.path);
    if (s) {
      f.additions = s.additions;
      f.deletions = s.deletions;
    }
  }
}

/** Files changed by a single commit, with +/- line counts. */
export async function getCommitFilesWithStats(repoRoot: string, hash: string): Promise<ChangedFile[]> {
  const files = await getCommitFiles(repoRoot, hash);
  const numstat = await run(repoRoot, ['show', '--first-parent', '--numstat', '--format=', '-M', hash]);
  mergeNumstat(files, parseNumstat(numstat));
  return files;
}

/**
 * Uncommitted changes in the working tree (staged + unstaged + untracked),
 * with +/- line counts. Untracked files are reported as additions.
 */
export async function getWorkingChanges(repoRoot: string): Promise<ChangedFile[]> {
  // Tracked changes vs HEAD.
  const nameStatus = await run(repoRoot, ['diff', 'HEAD', '--name-status', '-M']);
  const files = parseNameStatus(nameStatus);
  const numstat = await run(repoRoot, ['diff', 'HEAD', '--numstat', '-M']);
  mergeNumstat(files, parseNumstat(numstat));

  // Untracked files: count their line totals as additions.
  const untracked = await run(repoRoot, ['ls-files', '--others', '--exclude-standard']);
  for (const raw of untracked.split('\n')) {
    const p = raw.trim();
    if (!p) {
      continue;
    }
    let additions: number | undefined;
    try {
      const content = fs.readFileSync(path.join(repoRoot, p), 'utf8');
      additions = content.length === 0 ? 0 : content.split('\n').length;
    } catch {
      additions = undefined; // binary or unreadable
    }
    files.push({ status: 'A', path: p, additions, deletions: 0 });
  }
  return files;
}
