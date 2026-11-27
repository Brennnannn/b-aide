import { useEffect, useState, type ComponentType, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import type { LucideIcon } from 'lucide-react'
import { FormWrapper, navAction, useFormFull, type NavItemData } from '@ui'
import { useSettings } from '../../lib/settings-context'
import { useStatus } from '../../lib/status-context'
import { emptyProject, type Settings } from './settings-model'

/**
 * Where a section is shown. `settings` is the full Settings page. `setup` is first-run setup,
 * which shows a few sections in a column, and each section decides what of itself to show there
 * (Projects shows only what setting a project up needs, for one).
 */
export type SettingsSurface = 'settings' | 'setup'

export type SettingsSectionProps = { surface: SettingsSurface }

/**
 * One section of Settings: what the nav and the section's header show, and the body. Each
 * section file exports one of these beside its component, and a page lists the ones it shows.
 * The nav entries and the page are both built from that one list (`sectionNavItems`,
 * `SettingsSections`), so adding a section is adding it to the list.
 *
 * @example
 * ```tsx
 * export const limitsSection: SettingsSection = {
 *   id: 'limits',
 *   label: 'Limits',
 *   icon: Gauge,
 *   description: 'How much runs at once, and what it may spend.',
 *   Component: LimitsSection,
 * }
 * ```
 */
export type SettingsSection = {
  /** Its anchor: `/settings#<id>`. */
  id: string
  label: string
  icon: LucideIcon
  description?: string
  /** On the setup surface: a different description, and whether it can be skipped. */
  setup?: { description?: string; optional?: boolean }
  Component: ComponentType<SettingsSectionProps>
}

/** The DOM id of a section's element on the page. */
export const sectionElementId = (id: string) => `settings-${id}`

/** Scrolls the page to a section and records it in the URL's hash, so a reload lands there too. */
export function scrollToSection(id: string, behavior: ScrollBehavior = 'smooth') {
  document.getElementById(sectionElementId(id))?.scrollIntoView({ behavior, block: 'start' })
  history.replaceState(history.state, '', `#${id}`)
}

/** The sections as `InnerNav` items, each scrolling the page to its section. */
export function sectionNavItems(sections: SettingsSection[]): NavItemData[] {
  return sections.map(({ id, label, icon: Icon }) => navAction({ label, icon: <Icon />, onClick: () => scrollToSection(id) }))
}

/**
 * The sections in a column, each under its header, inside the settings form (`SettingsForm`).
 * On `setup`, headers are numbered and say which are optional. Lands on the section the URL's
 * hash names.
 */
export function SettingsSections({ sections, surface }: { sections: SettingsSection[]; surface: SettingsSurface }) {
  const { hash } = useLocation()

  useEffect(() => {
    if (hash) scrollToSection(hash.slice(1), 'instant')
  }, [])

  return sections.map((section, i) => {
    const { id, label, description, setup, Component } = section
    const shownDescription = surface === 'setup' ? (setup?.description ?? description) : description
    return (
      <section key={id} id={sectionElementId(id)} className="scroll-mt-4 flex flex-col gap-4">
        <div className="flex flex-col gap-1 border-b border-trim pb-2">
          <h2 className="text-lg font-semibold">
            {surface === 'setup' && <span className="text-text-muted">{i + 1}. </span>}
            {label}
            {surface === 'setup' && setup?.optional && <span className="ml-2 text-sm font-normal text-text-muted">Optional</span>}
          </h2>
          {shownDescription && <p className="text-sm text-text-muted">{shownDescription}</p>}
        </div>
        <Component surface={surface} />
      </section>
    )
  })
}

/**
 * The settings form every section edits, saving each change as it's made. Seeded once per
 * settings revision (an import bumps it), with projects B-aide already knows added to the list.
 * Renders nothing until the first status has loaded.
 */
export function SettingsForm({ className, children }: { className?: string; children: ReactNode }) {
  const { settings, revision } = useSettings()
  const { status } = useStatus()

  const [seed, setSeed] = useState<{ revision: number; form: Settings } | null>(null)
  if (status && seed?.revision !== revision) {
    const known = new Set(settings.projects.map((p) => p.path))
    const added = status.projects.filter((p) => !known.has(p.dir)).map((p) => ({ ...emptyProject(), path: p.dir, name: p.name }))
    setSeed({ revision, form: { ...settings, projects: [...settings.projects, ...added] } })
  }

  if (!seed) return null

  return (
    <FormWrapper<Settings> key={seed.revision} initial={seed.form} className={className} onSubmit={() => {}}>
      <AutoSave />
      {children}
    </FormWrapper>
  )
}

/** Saves the form whenever it changes. */
function AutoSave() {
  const { form } = useFormFull<Settings>()
  const { saveSettings } = useSettings()
  useEffect(() => saveSettings(form), [form])
  return null
}
