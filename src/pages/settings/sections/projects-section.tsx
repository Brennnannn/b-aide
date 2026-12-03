import { useEffect, useState } from 'react'
import { CheckCircle2, Folder, FolderGit2, Loader2, RefreshCw, XCircle } from 'lucide-react'
import { Button, FormArray, FormField, SelectField, useArrayFieldPath, useFormFull } from '@ui'
import type { ProjectInspection } from '../../../../shared/api-types'
import { api } from '../../../lib/api'
import { useStatus } from '../../../lib/status-context'
import { emptyProject, type ProjectSettings } from '../settings-model'
import type { SettingsSection, SettingsSectionProps, SettingsSurface } from '../settings-section'
import { Group, Hint, useSettingsForm } from './shared'

/**
 * Every project, each set up through the same flow on Settings and on /setup: pick the folder,
 * B-aide checks it and reads its branches, lockfiles and env files, you pick the complete branch
 * and confirm the setup command, then Set up commits the scaffolding. Setup shows only those
 * fields, and always at least one project; Settings adds the display name and ignored paths.
 */
export function ProjectsSection({ surface }: SettingsSectionProps) {
  const { form } = useSettingsForm()
  const { status } = useStatus()
  return (
    <div className="flex flex-col gap-2">
      <FormArray<ProjectSettings>
        fieldName="projects"
        createItem={emptyProject}
        minimumItems={surface === 'setup' ? 1 : 0}
        addLabel="Add project"
        itemHeader={(i) => form.projects[i]?.name || form.projects[i]?.path || 'New project'}
      >
        <ProjectFields surface={surface} />
      </FormArray>
      <datalist id="recent-folders">
        {status?.recentDirs.map((dir) => <option key={dir} value={dir} />)}
      </datalist>
      {surface === 'settings' && <Hint>Removing a project only makes B-aide forget it. The folder and its b-aide/ folder aren't touched.</Hint>}
    </div>
  )
}

/** Re-reads a folder whenever its path or complete branch settles (half a second after the last keystroke). */
function useProjectInspection(dir: string, complete: string) {
  const [inspection, setInspection] = useState<ProjectInspection | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [nonce, setNonce] = useState(0)

  useEffect(() => {
    setInspection(null)
    setError(null)
    if (!dir.trim()) return
    setLoading(true)
    let cancelled = false
    const timer = setTimeout(() => {
      api
        .inspectProject(dir.trim(), complete || undefined)
        .then((next) => !cancelled && setInspection(next))
        .catch((err: unknown) => !cancelled && setError(err instanceof Error ? err.message : String(err)))
        .finally(() => !cancelled && setLoading(false))
    }, 500)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [dir, complete, nonce])

  return { inspection, loading, error, recheck: () => setNonce((n) => n + 1) }
}

/** One project's fields, inside its FormArray item. */
function ProjectFields({ surface }: { surface: SettingsSurface }) {
  const path = useArrayFieldPath()
  const { getFormField, setFormField } = useFormFull<Record<string, unknown>>()
  const { setStatus } = useStatus()
  const project = {
    path: String(getFormField(path('path')) ?? ''),
    completeBranch: String(getFormField(path('completeBranch')) ?? ''),
    setupCommand: String(getFormField(path('setupCommand')) ?? ''),
  }
  const { inspection, loading, error, recheck } = useProjectInspection(project.path, project.completeBranch)
  const [picking, setPicking] = useState(false)
  const [settingUp, setSettingUp] = useState(false)
  const [setUpError, setSetUpError] = useState<string | null>(null)

  const pick = async () => {
    setPicking(true)
    try {
      const { dir } = await api.pickFolder()
      if (!dir) return
      setFormField(path('path'), dir)
      setFormField(path('name'), dir.split(/[\\/]/).filter(Boolean).pop() ?? dir)
      setFormField(path('completeBranch'), '')
    } finally {
      setPicking(false)
    }
  }

  const branch = project.completeBranch || inspection?.currentBranch || ''
  const isSetUp = Boolean(inspection?.setUp)
  const checksPass = Boolean(inspection?.checks.every((check) => check.ok))

  const setUp = async () => {
    if (!inspection) return
    setSettingUp(true)
    setSetUpError(null)
    try {
      const result = await api.setUpProject(inspection.dir, project.completeBranch, project.setupCommand)
      setStatus(result.status)
      // A folder that wasn't a repository is now one, on main
      if (result.initialized) setFormField(path('completeBranch'), '')
      recheck()
    } catch (err) {
      setSetUpError(err instanceof Error ? err.message : String(err))
    } finally {
      setSettingUp(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-end gap-2">
        <FormField fieldName={path('path')} label="Folder" placeholder="D:\projects\my-app" list="recent-folders" className="p-2 font-mono text-sm" />
        <Button scheme={project.path ? 'default' : 'primary'} onClick={pick} disabled={picking} className="gap-2 shrink-0">
          {picking ? <Loader2 className="h-4 w-4 animate-spin" /> : <Folder className="h-4 w-4" />}
          Select Folder
        </Button>
      </div>

      {!project.path.trim() ? (
        <Hint>Pick the project's folder. B-aide works in it on branches of its own, and starts a git repository there if it isn't one.</Hint>
      ) : error ? (
        <Hint tone="error">{error}</Hint>
      ) : loading || !inspection ? (
        <p className="flex flex-row items-center gap-2 text-sm text-text-muted">
          <Loader2 className="h-4 w-4 animate-spin" />
          Checking the folder…
        </p>
      ) : (
        <>
          <Checks inspection={inspection} onRecheck={recheck} />

          {checksPass && (
            <>
              <div className="flex flex-col sm:flex-row gap-3">
                <div className="sm:basis-1/2 min-w-0">
                  <SelectField
                    fieldName={path('completeBranch')}
                    label="Complete branch"
                    info="The branch you sign off into. Endeavors merge into it only when you sign off; until then they work on b-aide/* branches."
                    options={[
                      { label: `${inspection.currentBranch ?? 'HEAD'} (checked out)`, value: '' },
                      ...inspection.branches.filter((b) => b !== inspection.currentBranch).map((b) => ({ label: b, value: b })),
                    ]}
                    className="p-2 font-mono text-sm"
                  />
                </div>
                <div className="sm:basis-1/2 min-w-0 flex flex-col gap-1">
                  {isSetUp ? (
                    // Set up: the command lives in the repo, so an edit is a draft you commit, not a setting that saves as you type
                    <CommittedSetupCommand
                      committed={inspection.committedSetupCommand}
                      branch={branch}
                      inspection={inspection}
                      onCommit={async (command) => {
                        await api.commitSetupCommand(inspection.dir, branch, command)
                        setFormField(path('setupCommand'), command)
                        recheck()
                      }}
                    />
                  ) : (
                    <>
                      <FormField
                        fieldName={path('setupCommand')}
                        label="Setup command"
                        info={SETUP_INFO}
                        placeholder={inspection.suggestedSetupCommand || 'None'}
                        className="p-2 font-mono text-sm"
                      />
                      <SetupCommandHint inspection={inspection} edited={project.setupCommand.trim() !== ''} onReset={() => setFormField(path('setupCommand'), '')} />
                    </>
                  )}
                </div>
              </div>

              <EnvFiles files={inspection.envFiles} />
            </>
          )}

          {surface === 'settings' && (
            <>
              <FormField fieldName={path('name')} label="Display name" placeholder="Defaults to the folder name" className="p-2" />
              <FormField
                fieldName={path('ignoredPaths')}
                type="textarea"
                label="Ignored paths"
                info="One glob per line. Agents leave these alone."
                placeholder={'dist/**\nvendor/**'}
                className="p-2 font-mono text-sm min-h-20"
              />
            </>
          )}

          {checksPass &&
            (isSetUp ? (
              <p className="flex flex-row items-center gap-2 text-sm">
                <CheckCircle2 className="h-4 w-4 text-success" />
                Set up on <code className="font-mono">{branch}</code>
              </p>
            ) : (
              <SetUpBox branch={branch} willInit={inspection.willInit} editedCommand={project.setupCommand.trim() !== ''} settingUp={settingUp} error={setUpError} onSetUp={setUp} />
            ))}
        </>
      )}
    </div>
  )
}

/** The three checks. All passing collapses to one line; a failure shows what to do, and Check again. */
function Checks({ inspection, onRecheck }: { inspection: ProjectInspection; onRecheck: () => void }) {
  const { checks } = inspection
  if (checks.every((check) => check.ok)) {
    return (
      <p className="flex flex-row flex-wrap items-center gap-x-2 gap-y-1 text-xs text-text-muted">
        <CheckCircle2 className="h-3.5 w-3.5 text-success" />
        {checks.map((check) => check.label).join(' · ')}
      </p>
    )
  }
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-trim p-3">
      <ul className="flex flex-col gap-2">
        {checks.map((check) => (
          <li key={check.id} className="flex flex-row items-start gap-2 text-sm">
            {check.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-error" />}
            <div className="flex flex-col">
              <span>{check.label}</span>
              {!check.ok && <Hint>{check.fix}</Hint>}
            </div>
          </li>
        ))}
      </ul>
      <Button onClick={onRecheck} className="self-start gap-1.5 text-xs">
        <RefreshCw className="h-3.5 w-3.5" />
        Check again
      </Button>
    </div>
  )
}

const SETUP_INFO = "Runs in every worktree B-aide makes, so agents can use the project's tools. Re-runs when a task edits the manifest or lockfile."

/**
 * The setup command once the project is set up (planning/language.md, Setting up a repo). It's
 * the one project setting in the repo, `b-aide/settings.json` on the complete branch, so an edit
 * doesn't save as you type like the rest of Settings: it's a draft, and **Commit** writes it as one
 * commit on that branch (as you, like Set up's). **Discard** puts back what's committed. Clearing
 * it commits the suggestion back (the file loses the command).
 */
function CommittedSetupCommand({ committed, branch, inspection, onCommit }: { committed: string; branch: string; inspection: ProjectInspection; onCommit: (command: string) => Promise<void> }) {
  const [draft, setDraft] = useState(committed)
  const [justCommitted, setJustCommitted] = useState(false)
  const [committing, setCommitting] = useState(false)
  const [commitError, setCommitError] = useState<string | null>(null)
  useEffect(() => setDraft(committed), [committed])
  const changed = draft.trim() !== committed.trim()
  return (
    <>
      <label className="flex flex-col gap-1 p-2">
        <span className="text-sm font-medium" title={SETUP_INFO}>
          Setup command
        </span>
        <input
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value)
            setJustCommitted(false)
          }}
          placeholder={inspection.suggestedSetupCommand || 'None'}
          className="rounded-lg border border-trim bg-background px-3 py-2 font-mono text-sm text-text placeholder-text-muted focus:border-primary focus:outline-none"
        />
      </label>
      {changed ? (
        <div className="flex flex-row flex-wrap items-center gap-2 px-2">
          <Hint>
            {draft.trim() ? 'Commits' : 'Commits the suggested command back, in'} <code className="font-mono">b-aide/settings.json</code> to{' '}
            <code className="font-mono">{branch}</code>.
          </Hint>
          <Button
            scheme="primary"
            className="px-2.5 py-1 text-xs"
            disabled={committing}
            onClick={async () => {
              setCommitting(true)
              setCommitError(null)
              try {
                await onCommit(draft.trim())
                setJustCommitted(true)
              } catch (err) {
                setCommitError(err instanceof Error ? err.message : String(err))
              } finally {
                setCommitting(false)
              }
            }}
          >
            Commit
          </Button>
          <Button className="px-2.5 py-1 text-xs" onClick={() => setDraft(committed)}>
            Discard
          </Button>
          {commitError && <Hint tone="error">{commitError}</Hint>}
        </div>
      ) : justCommitted ? (
        <p className="flex flex-row items-center gap-1.5 px-2 text-xs text-success">
          <CheckCircle2 className="h-3.5 w-3.5" />
          Committed to {branch}. New worktrees use it; existing ones run it at their next setup.
        </p>
      ) : committed.trim() ? (
        <Hint>
          Committed in <code className="font-mono">b-aide/settings.json</code>. Clear it and commit to go back to the suggestion
          {inspection.suggestedSetupCommand ? ` (${inspection.suggestedSetupCommand})` : ''}.
        </Hint>
      ) : (
        <SetupCommandHint inspection={inspection} edited={false} onReset={() => {}} />
      )}
    </>
  )
}

/** Where the suggestion came from, or that the command's been edited, with a way back. */
function SetupCommandHint({ inspection, edited, onReset }: { inspection: ProjectInspection; edited: boolean; onReset: () => void }) {
  if (edited)
    return (
      <p className="text-xs text-text-muted">
        Edited.{' '}
        <button type="button" onClick={onReset} className="underline hover:text-text">
          Use the suggested command
        </button>
      </p>
    )
  if (!inspection.lockfiles.length) return <Hint>No lockfile found, so nothing runs. Add a command if worktrees need one.</Hint>
  return <Hint>Suggested from {inspection.lockfiles.join(', ')}.</Hint>
}

function EnvFiles({ files }: { files: string[] }) {
  return (
    <Group label="Env files">
      {files.length ? (
        <ul className="flex flex-row flex-wrap gap-1.5">
          {files.map((file) => (
            <li key={file} className="rounded-md border border-trim px-2 py-0.5 font-mono text-xs">
              {file}
            </li>
          ))}
        </ul>
      ) : (
        <Hint>None found.</Hint>
      )}
      <Hint>Env files git ignores are copied into every worktree B-aide makes, and re-copied when they change.</Hint>
    </Group>
  )
}

/** What Set up will commit, and the button. */
function SetUpBox({ branch, willInit, editedCommand, settingUp, error, onSetUp }: { branch: string; willInit: boolean; editedCommand: boolean; settingUp: boolean; error: string | null; onSetUp: () => void }) {
  const files = ['b-aide/README.md', 'b-aide/rules/publish/feature/SKILL.md', ...(editedCommand ? ['b-aide/settings.json'] : [])]
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-trim p-3">
      {willInit && (
        <p className="text-sm">
          This folder isn't a git repository yet. Set up runs <code className="font-mono">git init</code> on <code className="font-mono">main</code> (local only, no remote) and commits what the folder holds as{' '}
          <span className="font-medium">Initial files</span>, respecting any <code className="font-mono">.gitignore</code>. Then:
        </p>
      )}
      <p className="text-sm">
        Set up commits <span className="font-medium">Instantiate B-aide</span> to <code className="font-mono">{branch}</code>, adding:
      </p>
      <ul className="flex flex-col gap-0.5 pl-1 font-mono text-xs text-text-muted">
        {files.map((file) => (
          <li key={file}>{file}</li>
        ))}
      </ul>
      <Hint>Nothing else in the folder changes. If {branch} is checked out, it's fast-forwarded; your uncommitted changes stay.</Hint>
      <Button scheme="primary" onClick={onSetUp} disabled={settingUp} className="self-start gap-2">
        {settingUp ? <Loader2 className="h-4 w-4 animate-spin" /> : <FolderGit2 className="h-4 w-4" />}
        Set up
      </Button>
      {error && <Hint tone="error">{error}</Hint>}
    </div>
  )
}

export const projectsSection: SettingsSection = {
  id: 'projects',
  label: 'Projects',
  icon: FolderGit2,
  description: 'The projects B-aide works in. Each is set up once: B-aide checks the folder, then commits a small b-aide/ folder to its complete branch.',
  setup: { description: 'Add at least one. B-aide checks the folder, then commits a small b-aide/ folder to the branch you pick.' },
  Component: ProjectsSection,
}
