// Collects what the Raspberry Pi needs in agent/pi/out: the compiled agent and its libraries, which are plain JavaScript.
import { execFileSync } from 'node:child_process'
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url)), agent = join(here, '..'), out = join(here, 'out'), app = join(out, 'app')
rmSync(out, { recursive: true, force: true }); mkdirSync(join(app, 'node_modules'), { recursive: true })
execFileSync(process.execPath, [createRequire(import.meta.url).resolve('typescript/bin/tsc'), '-p', join(agent, 'tsconfig.build.json'), '--outDir', join(app, 'dist')], { stdio: 'inherit' })
const pkg = JSON.parse(readFileSync(join(agent, 'package.json'), 'utf8')), todo = Object.keys(pkg.dependencies), seen = new Set()
writeFileSync(join(app, 'package.json'), JSON.stringify({ name: pkg.name, private: true, type: 'module' }))
while (todo.length) {
  const name = todo.pop()
  if (seen.has(name)) continue
  seen.add(name)
  const from = [join(agent, 'node_modules', name), join(agent, '..', 'node_modules', name)].find((p) => existsSync(p))
  if (!from) throw new Error(`${name} is not installed. Run install.bat first.`)
  if (readdirSync(from, { recursive: true }).some((f) => String(f).endsWith('.node'))) throw new Error(`${name} contains Windows code and cannot be copied to a Raspberry Pi.`)
  cpSync(from, join(app, 'node_modules', name), { recursive: true, filter: (p) => !p.slice(from.length).includes('node_modules') })
  todo.push(...Object.keys(JSON.parse(readFileSync(join(from, 'package.json'), 'utf8')).dependencies ?? {}))
}
for (const f of ['install.sh', 'uninstall.sh', 'setup-local-speedtest.sh', 'homenoc-agent.service']) copyFileSync(join(here, f), join(out, f))
console.log(`Packed with ${[...seen].sort().join(', ')}`)
