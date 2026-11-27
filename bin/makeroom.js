#!/usr/bin/env node
// Checked before anything else loads, so an old Node.js gets a clear message instead of a crash.
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 20 || (major === 20 && minor < 11)) {
  console.error(`makeroom needs Node.js 20.11 or newer. This Mac has ${process.versions.node}.`);
  console.error('Update it with: brew install node');
  process.exit(1);
}

import('../dist/cli.js')
  .then((m) => m.main(process.argv.slice(2)))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
