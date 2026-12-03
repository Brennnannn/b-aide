import { useStatus } from '../../lib/status-context'
import type { Rule, RuleFile, RuleStep } from './rule'

const agentic = { kind: 'agentic', model: 'sonnet', effort: 'medium', steps: [] as RuleStep[], files: [] as RuleFile[] } as const
const mechanical = { kind: 'mechanical', model: 'sonnet', effort: 'medium', instructions: '', files: [] as RuleFile[] } as const

export const COLOR_TOKENS_CHECK = String.raw`// Fails on raw colours in the changed UI files: hex, rgb() and Tailwind palette classes.
import { readFileSync } from 'node:fs'

const files = process.env.B_AIDE_FILES.split('\n').filter((f) => /\.(tsx|css)$/.test(f))
const raw = /#[0-9a-f]{3,8}\b|rgba?\(|\b(bg|text|border)-(red|blue|green|gray)-\d{2,3}\b/i
let failed = false
for (const file of files) {
  readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
    if (raw.test(line)) {
      console.log(file + ':' + (i + 1) + ': ' + line.trim())
      failed = true
    }
  })
}
process.exit(failed ? 1 : 0)
`

/** `PROJECT` stands in for the first known project's folder; `null` is a global rule. */
const PROJECT = '<project>'

const SAMPLE_RULES: Rule[] = [
  {
    type: 'shared',
    name: 'house-style',
    description: 'Naming, file layout and comment conventions every agent should follow.',
    project: PROJECT,
    ...agentic,
    instructions: 'Files are kebab-case. Components are PascalCase. Every exported function gets a doc comment.',
  },
  {
    type: 'dialogue',
    name: 'ui-design',
    description: 'Designing anything with a user interface: settle phone and desktop layouts, name the @ui components used.',
    project: PROJECT,
    ...agentic,
    instructions:
      'When an endeavor has UI, settle the layout at phone width as well as desktop before writing the Answer. Name the existing @ui components it will use.',
  },
  {
    type: 'dialogue',
    name: 'my-style',
    description: 'How I like designs worked out: short questions, one decision at a time.',
    project: null,
    ...agentic,
    instructions: 'Ask one question at a time. Recommend an answer with each question.',
  },
  {
    type: 'scope',
    name: 'ui-reuse',
    description: 'Where existing components live and when to reuse rather than build.',
    project: PROJECT,
    ...agentic,
    instructions: 'Shared components live in src/ui. Reuse one before writing a new one.',
  },
  {
    type: 'build',
    name: 'ui',
    description: 'Building or changing React pages and components, and checking them in a browser.',
    project: PROJECT,
    ...agentic,
    instructions: "The dev server's port is in $PORT. Check each changed page at 375px and 1280px wide.",
  },
  {
    type: 'build',
    name: 'stripe-webhooks',
    description: 'Handling Stripe events in server/webhooks/stripe.ts.',
    project: PROJECT,
    ...agentic,
    instructions: 'Verify the signature with stripe.webhooks.constructEvent before reading the event. Use test events from the Stripe CLI to check a handler.',
  },
  {
    type: 'review',
    name: 'color-tokens',
    description: 'Colors come from theme tokens, never raw hex or Tailwind palette classes.',
    project: PROJECT,
    ...mechanical,
    steps: [{ type: 'run', text: 'node b-aide/rules/review/color-tokens/check.mjs' }],
    files: [{ path: 'check.mjs', content: COLOR_TOKENS_CHECK }],
  },
  {
    type: 'review',
    name: 'typecheck',
    description: 'The project typechecks with tsc -b.',
    project: PROJECT,
    ...mechanical,
    steps: [{ type: 'run', text: 'pnpm tsc -b' }],
  },
  {
    type: 'review',
    name: 'ui-check',
    description: 'Changed pages look right at 375px and 1280px wide.',
    project: PROJECT,
    kind: 'agentic',
    model: 'opus',
    effort: 'high',
    instructions: 'Open each changed page at 375px and 1280px wide and check it against the Answer.',
    steps: [],
    files: [],
  },
  {
    type: 'review',
    name: 'api-contract',
    description: 'Routes and webhooks answer as their Answers say, with an error code on every failure.',
    project: PROJECT,
    kind: 'agentic',
    model: 'sonnet',
    effort: 'medium',
    instructions: 'For each changed route or webhook handler, compare its status codes and response shapes with the Answer. Every failure returns a code a caller can branch on.',
    steps: [],
    files: [],
  },
  {
    type: 'publish',
    name: 'feature',
    description: 'A new feature, shipped through dev to prod.',
    project: PROJECT,
    ...mechanical,
    steps: [
      { type: 'run', text: 'git push origin HEAD:dev' },
      { type: 'run', text: 'gh pr create --base prod --head dev --title "$B_AIDE_TITLE" --body "$B_AIDE_SUMMARY"' },
      { type: 'confirm', text: 'Get the PR approved and merged.' },
      { type: 'run', text: 'git fetch origin && git merge --no-ff origin/prod' },
    ],
  },
  {
    type: 'publish',
    name: 'hotfix',
    description: 'An urgent fix, pushed straight to prod.',
    project: PROJECT,
    ...mechanical,
    steps: [
      { type: 'confirm', text: 'Ship now?' },
      { type: 'run', text: 'git push origin HEAD:prod' },
    ],
  },
]

/**
 * TEMPORARY: placeholder rules until they're read from each project's `b-aide/rules/` and
 * `~/.b-aide/rules/`. Project rules are placed in the first known project, and dropped when
 * there is none.
 */
export function useSampleRules(): Rule[] {
  const { status } = useStatus()
  const first = status?.projects[0]?.dir
  return SAMPLE_RULES.flatMap((rule) =>
    rule.project === PROJECT ? (first ? [{ ...rule, project: first }] : []) : [rule],
  )
}
