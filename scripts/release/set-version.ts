#!/usr/bin/env bun
// Sets the release version in every place that states it, so a version change is one command:
//
//   bun scripts/release/set-version.ts 0.2.0
//   bun install    # updates bun.lock with the new pins
//
// It writes:
// - the version of every publishable package (ci-config.py publishable);
// - every exact pin on a publishable package in the workspace's package.json files (the root, packages/*,
//   examples/*); the showcase is left out, because it installs the published packages from npm;
// - the install commands of the Markdown guides (`<package>@<version>`), the preview sentence of the package
//   READMEs and the `nuib --version` sample output.
// The website reads the version from the library's package.json, so it follows without an edit.
//
// `ci-config.py release-check --tag v<version>` then checks the packages and their pins.

import { readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';

const SEMVER = /^\d+\.\d+\.\d+$/;
const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'] as const;
const LEFT_OUT = 'examples/showcase';

const root = join(import.meta.dir, '..', '..');
const version = process.argv[2];
if (!version || !SEMVER.test(version)) {
  console.error('usage: bun scripts/release/set-version.ts <major.minor.patch>');
  process.exit(1);
}

const publishable = Bun.spawnSync(['python3', '-I', '.github/workflows/ci-config.py', 'publishable'], { cwd: root });
if (publishable.exitCode !== 0) {
  console.error(publishable.stderr.toString());
  process.exit(1);
}
const publishableDirs = publishable.stdout.toString().split('\n').filter(Boolean);
const names = new Set(publishableDirs.map((dir) => readJson(join(root, dir, 'package.json')).name as string));

const changed: string[] = [];

function readJson(path: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function write(path: string, before: string, after: string) {
  if (after === before) return;
  writeFileSync(path, after);
  changed.push(relative(root, path));
}

/** The workspace's own package.json files, outside the showcase. */
function workspaceManifests(): string[] {
  const manifests = [join(root, 'package.json')];
  for (const parent of ['packages', 'examples']) {
    for (const entry of readdirSync(join(root, parent), { withFileTypes: true })) {
      const path = join(root, parent, entry.name, 'package.json');
      if (entry.isDirectory() && existsSync(path) && !relative(root, path).startsWith(LEFT_OUT)) manifests.push(path);
    }
  }
  return manifests;
}

// package.json: edit the text, so the file keeps its own layout.
for (const path of workspaceManifests()) {
  const before = readFileSync(path, 'utf8');
  const manifest = JSON.parse(before);
  let after = before;
  if (publishableDirs.some((dir) => join(root, dir, 'package.json') === path)) {
    after = after.replace(/^(\s*"version":\s*")\d+\.\d+\.\d+(")/m, `$1${version}$2`);
  }
  for (const field of DEPENDENCY_FIELDS) {
    for (const [name, pin] of Object.entries((manifest[field] ?? {}) as Record<string, string>)) {
      if (!names.has(name) || !SEMVER.test(pin)) continue;
      after = after.replace(new RegExp(`("${name}":\\s*")${pin.replaceAll('.', '\\.')}(")`, 'g'), `$1${version}$2`);
    }
  }
  write(path, before, after);
}

// Markdown guides.
const guides = ['README.md', 'INSTALL.md'];
for (const parent of ['packages', 'examples']) {
  for (const entry of readdirSync(join(root, parent), { withFileTypes: true })) {
    const path = join(parent, entry.name, 'README.md');
    if (entry.isDirectory() && existsSync(join(root, path)) && !path.startsWith(LEFT_OUT)) guides.push(path);
  }
}
const packagePattern = [...names].sort((a, b) => b.length - a.length).map((name) => name.replaceAll('-', '\\-')).join('|');
for (const guide of guides) {
  const path = join(root, guide);
  const before = readFileSync(path, 'utf8');
  const after = before
    .replace(new RegExp(`\\b(${packagePattern})@\\d+\\.\\d+\\.\\d+\\b`, 'g'), `$1@${version}`)
    .replace(/(preview release, version )\d+\.\d+\.\d+/g, `$1${version}`)
    .replace(/(nuib --version\s+# )\d+\.\d+\.\d+/g, `$1${version}`);
  write(path, before, after);
}

console.log(changed.length ? `set ${version} in:\n${changed.map((file) => `  ${file}`).join('\n')}` : `already ${version} everywhere`);
console.log('next: bun install (updates bun.lock), then python3 -I .github/workflows/ci-config.py release-check --tag v' + version);
