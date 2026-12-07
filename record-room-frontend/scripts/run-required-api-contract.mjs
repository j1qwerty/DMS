import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const isWindows = process.platform === 'win32';
const result = spawnSync(
  isWindows ? 'pnpm.cmd' : 'pnpm',
  ['exec', 'vitest', 'run', 'tests/api-contract.test.ts'],
  {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    env: { ...process.env, VITE_REQUIRE_LIVE_API: 'true' },
    shell: isWindows,
    stdio: 'inherit',
  },
);

if (result.error) {
  console.error(`[contract] Could not start Vitest: ${result.error.message}`);
  process.exit(1);
}

process.exit(result.status ?? 1);
