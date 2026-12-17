"""Reads ci-config.json, the single source of CI paths, names, commands and versions.

python3 -I ci-config.py env                  KEY=VALUE lines for $GITHUB_ENV
python3 -I ci-config.py packages             JSON array of {"id", "dir"} for a job matrix
python3 -I ci-config.py publishable          one publishable package directory per line, in the order of the
                                             config: a package comes after the packages it builds against
python3 -I ci-config.py changes <group>...   reads changed paths on stdin, prints <group>=true|false
python3 -I ci-config.py changes --all <group>...   prints <group>=true for every group
python3 -I ci-config.py audit-flags          pack audit arguments, one per line: --allow-nitrogen-imports and the
                                             name of each package whose entry has "allowNitrogenImports": true
python3 -I ci-config.py release-check [--tag <tag>]
                                             exits 1, naming every mismatch, unless every publishable package pins
                                             every other publishable package it depends on (dependencies,
                                             peerDependencies, optionalDependencies) to one exact version: with a
                                             tag, the tag's version, which must also be every publishable package's
                                             version; without one, the version that package has in the repository
python3 -I ci-config.py unpublished          one publishable package directory per line, in the same order, leaving
                                             out each package whose exact version `npm view` finds on the registry

Package directories are relative to the repository root, which is two folders above this file.

A string may reference another env key as ${KEY}. An entry that references an empty key is dropped,
so a placeholder such as PATCHES_DIR="" never turns into a match-everything prefix.
"""

import json
import pathlib
import re
import subprocess
import sys

CONFIG = pathlib.Path(__file__).with_name("ci-config.json")
ROOT = CONFIG.parent.parent.parent
REFERENCE = re.compile(r"\$\{([A-Z0-9_]+)\}")
DEPENDENCY_FIELDS = ("dependencies", "peerDependencies", "optionalDependencies")


def fail(message):
    print(f"ci-config: {message}", file=sys.stderr)
    sys.exit(2)


def load():
    data = json.loads(CONFIG.read_text())
    raw = data["env"]
    resolved = {}

    def resolve(key, seen=()):
        if key in resolved:
            return resolved[key]
        if key not in raw:
            fail(f"unknown key {key}")
        if key in seen:
            fail(f"reference cycle at {key}")
        value = REFERENCE.sub(lambda m: resolve(m.group(1), seen + (key,)), raw[key])
        if "\n" in value:
            fail(f"{key} must be a single line")
        resolved[key] = value
        return value

    for key in raw:
        resolve(key)
    return data, resolved


def expand(text, env):
    """Expands ${KEY}; returns None when a referenced key is empty or unknown."""
    keys = REFERENCE.findall(text)
    if any(not env.get(key) for key in keys):
        return None
    return REFERENCE.sub(lambda m: env[m.group(1)], text)


def read_manifests(packages):
    """Adds each package's manifest, name and version, read from its own package.json."""
    for package in packages:
        path = ROOT / package["dir"] / "package.json"
        try:
            manifest = json.loads(path.read_text())
        except (OSError, ValueError) as error:
            fail(f"cannot read {package['dir']}/package.json: {error}")
        for key in ("name", "version"):
            if not isinstance(manifest.get(key), str) or not manifest[key]:
                fail(f"{package['dir']}/package.json has no {key}")
        package.update(manifest=manifest, name=manifest["name"], version=manifest["version"])
    return packages


def release_errors(packages, tag):
    """Every reason not to release `packages` (publishable, with manifests) under `tag`; `tag` may be empty."""
    errors = []
    tag_version = tag[1:] if tag.startswith("v") else tag
    if tag:
        for package in packages:
            if package["version"] != tag_version:
                errors.append(f"release tag {tag} (version {tag_version}) does not match {package['name']} (version {package['version']})")
    versions = {package["name"]: package["version"] for package in packages}
    for package in packages:
        for field in DEPENDENCY_FIELDS:
            dependencies = package["manifest"].get(field)
            if not isinstance(dependencies, dict):
                continue
            for dependency, pin in dependencies.items():
                if dependency not in versions or dependency == package["name"]:
                    continue
                expected = tag_version if tag else versions[dependency]
                source = f"release tag {tag}" if tag else f"{dependency} in this repository"
                if pin != expected:
                    errors.append(f'{package["name"]}: {field}.{dependency} is "{pin}", but it must be exactly "{expected}", the version of {source}')
    return errors


def on_registry(name, version):
    """True when `npm view` answers with exactly this version, False when it answers not found; anything else stops."""
    spec = f"{name}@{version}"
    try:
        result = subprocess.run(["npm", "view", spec, "version"], capture_output=True, text=True)
    except OSError as error:
        print(f"ci-config: cannot tell whether {spec} is on the public registry: {error}", file=sys.stderr)
        sys.exit(1)
    if result.returncode == 0:
        return result.stdout.strip() == version
    if "E404" in result.stderr:
        return False
    detail = result.stderr.strip().splitlines()[0] if result.stderr.strip() else f"npm view exited {result.returncode}"
    print(f"ci-config: cannot tell whether {spec} is on the public registry: {detail}", file=sys.stderr)
    sys.exit(1)


def main(argv):
    if not argv:
        fail("usage: ci-config.py env|packages|publishable|audit-flags|release-check [--tag <tag>]|unpublished|changes [--all] <group>...")
    data, env = load()
    mode, args = argv[0], argv[1:]
    if mode == "env":
        for key, value in env.items():
            print(f"{key}={value}")
    elif mode in ("packages", "publishable", "audit-flags", "release-check", "unpublished"):
        packages = []
        for entry in data["packages"]:
            directory = expand(entry["dir"], env)
            if directory is None:
                fail(f"package {entry['id']} has an empty directory")
            packages.append({
                "id": entry["id"],
                "dir": directory,
                "publish": entry.get("publish", False),
                "allowNitrogenImports": entry.get("allowNitrogenImports", False),
            })
        publishable = [p for p in packages if p["publish"]]
        if mode == "packages":
            print(json.dumps([{"id": p["id"], "dir": p["dir"]} for p in packages], separators=(",", ":")))
        elif mode == "publishable":
            for p in publishable:
                print(p["dir"])
        elif mode == "audit-flags":
            for p in read_manifests([p for p in packages if p["allowNitrogenImports"] is True]):
                print("--allow-nitrogen-imports")
                print(p["name"])
        elif mode == "release-check":
            if args[:1] == ["--tag"] and len(args) == 2:
                tag = args[1]
            elif not args:
                tag = ""
            else:
                fail("usage: ci-config.py release-check [--tag <tag>]")
            errors = release_errors(read_manifests(publishable), tag)
            for error in errors:
                print(error, file=sys.stderr)
            if errors:
                sys.exit(1)
        else:
            # Ask about every package before printing any directory: a registry answer that cannot be read prints none.
            pending = []
            for p in read_manifests(publishable):
                if on_registry(p["name"], p["version"]):
                    print(f"{p['name']}@{p['version']} is already on the public registry; it is not published again", file=sys.stderr)
                else:
                    pending.append(p["dir"])
            for directory in pending:
                print(directory)
    elif mode == "changes":
        everything = "--all" in args
        groups = [g for g in args if g != "--all"]
        changes = data["changes"]
        shared = [p for p in (expand(t, env) for t in changes.get("shared", [])) if p]
        changed = [] if everything else [line.strip() for line in sys.stdin if line.strip()]
        for group in groups:
            if group not in changes:
                fail(f"unknown change group {group}")
            prefixes = shared + [p for p in (expand(t, env) for t in changes[group]) if p]
            hit = everything or any(path == p.rstrip("/") or path.startswith(p) for path in changed for p in prefixes)
            print(f"{group}={'true' if hit else 'false'}")
    else:
        fail(f"unknown mode {mode}")


if __name__ == "__main__":
    main(sys.argv[1:])
