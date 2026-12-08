import { gitMaybe, lines, revParse, showFile } from '../git'
import { parseTree, type Tree } from './format'
import { completeBranch, endeavorBranch, ENDEAVORS_DIR } from './store'

/**
 * The old chain's node states (open, sectioned, discussing, solved, reopened, built, stale), kept
 * only for today's Dialogue and scoping code until chunks 3 and 6 of planning/pipeline-build.md
 * port them onto pipes; delete this file with them. Everything the app shows comes from
 * `./states.ts` and `shared/node-state.ts` instead.
 */

export type LegacyState = 'open' | 'sectioned' | 'discussing' | 'solved' | 'reopened' | 'built' | 'stale'

/** The branch a root's built state is read from: its endeavor branch, or `complete` once signed off. */
export async function stateBranch(dir: string, root: string) {
  return (await revParse(dir, endeavorBranch(root))) ? endeavorBranch(root) : await completeBranch(dir)
}

/** Each built node's latest build commit on `rev`, from its `B-aide-Node:` trailers. */
export async function buildCommits(dir: string, rev: string): Promise<Map<string, string>> {
  const out = await gitMaybe(dir, ['log', '--format=%H%x00%B%x1e', '--grep=^B-aide-Node: ', rev])
  const map = new Map<string, string>()
  for (const record of (out ?? '').split('\x1e')) {
    const [hash, body] = record.trim().split('\x00')
    if (!hash || !body) continue
    // A pipe's approval isn't a build, unless the pipe is called build
    if (/^B-aide-Pipe: (?!build$)/m.test(body)) continue
    for (const match of body.matchAll(/^B-aide-Node: (\S+)$/gm)) if (!map.has(match[1]!)) map.set(match[1]!, hash)
  }
  return map
}

/** A root's tree as it was at a commit. */
export async function treeAt(dir: string, root: string, rev: string): Promise<Tree> {
  const folder = `${ENDEAVORS_DIR}/${root}`
  const files: Record<string, string> = {}
  for (const name of lines(await gitMaybe(dir, ['ls-tree', '--name-only', `${rev}:${folder}`]))) files[name] = (await showFile(dir, rev, `${folder}/${name}`)) ?? ''
  return parseTree(root, files).tree
}

/**
 * Each node's state: from its response and whether it has a dialogue file; built when a build
 * commit for it is on the branch, stale when its Answer has changed since.
 */
export async function legacyStates(dir: string, root: string, tree: Tree, files: Record<string, string>): Promise<Map<string, LegacyState>> {
  const builds = await buildCommits(dir, await stateBranch(dir, root))
  const answersAt = new Map<string, Tree>()
  const states = new Map<string, LegacyState>()
  for (const node of tree.nodes.values()) {
    const discussing = `${node.id}.dialogue.md` in files
    if (node.children.length) states.set(node.id, discussing ? 'discussing' : 'sectioned')
    else if (node.answer === null) states.set(node.id, discussing ? 'discussing' : 'open')
    else if (discussing) states.set(node.id, 'reopened')
    else {
      const commit = builds.get(node.id)
      if (!commit) states.set(node.id, 'solved')
      else {
        let then = answersAt.get(commit)
        if (!then) {
          then = await treeAt(dir, root, commit)
          answersAt.set(commit, then)
        }
        states.set(node.id, then.nodes.get(node.id)?.answer?.trim() === node.answer.trim() ? 'built' : 'stale')
      }
    }
  }
  return states
}

/** The files a node's build commits changed (`git log --grep "B-aide-Node: <id>"`), the best leads for Reuse. */
export async function filesFromBuilds(dir: string, rev: string, id: string): Promise<string[]> {
  const escaped = id.replace(/\./g, '\.')
  const out = await gitMaybe(dir, ['log', '--format=', '--name-only', `--grep=^B-aide-Node: ${escaped}$`, rev])
  return [...new Set(lines(out))].sort()
}
