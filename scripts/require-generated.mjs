/* Runs before `npm run check` and `npm test`. Both read files that are not
   in git: the tsconfig svelte-kit writes and the compiled message catalogue.
   Without them the failure is a resolver error in hundreds of files, so stop
   here and say which command makes them. */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const generated = ['node_modules/$app/tsconfig.json', 'src/lib/paraglide/messages.js'];
const missing = generated.filter((file) => !existsSync(resolve(file)));
if (missing.length > 0) {
  console.error(`Generated files are missing (${missing.join(', ')}). Run \`npx svelte-kit sync && node scripts/paraglide.mjs\`, or \`npm run build\`, then try again.`);
  process.exit(1);
}
