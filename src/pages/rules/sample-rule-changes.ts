import { ruleToForm, type Rule, type RuleForm } from './rule'
import type { RuleChange } from './rule-change'
import { COLOR_TOKENS_CHECK } from './sample-rules'

// TEMPORARY: sample rule changes and a scripted legislator, for designing the rule page. Delete
// once changes are read from the legislator's branches and replies come from its session.

const EMAILS_EXEMPT = COLOR_TOKENS_CHECK.replace(
  ".filter((f) => /\\.(tsx|css)$/.test(f))",
  ".filter((f) => /\\.(tsx|css)$/.test(f) && !f.startsWith('src/emails/'))",
).replace(
  '// Fails on raw colours in the changed UI files',
  '// Fails on raw colours in the changed UI files (email templates excepted: mail clients ignore CSS variables)',
)

type SampleChange = Omit<RuleChange, 'working'> & { edit: (form: RuleForm) => RuleForm }

const SAMPLE_CHANGES: Record<string, SampleChange> = {
  // Started from a task's escalation, one turn in, tried and passing
  'review:color-tokens': {
    untried: false,
    edit: (form) => ({
      ...form,
      description: 'Colors come from theme tokens, never raw hex or Tailwind palette classes. Email templates (src/emails/) are exempt.',
      files: form.files.map((file) => (file.path === 'check.mjs' ? { ...file, content: EMAILS_EXEMPT } : file)),
    }),
    turns: [
      {
        kind: 'started',
        text: 'From Refunds › Refund emails › build 1 (checkout.4f1a2.b7d05.build.1), escalated: “color-tokens keeps failing src/emails/receipt.tsx. Email clients don’t support CSS variables, so templates have to use hex.”',
      },
      {
        kind: 'legislator',
        text: 'The build session is right: mail clients drop CSS variables, so templates can’t use the tokens. I exempted src/emails/ in check.mjs and said so in the description. Tried on the prompting commit: passes now (it failed on 3 lines of receipt.tsx before). Tried on the current code: passes.',
        changed: ['description', 'files'],
      },
    ],
  },
  // Its last run crashed partway through: Retry
  'build:ui': {
    untried: false,
    edit: (form) => form,
    turns: [{ kind: 'you', text: 'Also check each changed page at 768px, the tablet width.', youEdited: [] }],
    failed: {
      reason: 'crash',
      detail: 'its session exited partway through its turn (exit code 1)',
      output: 'Read b-aide/rules/build/ui/SKILL.md\nRead src/pages/orders/OrderDetail.tsx\nAPI Error: Connection reset (ECONNRESET)',
    },
  },
  // Started from the rules tab, fails on the current code
  'review:typecheck': {
    untried: false,
    failsOnCurrent: 'pnpm tsc -b --noUncheckedIndexedAccess exits 2 with 12 errors in 5 files (src/lib/projects.ts, src/pages/rules/rules-nav.tsx, …)',
    edit: (form) => ({
      ...form,
      description: 'The project typechecks with tsc -b, with unchecked index access off.',
      steps: [{ type: 'run', text: 'pnpm tsc -b --noUncheckedIndexedAccess' }],
    }),
    turns: [
      { kind: 'you', text: 'Turn on noUncheckedIndexedAccess for the typecheck.', youEdited: [] },
      {
        kind: 'legislator',
        text: 'Added the flag to the command rather than tsconfig, since the rule is what decides. Tried on the current code: fails with 12 errors in 5 files, all array reads like `items[0].id`. Tasks touching those files will have to fix them.',
        changed: ['description', 'steps'],
      },
    ],
  },
}

const key = (rule: Pick<Rule, 'type' | 'name'>) => `${rule.type}:${rule.name}`

/** The open change on `rule`, if it has one. */
export function sampleRuleChange(rule: Rule): RuleChange | undefined {
  const sample = SAMPLE_CHANGES[key(rule)]
  if (!sample) return undefined
  const { edit, ...change } = sample
  return { ...change, working: edit(ruleToForm(rule)) }
}

export const hasOpenChange = (rule: Rule) => key(rule) in SAMPLE_CHANGES

const slug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 3)
    .join('-')

/**
 * TEMPORARY: what the legislator does with your message, scripted by the rule's kind so the page
 * shows its edits landing on the form. Returns the fields it writes and its reply.
 */
export function sampleLegislator(form: RuleForm, message: string): { edits: Partial<RuleForm>; reply: string; tried: boolean } {
  if (!form.name.trim()) {
    const name = slug(message) || 'new-rule'
    const firstSentence = message.split(/(?<=[.!?])\s/)[0] ?? message
    return {
      edits: { name, description: firstSentence, ...(form.kind === 'agentic' ? { instructions: message } : {}) },
      reply: `Drafted it as ${form.kind === 'agentic' ? 'an agentic' : 'a mechanical'} rule named ${name}. Edit anything on the left, or tell me what to change.`,
      tried: false,
    }
  }
  if (form.kind === 'agentic')
    return {
      edits: { instructions: `${form.instructions.trim()}\n\n${message}`.trim() },
      reply: 'Added that to the instructions, as its own paragraph so it reads as a separate point.',
      tried: false,
    }
  if (form.type === 'publish')
    return {
      edits: {},
      reply: 'Publish steps can’t be tried: a try would push. Read them over on the left before you save.',
      tried: false,
    }
  return {
    edits: {},
    reply: 'Tried it on the current code: passes (1.8s). Tried it on the sample files: fails on the two that should, and only those.',
    tried: true,
  }
}
