export const SITE_URL = "https://fanficbinder.com";

/** For public page paths from the route registry or known page destinations. */
export function getCanonicalPath(path: string): string {
  const pathname = path.split(/[?#]/, 1)[0];
  if (pathname === "/") return "/";

  const routePath = pathname.replace(/\/+$/, "");
  if (!/^\/[a-z0-9-]+(?:\/[a-z0-9-]+)*$/.test(routePath) || /^\/(?:api|assets)(?:\/|$)/.test(routePath)) {
    throw new Error("Expected a public page path");
  }
  return `${routePath}/`;
}

export function getCanonicalPageUrl(path: string): string {
  return `${SITE_URL}${getCanonicalPath(path)}`;
}
