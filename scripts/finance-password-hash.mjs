#!/usr/bin/env node
// Creates the value for FINANCE_ADMIN_PASSWORD_HASH.
//
//   node scripts/finance-password-hash.mjs
//
// Asks for the password twice (nothing is shown as you type) and prints the
// hash. Put the printed line in the server's environment variables. The
// password itself is never stored anywhere.
//
// Same format as lib/finance/password.ts:
//   scrypt:<N>:<r>:<p>:<salt base64url>:<hash base64url>

import { randomBytes, scryptSync } from 'node:crypto';
import readline from 'node:readline';

const N = 16384;
const R = 8;
const P = 1;

function ask(prompt) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    // Hide what is typed.
    rl._writeToOutput = (s) => {
      if (s.includes(prompt)) rl.output.write(prompt);
    };
    rl.question(prompt, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
  });
}

const fromArg = process.argv[2];
let password;
if (fromArg) {
  console.warn('Warning: a password given on the command line can end up in your shell history.');
  password = fromArg;
} else {
  password = await ask('Finance password: ');
  const again = await ask('Same password again: ');
  if (password !== again) {
    console.error('The two passwords do not match.');
    process.exit(1);
  }
}

if (!password || password.length < 10) {
  console.error('Use at least 10 characters.');
  process.exit(1);
}

const salt = randomBytes(16);
const hash = scryptSync(password, salt, 32, { N, r: R, p: P });
const value = ['scrypt', N, R, P, salt.toString('base64url'), hash.toString('base64url')].join(':');

console.log('\nAdd this to the staging environment:\n');
console.log(`FINANCE_ADMIN_PASSWORD_HASH=${value}`);
console.log('');
