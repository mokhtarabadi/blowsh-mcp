/**
 * The density scan in extractMainHtml used to call .text().trim() and
 * .find("[lang]") on every div. On a nested DOM that is quadratic and it
 * runs on the HTTP thread, so a large page stopped the server from accepting
 * /health and /mcp. This pins both the ranking result and a time bound.
 *
 * Run with: npx tsx tests/event-loop-density-tests.ts
 */
import { extractMainHtml } from "../src/extract.js";

let passed = 0;
function check(name: string, cond: boolean, detail = ""): void {
  if (cond) {
    passed++;
    console.log(`ok - ${name}`);
  } else {
    console.error(`fail - ${name} ${detail}`);
    process.exitCode = 1;
  }
}

const NESTED = 2000;
let html = `<html lang="en"><body>`;
for (let i = 0; i < NESTED; i++) html += `<div class="shell">`;
html += `<p lang="en">English documentation examples paragraph with enough words to win the language bonus over a longer neighbour.</p>`;
html += `<p lang="ru">Данный домен предназначен для использования в примерах документации без необходимости разрешения от авторов.</p>`;
for (let i = 0; i < NESTED; i++) html += `</div>`;
html += `</body></html>`;

const started = Date.now();
const main = extractMainHtml(html);
const elapsed = Date.now() - started;

check("nested scan finishes inside one second", elapsed < 1000, `${elapsed}ms`);
check("nested scan still prefers the english paragraph", main.includes("documentation examples"));
check("nested scan does not return the mixed wrapper", !main.includes("Данный домен"));

const monoParts = [`<html><body>`];
monoParts.push(`<p>Short note.</p>`);
monoParts.push(`<p>This is the longest paragraph on this monolingual page by a clear margin, so length ranking must pick it.</p>`);
monoParts.push(`<p>Medium paragraph with some more words here.</p>`);
monoParts.push(`</body></html>`);
const mono = extractMainHtml(monoParts.join(""));
check("monolingual ranking still picks the longest paragraph", mono.includes("longest paragraph"));

console.log(`\n${passed} checks passed in ${elapsed}ms for ${NESTED} nested elements`);
if (process.exitCode) process.exit(process.exitCode);
