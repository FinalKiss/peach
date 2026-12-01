// Fails if any NEXT_PUBLIC_ variable name in the repo looks like a secret.
// Service-role keys, payment secrets and encryption keys must never reach a browser bundle.
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const forbidden = /NEXT_PUBLIC_[A-Z0-9_]*(SERVICE_ROLE|SECRET|PRIVATE|TOKEN_KEY|ACCESS_TOKEN|WEBHOOK|PASSWORD|SK_)/;
const files = execSync('git ls-files', { encoding: 'utf8' })
  .split('\n')
  .filter((f) => /\.(ts|tsx|js|mjs|json|example|ya?ml)$/.test(f) && !f.endsWith('check-public-env.mjs'));

let failed = false;
for (const file of files) {
  const text = readFileSync(file, 'utf8');
  const match = text.match(forbidden);
  if (match) {
    console.error(`${file}: forbidden public variable ${match[0]}`);
    failed = true;
  }
}
if (failed) process.exit(1);
console.log(`Checked ${files.length} files: no secret-looking NEXT_PUBLIC_ variables.`);
