# blowsh-mcp

**Model Context Protocol Server for JS-Capable Terminal Browsing with Browsh**

---

## What is blowsh-mcp?

blowsh-mcp is a Model Context Protocol (MCP) server that exposes the power of Browsh—a fully JavaScript-capable terminal browser—to any AI Agent, IDE agent, or MCP client. This project allows your AI to fetch and render any modern web page, including those requiring JavaScript, and receive the result as easily-parsed plain text, HTML, or Markdown.

Mnemonic: “blowsh” = Browsh-powered MCP server.

---

## Key Features

- **fetch_web Tool:** Unified tool for readable plain text, HTML, or Markdown extraction (after full JS rendering). Supports CSS `selector` extraction, `max_chars` output caps, `wait_ms` JS-settle polling, plus DonSeTch-parity extras: `focus` (BM25 relevance — cuts tokens 50-80%), `toc`/`section` (cheap outline → targeted section), `must_contain` probe (MATCH/NO-MATCH + excerpts, ~60 tokens), `archive` (Wayback `auto`/`only` resurrection), and `stitch` (follow `rel=next` up to 6 parts, same-host).
- **search_web Tool:** Discover pages via 4 rendered engines (DuckDuckGo HTML, Bing, Brave, Mojeek) fused by cross-engine consensus — plus intent verticals (code→GitHub, paper→arXiv, news→HN, entity→Wikipedia). Supports `query_variants` (parallel alternate formulations), `intent` (auto/web/code/paper/news/entity), `deadline_ms` (hard budget), pagination, and `enrich` (top-3 markdown).
- **crawl_web Tool:** Sitemap-aware crawl — two-phase (map + content), focus-ranked frontier (BM25-lite), Governor pacing, robots.txt, resume tokens (30 min), `since_last` delta, globs (`include`/`exclude`), `same_host`, budgets (`max_pages`/`max_total_chars`/`deadline_s`).
- **extract_links Tool:** List hyperlinks (text + absolute URL) from any JS-rendered page for navigation following.
- **fetch_web_batch Tool:** Fetch up to 10 URLs in one call with per-URL error isolation.
- **SSRF guard:** Refuses requests to loopback, private, link-local, or reserved addresses (DNS-resolved), protecting the server-side browser.
- **AI-optimized tool documentation:** Inputs, outputs, and illustrated use-cases designed for seamless agent automation. Tools throw structured errors with HTTP status codes (`isError` in MCP responses).
- **Robust Browsh management:** Launches Browsh once, keeps it running, reuses a RAM/CPU-light singleton, graceful shutdown on exit.
- **In-memory render cache with TTL:** Repeated fetches are served instantly without re-rendering.
- **Designed for PaaS, Cloud, Local AI tools, and IDE agents.**

---

## Links

- [Browsh CLI Browser](https://www.brow.sh/) — The rendering engine.
- [Firefox](https://www.mozilla.org/en-US/firefox/new/) — Required as the backend for Browsh.
- [Model Context Protocol (MCP) Specification](https://github.com/modelcontextprotocol/spec) — The agent/server protocol.

---

## How it Works

1. AI/Agent makes an MCP request: `fetch_web` (single URL, now with focus/toc/section/must_contain/archive/stitch), `search_web` (query + variants/intent), `crawl_web` (seed + budgets), `extract_links` (URL), or `fetch_web_batch` (up to 10 URLs).
2. blowsh-mcp launches Browsh in HTTP server mode (on first use) and reuses it for all later calls.
3. blowsh-mcp requests the raw output from Browsh, using `X-Browsh-Raw-Mode: PLAIN` (for text), `DOM` (for HTML), or fetches HTML and then converts to Markdown; for `crawl_web`, it walks sitemaps + frontier via the same Browsh singleton + sitemap XML over axios.
4. The page (after full JS execution) is returned as terminal plain text, rich HTML DOM, or clean Markdown—AI/agents pick the output type to match downstream processing; crawl returns `{pages, map, queued, skipped, stop}`.
5. Results are cached in memory (TTL) so repeated fetches are instant; every request is SSRF-checked before reaching the browser.

---

## Quick Start (Docker — Prebuilt Image)

The image is published to **GitHub Container Registry** and rebuilt automatically on
every `main` push via GitHub Actions — no host-side Firefox/Browsh/html2markdown needed:

```sh
docker pull ghcr.io/mokhtarabadi/blowsh-mcp:latest
docker run --rm -i ghcr.io/mokhtarabadi/blowsh-mcp:latest
```

> The `-i` flag is mandatory: the MCP server speaks JSON-RPC over stdin/stdout. Keep it
> interactive and pipe requests, or point your MCP client at it (see
> [AI Client Configuration](#mcp-protocol-ai-client-configuration) below).

### Singleton mode (one shared HTTP instance)

For setups where many agent sessions share one server (e.g. opencode
`type: remote`), run a single supervised container instead of one stdio
process per session:

```sh
docker volume create blowsh-profile
docker run -d --name blowsh-singleton --restart unless-stopped \
  -p 127.0.0.1:8107:8107 \
  -v blowsh-profile:/data/browsh-profile \
  -e MCP_TRANSPORT=http -e MCP_HOST=0.0.0.0 -e MCP_PORT=8107 \
  blowsh-mcp:latest
```

Notes: `MCP_HOST=0.0.0.0` is required inside the container (loopback there is
not reachable from the host); the `-p 127.0.0.1:` prefix keeps the published
port on loopback so it never leaves the machine. Health probe:
`GET http://127.0.0.1:8107/health`. MCP endpoint:
`POST http://127.0.0.1:8107/mcp` (stateless streamable HTTP).

---

## Example Usage

**From Claude, Cursor, or any MCP-enabled agent:**

```json
{
  "tool": "search_web",
  "params": { "query": "bitcoin price today", "max_results": 5 }
}
// → Ranked results with URLs + snippets → feed top URL to fetch_web

{
  "tool": "fetch_web",
  "params": { "url": "https://coindesk.com/price/bitcoin/", "type": "plain" }
}
// → Returns readable plain text (live price as text table, etc)

{
  "tool": "fetch_web",
  "params": { "url": "https://coindesk.com/price/bitcoin/", "type": "markdown", "selector": "main", "wait_ms": 3000 }
}
// → Markdown of <main> only, after JS settles ("# Bitcoin Price\n\n| Time | Price | ...")

{
  "tool": "extract_links",
  "params": { "url": "https://example.com", "limit": 20 }
}
// → [{"text": "Learn more", "url": "https://iana.org/domains/example"}, ...]

{
  "tool": "fetch_web_batch",
  "params": { "urls": ["https://a.com", "https://b.com"], "type": "markdown" }
}
// → Per-URL results; a failing page never fails the batch

{
  "tool": "fetch_web",
  "params": { "url": "https://example.com/long-docs", "type": "markdown", "focus": "authentication error handling", "toc": false }
}
// → Only BM25-relevant blocks (50-80% shorter)

{
  "tool": "fetch_web",
  "params": { "url": "https://example.com/article", "type": "markdown", "must_contain": "/CVE-2026-\\d+/" }
}
// → MATCH/NO-MATCH + 3 excerpts (~60 tokens) instead of full page

{
  "tool": "crawl_web",
  "params": { "url": "https://docs.example.com", "mode": "full", "focus": "authentication", "max_pages": 20 }
}
// → {pages:[{url, title, kind, markdown, chars, quality}], map, queued, stop, resume}
```

AI receives:
- With `type: plain`: pure readable text (tables, lists, main body content; ideal for NLP/summarization or terminal context ingestion).
- With `type: html`: the full HTML markup, after all JavaScript. Use for element parsing, link graph construction, complex scrapes, etc.
- With `type: markdown`: a clean Markdown version—best for LLM context chunks, semantic pipelines, and AI-friendly consumption/workflows.
- With `toc: true`: heading outline only (`# Table of Contents`); with `section: "Heading"` that section's markdown.
- With `must_contain`: probe verdict (`MATCH`/`NO-MATCH`) + ≤3 excerpts.
- With `archive: "auto"`: Wayback snapshot labeled with date when live fetch fails.
- With `stitch: true`: stitched multi-page article with `*(part N)*` markers.
- Errors are structured: MCP responses set `isError: true` with a `FetchError` message including the HTTP status when available.

---

## Project Structure

- `src/server.ts` — MCP server exposing tools (5 tools in v2.3.0).
- `src/browshManager.ts` — Launch, monitor, shutdown Browsh.
- `src/tools/fetchWeb.ts` — fetchWeb (plain/html/markdown/pdf; selector/max_chars/wait_ms + focus/toc/section/must_contain/archive/stitch).
- `src/tools/searchWeb.ts` — search_web (DDG+Bing+Brave+Mojeek consensus + intent verticals + query_variants + deadline).
- `src/tools/crawlWeb.ts` — crawl_web (sitemap discovery, frontier BM25-lite, Governor pacing, resume tokens, since_last).
- `src/tools/extractLinks.ts` — extract_links (hyperlinks from rendered DOM).
- `src/tools/fetchWebBatch.ts` — fetch_web_batch (multi-URL, per-URL error isolation).
- `src/tools/html2markdownManager.ts` — Wrapper for html2markdown CLI.
- `src/ssrf.ts` — SSRF guard (blocks private/loopback/reserved targets).
- `src/cache.ts` — In-memory TTL render cache.
- `src/extract.ts` — Main-content extraction, selector helpers, truncation, plus BM25 focus, toc/section, must_contain, stitch helpers.
- `src/errors.ts` — `FetchError` + message formatting.
- `README.md` — This file.
- `Dockerfile` — Multi-stage container (builds TS, bundles Firefox, Browsh, html2markdown).
- `.github/workflows/docker-publish.yml` — CI/CD: builds and publishes the image to ghcr.io on `main`/`v*`.
- `.env` — Config overrides. See `.env.example` for all options.

---

## Installation

**Requirements:**  

- Node.js >= 20.18  
- Firefox installed and in PATH  
- [Browsh CLI](https://www.brow.sh/downloads/) installed and in PATH  
- [html2markdown CLI](https://github.com/JohannesKaufmann/html-to-markdown) installed and in PATH  
  - On Debian/Ubuntu, install with:
    ```sh
    wget -O /tmp/html2markdown.deb "https://github.com/JohannesKaufmann/html-to-markdown/releases/download/v2.5.2/html2markdown_2.5.2_linux_amd64.deb"
    sudo apt-get install -y /tmp/html2markdown.deb
    rm /tmp/html2markdown.deb
    ```
  - Or use the prebuilt binary for your OS from the [releases page](https://github.com/JohannesKaufmann/html-to-markdown/releases).

> Prefer Docker? Skip the host-side installs entirely — the multi-stage image bundles
> Firefox, Browsh, and html2markdown. The fastest path is the published image
> (`ghcr.io/mokhtarabadi/blowsh-mcp:latest`, see [Quick Start](#quick-start-docker--prebuilt-image));
> to build it yourself:
> ```sh
> docker build -t blowsh-mcp:latest .
> docker run --rm -i blowsh-mcp:latest
> ```

```sh
git clone https://github.com/mokhtarabadi/blowsh-mcp.git
cd blowsh-mcp
npm install
npm run build
```

---

### Run the MCP server

After building, start the server using:

```sh
node dist/server.js
```

Replace `dist/server.js` with the correct path if your build output differs.


Create a `.env` file as needed for configuration. For example:

```env
MCP_TRANSPORT=stdio
BROWSH_FIREFOX_PATH=/usr/bin/firefox-esr
HTML2MARKDOWN_PATH=html2markdown
CACHE_TTL_MS=300000
BROWSH_REQUEST_TIMEOUT_MS=180000
BROWSH_QUEUE_TIMEOUT_MS=600000
BROWSH_RENDER_WALL_CLOCK_MS=120000
SEARCH_DEADLINE_MS=900000
ALLOW_PRIVATE_URLS=false
NODE_ENV=production
```
- `BROWSH_FIREFOX_PATH` lets you customize the Firefox executable used by Browsh during headless/HTTP operation.
- `HTML2MARKDOWN_PATH` lets you specify a custom path to the html2markdown binary (default: `html2markdown` in PATH).
- `CACHE_TTL_MS`, `BROWSH_REQUEST_TIMEOUT_MS`, and `ALLOW_PRIVATE_URLS` tune the render cache, per-render timeout, and SSRF guard respectively.
- `BROWSH_QUEUE_TIMEOUT_MS` bounds how long a render may wait behind the serialized browser slot, and `SEARCH_DEADLINE_MS` is the default budget for `search_web`. These form one ladder and must agree: `SEARCH_DEADLINE_MS ≥ BROWSH_QUEUE_TIMEOUT_MS + BROWSH_REQUEST_TIMEOUT_MS`, and `BROWSH_QUEUE_TIMEOUT_MS ≥ 2 × BROWSH_REQUEST_TIMEOUT_MS`. Raise them together for a slow host; a search always ends in results or an honest `deadline.hit`.
- Browsh's HTTP port/host are NOT configurable.

---

## Project Documentation

| File                     | Audience | Purpose                                            |
|--------------------------|----------|----------------------------------------------------|
| `AGENTS.md`              | Agents   | Operating rules, guardrails, task lifecycle        |
| `DESIGN.md`              | All      | MCP response/output design language                |
| `docs/architecture.md`   | Devs     | System overview, component wiring                  |
| `docs/data_model.md`     | Devs     | Tool input/output schemas and error model          |
| `docs/conventions.md`    | Devs     | DateTime standard, SOLID guidelines                |
| `CHANGELOG.md`           | All      | Version history (Keep a Changelog)                 |
| `tasks/`                 | Team     | Kanban task files (backlog → archive)              |

This README is the user-facing entry point; agent-facing rules live in `AGENTS.md` and are mandatory reading before any implementation.

---

## Tool API

| Name             | Params                                                                                                                                                                                                                          | AI Use-case/Description                                                                                                                                                                                                                 |
|------------------|--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| fetch_web        | `{ url, type: "plain"\|"html"\|"markdown"\|"pdf", selector?, max_chars?, wait_ms?, focus?, toc?: boolean, section?, must_contain?, archive?: "auto"\|"only"\|"off", stitch?: boolean, deadline_ms?: number, tier?: "auto"\|"1"\|"2", links?: boolean, media?: boolean, since_last?: boolean, offset?: number }` | Fetch one page post-JS-render as text/HTML/Markdown. `selector` (CSS) extracts only the matched element; `max_chars` caps output; `wait_ms` polls until JS settles. `focus` filters to BM25-relevant blocks (50-80% shorter); `toc` returns outline, `section` returns one heading's content; `must_contain` probe returns MATCH/NO-MATCH + excerpts; `archive` resurrects dead links via Wayback; `stitch` follows `rel=next` up to 6 parts; `deadline_ms` hard budget; `tier` auto/1/2; `links`/`media` toggles; `since_last` unchanged detection; `offset` resume. `type: pdf` downloads the PDF directly (20 MB max) and extracts text via pdftotext — `selector`/`wait_ms`/`max_chars` do not apply. |
| search_web       | `{ query: string, max_results?: number, page?: number, enrich?: boolean, query_variants?: string[] (max2), intent?: "auto"\|"web"\|"code"\|"paper"\|"news"\|"entity", deadline_ms?: number }` | Search the web (DDG+Bing+Brave+Mojeek fused by consensus + intent verticals: GitHub/Wikipedia/arXiv/HN) and return `[{title, url, snippet, fetched_at}]`. `query_variants` searches alternate formulations in parallel (merged); `intent` selects verticals; `deadline_ms` caps the call with an honest deadline error (never hang) and defaults to `SEARCH_DEADLINE_MS` (900 s) when omitted; `page` 1–10; `enrich: true` replaces top-3 snippets with fetched markdown (180 s budget). `fetched_at` is UTC epoch ms. Feed URLs to fetch_web/extract_links. |
| crawl_web        | `{ url: string, mode?: "full"\|"map"\|"content", focus?, max_pages?: number, max_depth?: number, max_total_chars?: number, per_page_max?: number, include_paths?: string[], exclude_paths?: string[], same_host?: boolean, respect_robots?: boolean, deadline_s?: number, resume?: string, since_last?: boolean }` | Crawl a site from seed: two-phase sitemap discovery + focus-ranked frontier (BM25-lite) + Governor pacing (dwell variance + backoff). `mode` `full`=map+content, `map`=inventory only, `content`=BFS from seed. Budgets: `focus` ranks frontier, `max_pages`/`max_total_chars`/`deadline_s` cap run; `resume` token (30 min disk-backed) continues; `since_last` skips unchanged pages (<24h fingerprint). Returns `{seed, pages:[{url,title,kind,chars,quality}], map, queued, skipped, stop, elapsed_s, resume, crawl_delay}`. |
| extract_links    | `{ url: string, limit?: number }`                                                                                                                                                                                             | Return all hyperlinks (`{text, url}`, absolute) present on a JS-rendered page, for navigation following without full DOM dumps.                                                  |
| fetch_web_batch  | `{ urls: string[], type: "plain"\|"html"\|"markdown", selector?, max_chars?, wait_ms? }`                                                                                                                                 | Fetch up to 10 URLs in one call (cache-aware). Returns per-URL `{url, ok, content\|error}` — one failure never kills the batch.                                       |

**Returns**
- `type: plain`: Terminal-style, JS-executed readable text (or error string).
- `type: html`: Post-JS HTML markup string (or error string). With `selector`, only the matched element's HTML.
- `type: markdown`: Markdown conversion of the main content or selected element (or error string). Links, headings, lists, and page structure retained for AI-friendly context.
- `type: pdf`: extracted plain text from the PDF document (via pdftotext, 20 MB cap).
- Errors are **structured**: an MCP response with `isError: true` and a `FetchError` message that includes the HTTP status when knowable (never a silent empty string).

---

## Environment Variables

Set these via `.env` (loaded automatically) or the environment:

| Variable                    | Default       | Description                                                              |
|-----------------------------|---------------|--------------------------------------------------------------------------|
| `BROWSH_FIREFOX_PATH`       | `firefox`     | Firefox binary used by Browsh (e.g. `/usr/bin/firefox-esr`).             |
| `HTML2MARKDOWN_PATH`        | `html2markdown` | Path to the html2markdown binary.                                      |
| `BROWSH_REQUEST_TIMEOUT_MS` | `180000`      | Per-render request timeout (ms). The wait behind the render slot is bounded separately by `BROWSH_QUEUE_TIMEOUT_MS`, so this cannot become a hang. |
| `BROWSH_QUEUE_TIMEOUT_MS`   | `600000`      | How long a render may wait behind the serialized slot before it fails honestly (ms). Keep ≥ 2× the render timeout. |
| `SEARCH_DEADLINE_MS`        | `900000`      | Default wall-clock budget for one `search_web` call when `deadline_ms` is omitted (ms). Keep ≥ queue wait + render timeout. |
| `BROWSH_STARTUP_TIMEOUT_MS` | `120000`      | Cold-start budget for the Browsh HTTP endpoint (ms); the measured cold start is ~31 s. |
| `BROWSH_HEALTH_PROBE_TIMEOUT_MS` | `5000`   | Per-probe timeout for the startup health check (ms, clamped 1000-60000). Browsh re-renders its welcome page on every probe (~1 s here), so a probe shorter than that reports a false startup timeout. |
| `SEARCH_BLOCKED_ENGINE_TTL_MS` | `600000`   | How long an engine that answered with a bot-block page is remembered and skipped (10 min). |
| `ENRICH_BUDGET_MS` | `180000` | Wall-clock budget for the `search_web` enrich phase (ms); each enrichment is a full render. |
| `PDF_MAX_BYTES`             | `20971520`    | Max PDF file size in bytes for `fetch_web type: pdf`.                    |
| `BROWSH_RECYCLE_REQUESTS`   | `100`         | Number of requests after which the browser process is recycled.          |
| `BROWSH_IDLE_TIMEOUT_MS`    | `600000`      | Idle time in ms before the browser process is killed (10 min).           |
| `CACHE_TTL_MS`              | `300000`      | In-memory render cache TTL (ms).                                          |
| `ALLOW_PRIVATE_URLS`        | `false`       | Set `true` to disable the SSRF guard for loopback/private targets.        |
| `MCP_TRANSPORT`             | `stdio`       | Transport type: `stdio` (default), `http` (stateless streamable HTTP on `/mcp`; see Singleton mode below), or `sse` (legacy stateful SSE on `/sse` + `/messages`, default port `8108`, for hosts that cannot speak streamable HTTP; deprecated upstream, kept for compatibility). |
| `MCP_HOST`                  | `127.0.0.1`   | Bind address for HTTP/SSE mode. Use `0.0.0.0` inside Docker (lock the host side with `-p 127.0.0.1:<port>:<port>`). |
| `MCP_PORT`                  | `8107`        | Port for HTTP/SSE mode (`8108` default under `MCP_TRANSPORT=sse`).        |
| `NODE_ENV`                  | `production`  | Node environment.                                                        |
| `PROXY_TYPE`                | `none`        | `none`, `http`, or `socks5`. Invalid values abort startup.                 |
| `PROXY_HOST`                | _(empty)_     | Proxy hostname/IP without scheme, path, port, or credentials. Required for `http`/`socks5`. |
| `PROXY_PORT`                | _(empty)_     | Proxy port, integer 1–65535. Required for `http`/`socks5`.                 |
| `PROXY_USERNAME`            | _(empty)_     | Optional proxy username. Required when `PROXY_PASSWORD` is set.           |
| `PROXY_PASSWORD`            | _(empty)_     | Optional proxy password. Never logged; URL-encoded for axios, escaped for Firefox. |
| `PROXY_BYPASS`              | `localhost,127.0.0.1` | Comma-separated bypass list. Loopbacks are always added to protect the `127.0.0.1:4333` control channel. |

### Proxy support (Docker)

Both egress paths use the same six variables. Node-side calls (`axios`) pick up
the seeded `HTTP_PROXY` / `HTTPS_PROXY` / `NO_PROXY` values automatically.
Firefox ignores those environment variables, so the server writes
`network.proxy.*` preferences to
`<BROWSH_PROFILE_DIR>/.config/browsh/firefox_profile/user.js` before every
Browsh spawn. With the default profile root that is
`/data/browsh-profile/.config/browsh/firefox_profile/user.js`. The file is
rewritten on every boot; when `PROXY_TYPE=none` it contains
`network.proxy.type=0` plus the WebRTC hardening block, so a stale proxy on a
reused volume cannot survive and WebRTC cannot expose host addresses.

Prerequisites:

- The proxy address must be reachable **from inside the container**. A proxy
  listening on the host is not reachable as `localhost`: inside the container
  `localhost` is the container itself.
- Docker Desktop: use `host.docker.internal` as `PROXY_HOST`.
- Docker Engine on Linux: add `--add-host=host.docker.internal:host-gateway`
  to `docker run`, then use `host.docker.internal` as `PROXY_HOST`.
- Linux alternative: use `--network host` and `PROXY_HOST=127.0.0.1`. Note this
  removes network isolation; the bridge recipes above are preferred.
- If the proxy requires authentication, set both `PROXY_USERNAME` and
  `PROXY_PASSWORD`. Some Firefox builds still prompt for proxy credentials in
  headless mode; an IP-allowlisted proxy avoids that for browser renders.
- `localhost` and `127.0.0.1` are always bypassed. Do not remove them from
  `PROXY_BYPASS`: the Browsh control channel and Marionette depend on loopback.
- The SSRF guard is unchanged. A proxy does not let `fetch_web` reach private
  addresses; `ALLOW_PRIVATE_URLS` remains the only guard kill-switch.

Bridge mode with a proxy on the Docker host (Linux):

```sh
docker run --rm -i \
  --add-host=host.docker.internal:host-gateway \
  -e PROXY_TYPE=http \
  -e PROXY_HOST=host.docker.internal \
  -e PROXY_PORT=8080 \
  -e PROXY_USERNAME=my-user \
  -e PROXY_PASSWORD=my-password \
  -e PROXY_BYPASS=localhost,127.0.0.1,internal.example.com \
  blowsh-mcp:latest
```

Host networking with a local SOCKS5 proxy (Linux):

```sh
docker run --rm -i --network host \
  -e PROXY_TYPE=socks5 \
  -e PROXY_HOST=127.0.0.1 \
  -e PROXY_PORT=1080 \
  blowsh-mcp:latest
```

Or put the same keys in `.env` and use `--env-file .env` instead of repeated
`-e` flags. To switch an existing profile back to direct, set `PROXY_TYPE=none`
and restart; the server overwrites `user.js` automatically. If Firefox still
uses the old proxy, reset the profile volume (for example
`docker volume rm blowsh-profile`) because `prefs.js` can retain values from an
earlier session. The same volume reset clears stale WebRTC policy; `user.js` is
overwritten automatically on restart.

---

## AI-Guided Tool Selection

- **Start with `search_web`:** To *discover* pages, run a query and pick the best result URLs; then fetch them. Use `intent` when you know the domain (code/paper/news/entity) and `query_variants` for ambiguous recalls; set `deadline_ms` to bound latency.
- **Use `fetch_web` for single pages:** `plain` when you need quick readable output for summarization/classification; `html` to parse elements, links, or tables; `markdown` for LLM-friendly context chunks. Add `selector`/`max_chars`/`wait_ms` to stay token-efficient and get settled, relevant content. New: `focus` when you know the topic (cuts tokens 50-80%), `toc→section` for two cheap calls on long pages, `must_contain` for verification questions (MATCH + excerpts, ~60 tokens), `archive=auto` for dead links, `stitch` for pagination.
- **Use `crawl_web` for sites:** Sitemap-aware, focus-ranked, with budgets. Start with `mode: map` for cheap inventory; then `mode: full, focus: "topic"` for relevant pages. Resume with `resume` token if stopped early.
- **Use `extract_links` before deep crawls:** Follow navigation cheaply instead of fetching full DOMs.
- **Use `fetch_web_batch` for multiple sources:** One call instead of N round-trips; failures are isolated per URL.

**Error handling:**
Tools throw `FetchError` and MCP returns `isError: true` with an actionable message — invalid protocols, SSRF blocks, unmatched selectors, HTTP status codes, and rendering failures are never silent.

---

## MCP Protocol: AI Client Configuration

> **Before configuring your AI client (Claude, Cursor, etc.), you must**
> 1. Install dependencies:
> &nbsp;&nbsp;&nbsp;`npm install`
> 2. Build the project:
> &nbsp;&nbsp;&nbsp;`npm run build`
> 3. Launch the MCP server from the compiled output:
> &nbsp;&nbsp;&nbsp;`node dist/server.js`

**Example config for Claude Desktop or Cursor:**
```json
{
  "mcpServers": {
    "blowsh": {
      "command": "node",
      "args": ["dist/server.js"],
      "env": {}
    }
  }
}
```

**Example config for opencode (project `opencode.json`):**
```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "blowsh": {
      "type": "local",
      "command": ["docker", "run", "--rm", "-i", "ghcr.io/mokhtarabadi/blowsh-mcp:latest"],
      "enabled": true,
      "timeout": 120000
    }
  },
  "permission": { "blowsh_*": "allow" }
}
```
The Docker form needs no host-side binaries; the image bundles Firefox, Browsh, and html2markdown. Restart opencode after saving (config is loaded once at startup).

---

## Graceful Shutdown

blowsh-mcp traps SIGINT/SIGTERM and ensures Browsh is terminated cleanly—no orphan browsers.

---

## Security and Considerations

- The server runs Browsh locally and fetches via HTTP localhost.
- **SSRF guard:** By default, `fetch_web`/`search_web`/`extract_links`/`fetch_web_batch` refuse URLs that resolve to loopback, private, link-local, or reserved IP ranges (checked over DNS). Set `ALLOW_PRIVATE_URLS=true` to disable — not recommended.
- No public exposure unless MCP HTTP/streamable server is explicitly configured.
- Never expose ports to open web without firewall.
- Use env vars for secrets/config.

---

## Extending

Add new tools in `src/tools/`, export them in `src/server.ts`, and document.  
AI clients will auto-discover docstrings.

---

## Troubleshooting

- If fetchPlain returns 404 or fails to render JS: check Firefox and Browsh are installed and in PATH.
- If Firefox is not found or fails to launch, set `BROWSH_FIREFOX_PATH` in `.env` to specify the full path to your Firefox install.
- Browsh port/host are fixed—there is no environment or CLI setting to change them.
- For maximum security, run in a container.

---

## License

MIT

---

**Author:** Mohammad Reza Mokhtarabadi <mmokhtarabadi@gmail.com>