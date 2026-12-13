import { createBrowserRouter, Navigate, RouterProvider } from 'react-router-dom'
import { ScreenSizeProvider, useScreenSize } from '@ui'
import { AppShell } from './components/app-shell'
import { SettingsProvider } from './lib/settings-context'
import { StatusProvider } from './lib/status-context'
import { ChooseProjectPage, ProjectsNav } from './pages/endeavors/projects-nav'
import { EndeavorNav, EndeavorPage } from './pages/endeavors/endeavor-nav'
import { PipelinesIndex, PipelinesPage } from './pages/pipelines/pipeline-page'
import { PipelinesNav } from './pages/pipelines/pipelines-nav'
import { PipePage } from './pages/pipes/pipe-page'
import { PipesNav } from './pages/pipes/pipes-nav'
import { PipesIndex, PipesPage } from './pages/pipes/pipes-page'
import { RuleFormPage } from './pages/rules/rule-form-page'
import { RulesNav } from './pages/rules/rules-nav'
import { RulesIndex, RulesPage } from './pages/rules/rules-page'
import { SettingsNav, SettingsPage } from './pages/settings/settings-page'
import { SetupPage } from './pages/setup/setup-page'

const router = createBrowserRouter([
  {
    path: '/',
    element: <AppShell />,
    children: [
      { index: true, element: <Navigate to="/endeavors" replace /> },
      { path: '/endeavors', element: <ProjectsNav />, children: [{ index: true, element: <ChooseProjectPage /> }] },
      {
        path: '/endeavors/:project',
        element: <EndeavorNav />,
        children: [
          { index: true, element: <EndeavorPage /> },
          { path: ':endeavorId', element: <EndeavorPage /> },
        ],
      },
      {
        path: '/rules',
        element: <RulesNav />,
        children: [
          { index: true, element: <RulesIndex /> },
          { path: 'project/:project', element: <RulesPage /> },
          { path: 'project/:project/new', element: <RuleFormPage /> },
          { path: 'project/:project/:name', element: <RuleFormPage /> },
          { path: 'user', element: <RulesPage /> },
          { path: 'user/new', element: <RuleFormPage /> },
          { path: 'user/:name', element: <RuleFormPage /> },
        ],
      },
      {
        path: '/pipes',
        element: <PipesNav />,
        children: [
          { index: true, element: <PipesIndex /> },
          { path: 'project/:project', element: <PipesPage /> },
          { path: 'project/:project/new', element: <PipePage /> },
          { path: 'project/:project/:id', element: <PipePage /> },
          { path: 'user', element: <PipesPage /> },
          { path: 'user/new', element: <PipePage /> },
          { path: 'user/:id', element: <PipePage /> },
        ],
      },
      {
        path: '/pipelines',
        element: <PipelinesNav />,
        children: [
          { index: true, element: <PipelinesIndex /> },
          { path: 'project/:project', element: <PipelinesPage /> },
          { path: 'project/:project/:id', element: <PipelinesPage /> },
          { path: 'user', element: <PipelinesPage /> },
          { path: 'user/:id', element: <PipelinesPage /> },
        ],
      },
      { path: '/settings', element: <SettingsNav />, children: [{ index: true, element: <SettingsPage /> }] },
      { path: '/setup', element: <SetupPage /> },
    ],
  },
])

export function App() {
  const size = useScreenSize()

  return (
    <ScreenSizeProvider size={size}>
      <StatusProvider>
        <SettingsProvider>
          <RouterProvider router={router} />
        </SettingsProvider>
      </StatusProvider>
    </ScreenSizeProvider>
  )
}
