import type { CopyChoices, CopyDirection } from '../../shared/api-types'
import { isDirectory } from '../config'
import { copyItems, copyPlan } from './copy'
import { libraryStatus, setRemote, sync } from './repo'

/** Your library's routes (planning/pipeline-build.md, chunk 12): its status, remote and Sync, and copying both ways. */

type Body = { remote?: string; direction?: CopyDirection; project?: string; kind?: 'pipeline' | 'pipe'; id?: string; choices?: CopyChoices }

function copyArgs(body: Body): [CopyDirection, string, 'pipeline' | 'pipe', string] {
  if (body.direction !== 'to-library' && body.direction !== 'to-project') throw Object.assign(new Error('`direction` must be to-library or to-project.'), { status: 400 })
  if (!body.project || !isDirectory(body.project)) throw Object.assign(new Error('No such project.'), { status: 400 })
  if (body.kind !== 'pipeline' && body.kind !== 'pipe') throw Object.assign(new Error('`kind` must be pipeline or pipe.'), { status: 400 })
  return [body.direction, body.project, body.kind, body.id ?? '']
}

export async function handleLibraryRoute(route: string, readBody: () => Promise<Body>, send: (status: number, body: unknown) => void): Promise<boolean> {
  switch (route) {
    case 'GET /api/library':
      send(200, await libraryStatus())
      return true
    case 'POST /api/library/remote':
      send(200, await setRemote((await readBody()).remote ?? ''))
      return true
    case 'POST /api/library/sync':
      send(200, await sync())
      return true
    case 'POST /api/library/plan':
      send(200, await copyPlan(...copyArgs(await readBody())))
      return true
    case 'POST /api/library/copy': {
      const body = await readBody()
      send(200, await copyItems(...copyArgs(body), body.choices ?? {}))
      return true
    }
  }
  return false
}
