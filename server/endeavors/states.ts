import type { NodeState } from '../../shared/api-types'
import { gitMaybe, lines, revParse, showFile } from '../git'
import { parseTree, type Tree } from './format'
import { completeBranch, endeavorBranch, ENDEAVORS_DIR } from './store'

/**
 * Node states worked out from files and git (planning/language.md, Concepts): never stored.
 * Built and stale come from the `B-aide-Node:` trailers on the endeavor branch.
 */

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
export async function nodeStates(dir: string, root: string, tree: Tree, files: Record<string, string>): Promise<Map<string, NodeState>> {
  const builds = await buildCommits(dir, await stateBranch(dir, root))
  const answersAt = new Map<string, Tree>()
  const states = new Map<string, NodeState>()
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
