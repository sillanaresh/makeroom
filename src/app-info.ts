import { readFileSync } from 'node:fs';

/** The version comes from package.json, so a release only ever changes one file. */
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };

/** Renaming the tool means changing `name` here and "name" and "bin" in package.json. */
export const APP = {
  name: 'makeroom',
  version: pkg.version,
  dataDir: '.makeroom',
};
