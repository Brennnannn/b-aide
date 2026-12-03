import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { configDir } from '../config'
import { runCommand } from '../worktree'
import { appRoot } from './launch'

/**
 * Agents' text (planning/agents.md, Configuring any agent): each agent's system text is the
 * shared block, its fixed text, then its rules sorted by name, with their embedded commands
 * already run. A prompt you've overridden in Settings > Agent prompts
 * (`~/.b-aide/prompts/<name>.md`) is used in place of the default.
 */

export function loadPrompt(name: string): string {
  const override = path.join(configDir, 'prompts', `${name}.md`)
  if (existsSync(override)) return readFileSync(override, 'utf8')
  return readFileSync(path.join(appRoot, 'server', 'prompts', `${name}.md`), 'utf8')
}

/**
 * A first-message template's parts, keyed by their number (`1`, `2`, `3a`, …), each the text
 * between its `<!-- n. … -->` comment and the next comment.
 */
export function templateParts(name: string): Record<string, string> {
  const text = loadPrompt(name)
  const parts: Record<string, string> = {}
  const marker = /<!--\s*(\d+[a-z]?)\.[\s\S]*?-->/g
  const found = [...text.matchAll(marker)]
  found.forEach((match, i) => {
    const start = match.index! + match[0].length
    const nextComment = text.indexOf('<!--', start)
    const end = nextComment >= 0 ? nextComment : (found[i + 1]?.index ?? text.length)
    parts[match[1]!] = text.slice(start, end).trim()
  })
  return parts
}

/** Fills `{name}` placeholders; unknown ones are left as they are. */
export const fill = (template: string, values: Record<string, string>) => template.replace(/\{([a-z_]+)\}/g, (all, key: string) => values[key] ?? all)

type Rule = { name: string; body: string; frontmatter: Record<string, string> }

function parseSkill(text: string): { frontmatter: Record<string, string>; body: string } {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/)
  if (!match) return { frontmatter: {}, body: text }
  const frontmatter: Record<string, string> = {}
  for (const line of match[1]!.split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/)
    if (kv) frontmatter[kv[1]!] = kv[2]!.trim()
  }
  return { frontmatter, body: text.slice(match[0].length) }
}

/** The rules of one type: the project's (in `worktree`) and your personal ones; the project's win on a shared name. */
export function readRules(worktree: string, type: string): Rule[] {
  const byName = new Map<string, Rule>()
  for (const base of [path.join(configDir, 'rules', type), path.join(worktree, 'b-aide', 'rules', type)]) {
    if (!existsSync(base)) continue
    for (const name of readdirSync(base)) {
      const file = path.join(base, name, 'SKILL.md')
      if (!existsSync(file)) continue
      const { frontmatter, body } = parseSkill(readFileSync(file, 'utf8'))
      byName.set(name, { name, body: body.trim(), frontmatter })
    }
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name))
}

/** Runs a rule body's embedded commands (`` !`cmd` ``) in the worktree, putting their output in their place. */
async function runEmbedded(body: string, cwd: string) {
  let out = ''
  let last = 0
  for (const match of body.matchAll(/!`([^`]+)`/g)) {
    out += body.slice(last, match.index)
    const { code, output } = await runCommand(match[1]!, cwd)
    out += code === 0 ? output.trimEnd() : `(\`${match[1]}\` failed with exit ${code}: ${output.trim().slice(0, 400)})`
    last = match.index! + match[0].length
  }
  return out + body.slice(last)
}

/** The whole system text for an agent: shared block, fixed text, then its rules. */
export async function systemText(agent: string, worktree: string, ruleType: string | null) {
  const parts = [loadPrompt('shared').trim(), loadPrompt(agent).trim()]
  if (ruleType) {
    for (const rule of readRules(worktree, ruleType)) parts.push(`<rule name="${rule.name}">\n${(await runEmbedded(rule.body, worktree)).trim()}\n</rule>`)
  }
  return parts.join('\n\n') + '\n'
}
