import { useNavigate } from 'react-router-dom'
import { ArrowRight } from 'lucide-react'
import { Button } from '@ui'
import { useStatus } from '../../lib/status-context'
import { SettingsForm, SettingsSections } from '../settings/settings-section'
import { SETUP_SECTIONS } from '../settings/settings-sections'

/**
 * First-run setup (`/setup`): the sections of Settings B-aide needs before it can run, in a
 * column (`SETUP_SECTIONS`), each showing its setup subset. It edits the same settings as the
 * Settings page and saves the same way. Reached by redirect whenever something's missing;
 * Continue opens Endeavors once a project is set up and an account is connected.
 */
export function SetupPage() {
  const { status, error } = useStatus()
  const navigate = useNavigate()

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-3xl mx-auto p-4 sm:p-8 flex flex-col gap-10">
        <div>
          <h1 className="text-2xl font-semibold">Setup</h1>
          <p className="text-text-muted">
            {status && !status.ready ? 'B-aide needs a project and an account before it can run.' : 'Everything B-aide needs is in place.'}
          </p>
        </div>

        {error && <p className="text-sm text-error">Couldn't reach the local API: {error}</p>}

        {status ? (
          <SettingsForm className="flex flex-col gap-10">
            <SettingsSections sections={SETUP_SECTIONS} surface="setup" />
          </SettingsForm>
        ) : (
          <p className="text-text-muted">Checking…</p>
        )}

        <div className="flex flex-col gap-1 pb-8">
          <Button scheme="primary" onClick={() => navigate('/')} disabled={!status?.ready} className="self-start gap-2">
            Continue
            <ArrowRight className="h-4 w-4" />
          </Button>
          {status && !status.ready && (
            <p className="text-xs text-text-muted">
              {!status.auth?.loggedIn ? 'Connect a Claude account to continue.' : 'Set up a project to continue.'}
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
