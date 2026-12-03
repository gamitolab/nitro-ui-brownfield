import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { LinkRecord } from './platform'

/** Where `nuib link` records its links: `<project>/.nuib/links.json`. */
export const linksFile = (project: string) => join(project, '.nuib', 'links.json')

export async function readLinks(project: string): Promise<LinkRecord[]> {
  try {
    return JSON.parse(await readFile(linksFile(project), 'utf8')) as LinkRecord[]
  } catch {
    return []
  }
}

/**
 * The refusal of `nuib package --variant release` and `nuib publish` while links are recorded: a
 * linked app builds from this machine's artifact in every build type, release included, so a release build or a
 * publication must not happen until the link is cleared. Undefined when nothing is linked.
 */
export async function linkRefusal(project: string, command: string): Promise<string | undefined> {
  const links = await readLinks(project)
  if (links.length === 0) return undefined
  const list = links.map((link) => `${link.target} (${link.platform}, ${link.variant} variant from ${link.artifact})`).join('; ')
  const clear = links.map((link) => `nuib unlink ${link.target}`).join('; ')
  return (
    `${command} refuses while ${links.length === 1 ? 'a link is' : `${links.length} links are`} recorded in .nuib/links.json: ${list}. ` +
    "A linked app builds from this machine's artifact, not from its published dependency, in every build type. " +
    `Clear ${links.length === 1 ? 'it' : 'them'} with: ${clear} (a link a nuib dev ios|android left behind is also cleared by the next nuib dev).`
  )
}

/** Replaces the links file with `links` (the one writer of the record). */
export async function writeLinks(project: string, links: LinkRecord[]): Promise<void> {
  await mkdir(dirname(linksFile(project)), { recursive: true })
  await writeFile(linksFile(project), `${JSON.stringify(links, null, 2)}\n`)
}

/** Removes the record of the native project `record` links (after its platform's unlink undid the change). */
export async function removeLink(project: string, record: LinkRecord): Promise<void> {
  await writeLinks(
    project,
    (await readLinks(project)).filter((link) => link.project !== record.project),
  )
}

/** Records `record`, replacing an earlier link of the same native project. */
export async function recordLink(project: string, record: LinkRecord): Promise<void> {
  const links = (await readLinks(project)).filter((link) => link.project !== record.project)
  await writeLinks(project, [...links, record])
}
