// Sibling Docs: src/README.md | Decisions: src/DECISIONS.md

/**
 * Single source of truth for the packaged version string.
 *
 * Why this file exists: the cheap search fallback used to advertise
 * "blowsh-mcp/2.3.2" while the package was 2.9.2, so outbound traffic lied
 * about the client. Two literals in two files is a drift bug by construction,
 * so the literal lives here once and `tests/version-single-source-tests.ts`
 * asserts it equals `package.json`. If that test ever fails, bump this file,
 * not the test.
 */
export const VERSION = "2.10.2";

/**
 * Outbound User-Agent for every direct-axios request (cheap search fallback,
 * sitemap XML, robots.txt, Wayback). Server operators use it to attribute
 * traffic, so it must always report the version actually running.
 */
export const USER_AGENT = `blowsh-mcp/${VERSION}`;
