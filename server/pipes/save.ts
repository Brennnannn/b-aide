import path from 'node:path'
import { readSettings, writeJsonAtomic } from '../config'
import { changeLines, pipeText, type PipeDraft } from '../../shared/pipe-draft'
import { SIGN_OFF } from '../../shared/pipeline'
import { AdvanceError, advance, checkedOutBranches, commitMessage, commitTree, gitMaybe, lines, revParse, type FileChange } from '../git'
import { completeBranch } from '../endeavors/store'
import { emit } from '../events'
import { agentName, isRunning } from '../agents/sessions'
import { attachmentKey, attachmentsFile, pipesDir, readAttachmentsFile } from '../pipeline/catalog'
import { commitLibraryChanges, isLibrary, libraryChanged, withLibraryLock } from '../library/repo'
import { onPipeChangeCancelled, onPipeSaved } from '../pipeline/runner'
import { updateState, type PipeChangeRecord } from '../state'
import { applyForm, changeRecord, checkDraft, closeChange, noteToPlumber, plumberKey, problemsText } from './plumber'
import { deletionBlockers, draftFiles, iconFile, pipeFile, pipeInEffect, readDraft, rulesLeftUnattached, takeComplete } from './store'

/**
 * Save, Cancel and Delete on a pipe (planning/pipeline-build.md, chunk 11, decided 2026-12-10).
 * Save is one commit on `complete` per change, made from `complete`'s tip as it is then plus the
 * draft, moved by compare-and-swap with `advance()`, as the legislator's (server/rules/save.ts);
 * your ticked rules go to `~/.b-aide/attachments.json` with it. A saved pipe needs nothing else to
 * take effect: every fresh start reads the pipe from `complete`'s tip.
 */

const refuse = (message: string) => Object.assign(new Error(message), { status: 409 })

/** Uncommitted files in the project folder (where `complete` is checked out) among `paths`. */
async function dirtyFiles(dir: string, branch: string, paths: string[]) {
  const folder = (await checkedOutBranches(dir)).get(branch)
  if (!folder) return []
  return lines(await gitMaybe(folder, ['status', '--porcelain', '--', ...paths])).map((l) => l.slice(3))
}

/** One commit on `complete` from its tip at the time, retried once if it moved; refused over a dirty project folder. */
async function commitOnComplete(dir: string, build: (tip: string) => Promise<{ changes: FileChange[]; message: string }>): Promise<string> {
  const branch = await completeBranch(dir)
  for (let attempt = 0; ; attempt++) {
    const tip = await revParse(dir, branch)
    if (!tip) throw new Error(`${branch} has no commits.`)
    const { changes, message } = await build(tip)
    const commit = await commitTree(dir, tip, changes, message)
    if (!commit) throw refuse('Nothing to save: the pipe is as it is on complete.')
    try {
      // Your library's advance merges into ~/.b-aide's own index, so it waits its turn there
      await (isLibrary(dir) ? withLibraryLock(() => advance(dir, branch, tip, commit)) : advance(dir, branch, tip, commit))
      emit({ type: 'project', project: dir })
      emit({ type: 'pipes', project: dir })
      if (isLibrary(dir)) libraryChanged()
      return commit
    } catch (error) {
      if (error instanceof AdvanceError && error.reason === 'moved' && attempt === 0) continue
      if (error instanceof AdvanceError && error.reason === 'worktree') {
        const dirty = await dirtyFiles(dir, branch, changes.map((c) => c.path))
        throw refuse(
          dirty.length
            ? `Not saved: your project folder has uncommitted changes to ${dirty.map((f) => `\`${f}\``).join(', ')}, which this change writes. Commit or stash them there, then Save again.`
            : `Not saved: ${error.message}`,
        )
      }
      throw error
    }
  }
}

const lastReply = (r: PipeChangeRecord) => [...r.turns].reverse().find((t) => t.kind === 'plumber')?.text

/** Your rules on a pipe, into `~/.b-aide/attachments.json` (never the repo), committed to your library. */
async function writeMine(dir: string, id: string, mine: string[] | null) {
  if (isLibrary(dir)) return false
  const all = readAttachmentsFile()
  const key = await attachmentKey(dir)
  const project = { ...(all[key] ?? {}) }
  const was = project[id] ?? []
  if (mine && mine.length) project[id] = mine
  else delete project[id]
  if (JSON.stringify(was) === JSON.stringify(project[id] ?? [])) return false
  all[key] = project
  writeJsonAtomic(attachmentsFile(), all)
  await commitLibraryChanges(`Attachments: ${id} on ${path.basename(dir)}`, mine?.length ? `Your rules on it: ${mine.join(', ')}.` : 'None of your rules on it now.')
  return true
}

/**
 * Save: your form into the draft, `complete` taken in, the checks, then the commit (when the
 * repo's part changed) and your attachments. Refused, with why, when the checks fail, when the pipe
 * changed on `complete` since (the plumber redoes it), or over a dirty project folder.
 */
export async function savePipeChange(dir: string, id: string, form?: PipeDraft): Promise<{ commit: string | null; pipe: string }> {
  if (isRunning(dir, plumberKey(id))) throw refuse('The plumber is working: wait for its reply before you save.')
  applyForm(dir, id, form)
  const r = changeRecord(dir, id)
  if (!r) throw refuse('That change has been saved or cancelled.')
  const note = await takeComplete(dir, r)
  if (note) {
    if (r.turns.length) await noteToPlumber(dir, id, note)
    throw refuse(`The pipe changed on complete since this change began, so it wasn’t saved.${r.turns.length ? ' The plumber is redoing its change on the new version.' : ' Cancel and open it again to see it as it is now.'}`)
  }
  const draft = readDraft(r)
  const problems = await checkDraft(dir, r, draft)
  if (problems.some((p) => p.level === 'error')) throw refuse(`Not saved:\n${problemsText(problems.filter((p) => p.level === 'error'))}`)
  if (!r.folder) throw refuse('A pipe needs a name.')
  const pipe = r.folder
  const inEffect = r.pipe ? await pipeInEffect(dir, r.pipe) : null
  const before = inEffect?.hasFile ? inEffect.draft : null

  // The repo's part: pipe.md and icon.svg, unless only your own ticks changed
  const files = draftFiles(r)
  const repoChanged = !before || pipeText(before) !== (files[0]!.content ?? '') || (before.icon ? before.icon + '\n' : null) !== files[1]!.content
  let commit: string | null = null
  if (repoChanged) {
    const subjectVerb = !before ? 'add' : (() => {
      const lines = changeLines(before, draft)
      return lines.length === 1 && before.name !== draft.name ? 'rename' : 'change'
    })()
    const subject = subjectVerb === 'rename' ? `Pipe: rename ${pipe} (${before!.name} → ${draft.name})` : `Pipe: ${subjectVerb} ${pipe}`
    const trailers = [`B-aide-Pipe-Edit: ${pipe}`]
    if (r.started?.kind === 'escalation') trailers.push(`B-aide-Prompted-By: ${r.started.pipe} on ${r.started.unit}`)
    if (r.started?.kind === 'suggestion') trailers.push(`B-aide-Prompted-By: suggestion ${r.started.suggestion} (${r.started.label})`)
    const plumbed = r.turns.some((t) => t.kind === 'plumber')
    const body = [changeLines(before, draft).join('\n'), lastReply(r)].filter(Boolean).join('\n\n')
    commit = await commitOnComplete(dir, async (tip) => {
      if (!r.pipe && (await gitMaybe(dir, ['rev-parse', '--verify', '--quiet', `${tip}:${pipeFile(dir, pipe)}`]))) throw refuse(`There's a pipe \`${pipe}\` on complete already. Choose another name.`)
      return { changes: files, message: commitMessage(subject, { body, trailers, ...(plumbed ? { agent: agentName(readSettings().agents.plumber.model) } : {}) }) }
    })
  }
  const mineChanged = await writeMine(dir, pipe, draft.mine)
  if (!commit && !mineChanged) throw refuse('Nothing to save: the pipe is as it is on complete.')

  const started = r.started
  await closeChange(dir, id)
  if (started?.kind === 'escalation') await onPipeSaved(started.project, started.pipe, started.unit, commit)
  if (started?.kind === 'suggestion') {
    updateState(started.project, (s) => {
      const g = s.suggestions.find((x) => x.id === started.suggestion)
      if (g) g.state = 'done'
    })
    emit({ type: 'endeavor', project: started.project, root: started.root })
  }
  return { commit, pipe }
}

/** Cancel: the change and its draft go; an escalated run is told and stays escalated; an accepted suggestion is open again. */
export async function cancelPipeChange(dir: string, id: string) {
  const r = changeRecord(dir, id)
  if (!r) return
  await closeChange(dir, id)
  if (r.started?.kind === 'escalation') await onPipeChangeCancelled(r.started.project, r.started.pipe, r.started.unit)
  if (r.started?.kind === 'suggestion') {
    const { project, suggestion, root } = r.started
    updateState(project, (s) => {
      const g = s.suggestions.find((x) => x.id === suggestion)
      if (g) {
        g.state = 'open'
        delete g.change
      }
    })
    emit({ type: 'endeavor', project, root })
  }
}

/**
 * Delete pipe (decided 2026-12-10): refused while a project pipeline lists it, or an open
 * endeavor's snapshot does, naming them. Its folder goes in one commit; rules it listed that no
 * other pipe lists become unattached (no rule commit), and your attachments for it are dropped.
 */
export async function deletePipe(dir: string, pipe: string): Promise<{ commit: string; unattached: string[] }> {
  if (pipe === SIGN_OFF) throw refuse('Sign-off is built in: it can’t be deleted.')
  const blockers = await deletionBlockers(dir, pipe)
  if (blockers.pipelines.length) throw refuse(`Not deleted: ${blockers.pipelines.join(', ')} ${blockers.pipelines.length === 1 ? 'lists' : 'list'} it. Take it off the row on the Pipelines tab first.`)
  if (blockers.roots.length) throw refuse(`Not deleted: ${blockers.roots.map((r) => r.title).join(', ')} ${blockers.roots.length === 1 ? 'is' : 'are'} still running with it.`)
  const inEffect = await pipeInEffect(dir, pipe)
  if (!inEffect) throw refuse(`There’s no pipe \`${pipe}\`.`)
  const unattached = await rulesLeftUnattached(dir, pipe)
  const commit = await commitOnComplete(dir, async (tip) => {
    const paths = lines(await gitMaybe(dir, ['ls-tree', '-r', '--name-only', tip, '--', `${pipesDir(dir)}/${pipe}/`]))
    const changes = (paths.length ? paths : [pipeFile(dir, pipe), iconFile(dir, pipe)]).map((p) => ({ path: p, content: null }))
    const body = unattached.length ? `Rules it listed that no other pipe lists, now unattached: ${unattached.join(', ')}.` : ''
    return { changes, message: commitMessage(`Pipe: delete ${pipe}`, { body, trailers: [`B-aide-Pipe-Edit: ${pipe}`] }) }
  })
  await writeMine(dir, pipe, null)
  return { commit, unattached }
}
