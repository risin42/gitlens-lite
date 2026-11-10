import { getBestPath } from '@gitlens/utils/path.js';
import { isLinux } from '@gitlens/utils/platform.js';
import { escapeRegex } from '@gitlens/utils/string.js';

// Glob patterns for watching files inside the .git directory.
// They represent pure Git knowledge — the library owns these patterns and
// provides them to the pluggable FileWatcherFactory.

const dotGitFiles =
	'index,HEAD,*_HEAD,MERGE_*,rebase-apply,rebase-apply/**,rebase-merge,rebase-merge/**,sequencer,sequencer/**';

const dotGitWorktreeFiles =
	'worktrees/*,worktrees/**/index,worktrees/**/HEAD,worktrees/**/*_HEAD,worktrees/**/MERGE_*,worktrees/**/rebase-merge,worktrees/**/rebase-merge/**,worktrees/**/rebase-apply,worktrees/**/rebase-apply/**,worktrees/**/sequencer,worktrees/**/sequencer/**';

const dotGitCommonFiles = `config,gk/config,refs/**,packed-refs,info/exclude,FETCH_HEAD,${dotGitWorktreeFiles}`;

/** For standard repos (no worktrees): single watcher covering all .git files */
export const dotGitGlobCombined = `{${dotGitFiles},${dotGitCommonFiles}}`;

/** For worktree repos: root watcher (worktree-specific files only) */
export const dotGitGlobRoot = `{${dotGitFiles}}`;

/** For worktree repos: common watcher (shared config, refs, info, etc.) */
export const dotGitGlobCommon = `{${dotGitCommonFiles}}`;

/** Glob for watching .gitignore files in the working tree */
export const gitIgnoreGlob = '.gitignore';

/** Glob for detecting .git directory creation (repository init/clone) */
export const gitInitGlob = '**/.git';

// Regex-based filters that complement the globs above. The globs tell
// the watcher *what* to observe; these filters tell it what to *skip*
// at runtime (transient lock files, daemon artifacts, etc.).

const ignoredRepoPathRegex = /(?:\/|\\)fsmonitor--daemon(?:\/|\\)|(?:^|\/)index\.lock$/;

/**
 * Returns true if the `.git`-relative path should be ignored
 * (transient filesystem artifacts, not meaningful git state changes).
 */
export function shouldIgnoreRepoPath(relativePath: string): boolean {
	return ignoredRepoPathRegex.test(relativePath);
}

// Anchored to a whole path segment (the lookbehind accepts the start or a separator, which also lets a scan begin
// mid-string at the first segment after a root), so `repo.git/` or `my_node_modules/` don't match. Global so
// `lastIndex` can start the scan past the root.
const ignoredWorkingTreePathRegex = /(?<![^\\/])(?:(?:node_modules|\.git)(?:[\\/]|$)|\.watchman-cookie-)/g;

function isIgnoredWorkingTreePathFrom(path: string, from: number): boolean {
	ignoredWorkingTreePathRegex.lastIndex = from;
	return ignoredWorkingTreePathRegex.test(path);
}

/**
 * Returns true if the working tree path, relative to the repository root, should be ignored
 * (node_modules, .git internals, watchman cookies). Only whole segments match.
 */
export function shouldIgnoreWorkingTreePath(relativePath: string): boolean {
	return isIgnoredWorkingTreePathFrom(relativePath, 0);
}

/**
 * Creates the per-event noise check for a working-tree watcher. It judges only the part of an absolute event path
 * inside `repoPath`, so folders above the root (`app.git/feature`, a `node_modules` ancestor) never count. The root is
 * compiled once here, so an event costs one anchored match and a scan of its tail, with no path normalization. The
 * match is tolerant of either separator and, off Linux, of case, as `isDescendant` is.
 *
 * A path not under the root is judged whole.
 */
export function createWorkingTreeNoiseFilter(repoPath: string): (absoluteEventPath: string) => boolean {
	const root = getBestPath(repoPath);
	const source = root.split('/').map(escapeRegex).join('[\\\\/]');
	// Sticky: the match must start at `lastIndex` (0), so it is a prefix test with no scan
	const rootRegex = new RegExp(
		`${root.startsWith('/') ? '' : '[\\\\/]?'}${source}(?:[\\\\/]|$)`,
		isLinux ? 'y' : 'iy',
	);

	return (absoluteEventPath: string): boolean => {
		rootRegex.lastIndex = 0;
		return isIgnoredWorkingTreePathFrom(
			absoluteEventPath,
			rootRegex.test(absoluteEventPath) ? rootRegex.lastIndex : 0,
		);
	};
}
