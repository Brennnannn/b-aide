import { Frame, useHeaderBumpCtx } from '@ui'
import { InnerNav } from '../../components/nav/inner-nav'
import { SettingsForm, SettingsSections, sectionNavItems } from './settings-section'
import { SETTINGS_SECTIONS } from './settings-sections'

/** The Settings sidebar (`/settings`): one entry per section, each scrolling the page to it. */
export function SettingsNav() {
  return <InnerNav name="Settings" navItems={sectionNavItems(SETTINGS_SECTIONS)} />
}

/**
 * Every setting on one long page, a section per entry in `SETTINGS_SECTIONS`. Edits save as
 * you make them; there's no Save button.
 */
export function SettingsPage() {
  const headerBump = useHeaderBumpCtx(true)
  return (
    <Frame format="cornered-end" className={headerBump}>
      <div className="h-full overflow-y-auto">
        <SettingsForm className="max-w-3xl flex flex-col gap-10 pb-[50vh]">
          <h1 className="text-2xl font-semibold">Settings</h1>
          <SettingsSections sections={SETTINGS_SECTIONS} surface="settings" />
        </SettingsForm>
      </div>
    </Frame>
  )
}
