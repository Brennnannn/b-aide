import { accountsSection } from './sections/accounts-section'
import { agentsSection } from './sections/agents-section'
import { escalationSection, generalSection, limitsSection } from './sections/general-sections'
import { projectsSection } from './sections/projects-section'
import { keybindsSection } from './sections/keybinds-section'
import { librarySection } from './sections/library-section'
import { promptsSection } from './sections/prompts-section'
import { dataSection, gitSection, notificationsSection } from './sections/system-sections'
import type { SettingsSection } from './settings-section'

/** Every section of the Settings page, in order. Its nav and its page are both built from this list. */
export const SETTINGS_SECTIONS: SettingsSection[] = [
  generalSection,
  projectsSection,
  escalationSection,
  accountsSection,
  agentsSection,
  librarySection,
  limitsSection,
  keybindsSection,
  promptsSection,
  notificationsSection,
  gitSection,
  dataSection,
]

/** The sections first-run setup (`/setup`) shows, in order: the minimum B-aide needs, then Git. */
export const SETUP_SECTIONS: SettingsSection[] = [projectsSection, accountsSection, gitSection]
