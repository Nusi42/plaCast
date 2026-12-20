#!/usr/bin/env node
// Sets up a checkout's role and hooks (CONTRIBUTING.md, "Checkouts and pushes"):
//
//   node scripts/checkout-role.mjs guard-master [dir]  mark the master
//       (PLACAST_CHECKOUT_ROLE=master in its .env.local) and turn its hooks on
//   node scripts/checkout-role.mjs hooks [dir]         turn the tracked hooks on
//       (core.hooksPath = .githooks); `npm ci` / `npm install` run it
//   node scripts/checkout-role.mjs role [dir]          print master, work or plain
//
// `dir` defaults to the current directory.
import { checkoutRoot, guardMaster, installHooks } from "./lib/checkout-role.mjs";
import { checkoutRole } from "./lib/push-plan.mjs";

const USAGE = "usage: node scripts/checkout-role.mjs guard-master|hooks|role [dir]";

const [command, dir = process.cwd()] = process.argv.slice(2);
try {
  const root = checkoutRoot(dir);
  if (command === "guard-master") {
    guardMaster(root);
    console.log(`checkout-role: ${root} is the master; its hooks are on.`);
  } else if (command === "hooks") {
    installHooks(root);
  } else if (command === "role") {
    console.log(checkoutRole(root));
  } else {
    console.error(USAGE);
    process.exitCode = 1;
  }
} catch (error) {
  // `npm install` from a source archive has no git checkout: no hooks then.
  if (command === "hooks") process.exitCode = 0;
  else {
    console.error(`checkout-role: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
