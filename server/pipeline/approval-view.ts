import type { ApprovalView, FileDiff } from '../../shared/api-types'
import { unitTop } from '../../shared/node-state'
import { gitMaybe } from '../git'
import { readState } from '../state'
import { approvalsOn, readSnapshot, stateBranch } from '../endeavors/states'
import { loadTree } from '../endeavors/store'

/**
 * The approval view (planning/conceptual/pipeline.md, The sign-off page becomes sign-off's
 * artifact): for a run waiting for your Accept on a unit whose top is this node, its manifest,
 * the commit's diff (the approval as it would land, kept under `refs/b-aide/offers/`, against the
 * branch's tip when it was offered), and a diff of the same files against this pipe's previously
 * accepted approval of the unit. A run's conversation is left out: it's the run, not the artifact.
 */
export async function approvalView(dir: string, id: string): Promise<ApprovalView | null> {
  const record = Object.values(readState(dir).pipeRuns).find((r) => unitTop(r.unit) === id && r.status === 'waiting' && r.waitingFor === 'accept' && r.offer)
  if (!record?.offer) return null
  const { tree } = await loadTree(dir, record.root)
  const root = tree.nodes.get(record.root)
  const { snapshot } = await readSnapshot(dir, record.root, root?.pipeline)
  const pipeName = snapshot?.pipes.find((p) => p.id === record.pipe)?.name ?? record.pipe
  const { commit, base, summary, at } = record.offer

  const changes = commit ? await fileDiffs(dir, base, commit) : []
  const previousApproval = (await approvalsOn(dir, await stateBranch(dir, record.root), record.root)).find((a) => a.pipe === record.pipe && a.unit === record.unit)
  let previous: ApprovalView['previous'] = null
  if (previousApproval) {
    const subject = (await gitMaybe(dir, ['log', '-1', '--format=%s', previousApproval.commit]))?.trim() ?? ''
    const date = (await gitMaybe(dir, ['log', '-1', '--format=%cI', previousApproval.commit]))?.trim() ?? ''
    const paths = changes.map((c) => c.path)
    previous = { commit: previousApproval.commit, subject, at: date, changes: commit && paths.length ? await fileDiffs(dir, previousApproval.commit, commit, paths) : [] }
  }
  return { pipe: record.pipe, pipeName, unit: record.unit, title: tree.nodes.get(id)?.title ?? id, summary, offeredAt: at, commit, base, ...(record.pipeVersion ? { pipeVersion: record.pipeVersion } : {}), changes, previous }
}

/** Each file's unified diff between two commits, without runs' conversations; only `paths` when given. */
async function fileDiffs(dir: string, from: string, to: string, paths?: string[]): Promise<FileDiff[]> {
  const pathspec = paths ?? ['.', ':(exclude,glob)**/*.dialogue.md']
  const out = await gitMaybe(dir, ['diff', '--no-color', '--no-renames', from, to, '--', ...pathspec])
  if (!out) return []
  const files: FileDiff[] = []
  for (const chunk of out.split(/^(?=diff --git )/m)) {
    const header = chunk.match(/^diff --git a\/(.+?) b\/(.+)$/m)
    if (!header) continue
    const body = chunk.slice(chunk.search(/^@@/m) >= 0 ? chunk.search(/^@@/m) : chunk.length).replace(/\n$/, '')
    const lines = body.split('\n')
    files.push({
      path: header[2]!,
      added: lines.filter((l) => l.startsWith('+')).length,
      removed: lines.filter((l) => l.startsWith('-')).length,
      diff: body,
    })
  }
  return files
}
