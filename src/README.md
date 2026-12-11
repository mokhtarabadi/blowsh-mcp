# src — server-side modules

All runtime code for the blowsh-mcp MCP server (TypeScript 7 strict, NodeNext ESM, `.js` suffix on relative imports).

| Module | Duty (one line) |
| --- | --- |
| `server.ts` | MCP wiring: 5 tool schemas, zod validation, stdio/http/sse transports, lifecycle |
| `browshManager.ts` | Browsh process lifecycle + HTTP fetch (PLAIN/DOM), mutex, recycle/idle, crash circuit |
| `html2markdownManager.ts` | Spawn wrapper for the html2markdown CLI |
| `ssrf.ts` | `assertSafeUrl` guard — must run before any URL reaches the network |
| `cache.ts` | TTL in-memory render cache |
| `deadline.ts` | Pause-aware `DeadlineBudget` (work budget + queue-wait pause + backstop) and the bounded cheap-fallback slice |
| `version.ts` | Single `VERSION` / `USER_AGENT` literal, tied to `package.json` by a drift test |
| `extract.ts` | Main-content extraction, selector/toc/section/focus/must_contain/stitch, chrome-only detection. Density scoring walks each node once and returns `<body>` if the walk exceeds two seconds, so a large DOM cannot stop the HTTP server from accepting. |
| `errors.ts` | `FetchError` + message formatting (never return error strings as success) |
| `guard.ts` | Bot-guard detection + per-host verdict cache + fetch logging |
| `proxyConfig.ts` | Resolve `PROXY_*` env, seed axios proxy env, write Firefox `user.js` into the redirected profile |
| `tools/` | Per-tool handlers, one file per MCP tool (see `tools/README.md`) |

Rules: every outbound URL passes `assertSafeUrl`; every failure throws `FetchError`; strict tsc is the gatekeeper.

Proxy configuration is additive and runs after the SSRF guard. `proxyConfig.ts` resolves the six `PROXY_*` variables at startup, seeds `HTTP_PROXY`/`HTTPS_PROXY`/`NO_PROXY` for axios (no per-callsite edits), and writes `network.proxy.*` plus deterministic WebRTC hardening preferences to `<BROWSH_PROFILE_DIR>/.config/browsh/firefox_profile/user.js` before every Browsh spawn. Every mode appends `media.peerconnection.enabled=false`, `media.peerconnection.ice.proxy_only=true`, and `media.peerconnection.ice.no_host=true` so WebRTC cannot expose host public or local/private IPs. Direct mode writes `network.proxy.type=0` plus the same WebRTC block to defeat stale volume state, and loopbacks are always bypassed so `127.0.0.1:4333` and Marionette stay local.

`browshManager` owns one Browsh/Firefox child behind one FIFO mutex. An unexpected child exit is detected through the `exit`/`error` events (not `ChildProcess.killed`, which stays false on a self-exit), counted by the exported timer-free `CrashCircuit`, and answered by rejecting new renders during a cooldown plus quarantining the suspect profile. Intentional recycle, idle-kill, and shutdown null the process reference before killing, so they are never counted as crashes. Quarantine arms on `stormPending`, set only when a configured-size crash burst opens the circuit, so spaced crashes over a long uptime never move the profile; the lifetime `totalCrashes` field is observability only. `queuePressure` lets optional caller work shed itself instead of growing the queue.

`deadline.ts` keeps the search budget honest under a single render slot: `DeadlineBudget` pauses while a render waits (`RenderQueue.acquire` reports the wait through `QueueWaitHooks`) and a never-paused backstop bounds total wall clock. `version.ts` is the only place the packaged version is written; `server.ts` and every direct-axios `User-Agent` import it.

### Orphan Firefox cleanup

Group SIGTERM sweep of orphaned Firefox for the Browsh profile on teardown, spawn, and unexpected exit. Allowlist under /data or os.tmpdir at depth 3+. pkill TERM, wait 2 s, then KILL. pgrep gate before lock delete. Safe degrade on missing pkill/pgrep. Same sweep before spawn and on child exit.

Sibling docs: this file plus `DECISIONS.md` (dated ADRs for the server-side modules). Tool-level records live in `tools/README.md` and `tools/DECISIONS.md`. Every `.ts` file in this tree carries a one-line `// Sibling Docs:` pointer at the top.

### Per-render wall-clock cap

Timer uses `wallStart` and `.unref()` so it does not hold the event loop; elapsedMs is logged on expiry.

`BROWSH_RENDER_WALL_CLOCK_MS` (default 120000, range 30000..600000) wraps each render in `fetchRawInner` with an AbortController. A hung page that never returns within the axios timeout is aborted and the mutex released, so the queue cannot be starved. Pure helpers `isValidPidForGroupKill` and `shouldEscalateToSigkill` make teardown null-safe and idempotent.
