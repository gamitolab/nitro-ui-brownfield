// Makes the process report itself as Linux (process.platform). No product code reads a switch for this.
//
// - One spawned CLI: `bun --preload test/as-linux.ts src/cli.ts ...` (host-system.test.ts, link-refusal.test.ts).
// - The whole suite, every Bun and Node process it starts included:
//     BUN_OPTIONS="--preload=$PWD/test/as-linux.ts" NODE_OPTIONS="--import=$PWD/test/as-linux.ts" bun test
//   Write `--preload=<path>` with the equals sign: Bun reads `--preload <path>` in BUN_OPTIONS as a preload followed
//   by a script name, so `bun test` and `bun install` would run package scripts instead.
Object.defineProperty(process, 'platform', { value: 'linux' })
