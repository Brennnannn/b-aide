// Bundles the Electron main process (electron/main.ts plus the server/ code it serves) into
// dist-electron/main.js. Vite and Electron stay external: Electron provides itself, and Vite
// is only imported in dev, from node_modules.
import { build } from 'esbuild'

await build({
  entryPoints: ['electron/main.ts'],
  outfile: 'dist-electron/main.js',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: true,
  external: ['electron', 'vite'],
  logLevel: 'warning',
})

// B-aide's MCP server, started by every agent session (server/mcp/stdio.ts). Self-contained:
// it's run with Electron's own runtime as Node, so it can't import anything from node_modules.
await build({
  entryPoints: ['server/mcp/stdio.ts'],
  outfile: 'dist-electron/mcp.js',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  logLevel: 'warning',
})
