/** Hosts a registry URL may point at. Anything else is refused. */
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

export class LocalRegistryError extends Error {}

/**
 * Parses a registry URL and refuses anything that is not plain http(s) on the
 * loopback interface. Returns the URL normalized with a trailing slash.
 */
export function assertLocalRegistry(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new LocalRegistryError(`"${raw}" is not a local registry: not a valid URL`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new LocalRegistryError(`"${raw}" is not a local registry: protocol ${url.protocol}`);
  }
  if (url.username || url.password) {
    throw new LocalRegistryError(`"${raw}" is not a local registry: credentials in the URL`);
  }
  if (!LOCAL_HOSTS.has(url.hostname)) {
    throw new LocalRegistryError(
      `"${raw}" is not a local registry: host ${url.hostname} is not 127.0.0.1, localhost or [::1]`,
    );
  }
  url.search = "";
  url.hash = "";
  if (!url.pathname.endsWith("/")) url.pathname += "/";
  return url;
}
