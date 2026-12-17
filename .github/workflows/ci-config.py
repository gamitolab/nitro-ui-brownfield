"""Reads ci-config.json, the single source of CI paths, names, commands and versions.

python3 -I ci-config.py env                  KEY=VALUE lines for $GITHUB_ENV
python3 -I ci-config.py packages             JSON array of {"id", "dir"} for a job matrix
python3 -I ci-config.py publishable          one publishable package directory per line, in the order of the
                                             config: a package comes after the packages it builds against
python3 -I ci-config.py changes <group>...   reads changed paths on stdin, prints <group>=true|false
python3 -I ci-config.py changes --all <group>...   prints <group>=true for every group

A string may reference another env key as ${KEY}. An entry that references an empty key is dropped,
so a placeholder such as PATCHES_DIR="" never turns into a match-everything prefix.
"""

import json
import pathlib
import re
import sys

CONFIG = pathlib.Path(__file__).with_name("ci-config.json")
REFERENCE = re.compile(r"\$\{([A-Z0-9_]+)\}")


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


def main(argv):
    if not argv:
        fail("usage: ci-config.py env|packages|publishable|changes [--all] <group>...")
    data, env = load()
    mode, args = argv[0], argv[1:]
    if mode == "env":
        for key, value in env.items():
            print(f"{key}={value}")
    elif mode in ("packages", "publishable"):
        packages = []
        for entry in data["packages"]:
            directory = expand(entry["dir"], env)
            if directory is None:
                fail(f"package {entry['id']} has an empty directory")
            packages.append({"id": entry["id"], "dir": directory, "publish": entry.get("publish", False)})
        if mode == "packages":
            print(json.dumps([{"id": p["id"], "dir": p["dir"]} for p in packages], separators=(",", ":")))
        else:
            for p in packages:
                if p["publish"]:
                    print(p["dir"])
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
