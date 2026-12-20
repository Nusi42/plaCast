#!/usr/bin/env node
// `npm run check`, as a step of the pre-push hook (scripts/lib/push-plan.mjs).
import { spawnSync } from "node:child_process";

const result = spawnSync("npm", ["run", "check"], { stdio: "inherit", shell: true });
process.exitCode = result.status ?? 1;
