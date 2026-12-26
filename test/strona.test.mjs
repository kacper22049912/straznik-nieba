// Czy strona jest kompletna: pliki istnieją, kod się wczytuje, a odwołania do elementów trafiają w istniejące.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import vm from "node:vm";
const D = new URL("../site/", import.meta.url), read = f => readFileSync(new URL(f, D), "utf8"), has = f => existsSync(new URL(f, D));
const html = read("index.html"), scripts = [...html.matchAll(/<script src="([^":]+)"/g)].map(m => m[1]);

test("skrypty istnieją i dają się wczytać razem", () => {
  assert.ok(scripts.includes("logic.js") && scripts.indexOf("logic.js") < scripts.indexOf("app.js"));
  for (const f of scripts) assert.ok(has(f), f);
  new vm.Script(scripts.map(read).join("\n;\n")); new vm.Script(read("sw.js"))
});
test("każdy element używany w kodzie jest na stronie", () => {
  const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map(m => m[1])), code = read("app.js") + read("view3d.js"), made = new Set([...code.matchAll(/\bid="([\w-]+)"/g)].map(m => m[1]));
  const miss = [...new Set([...code.matchAll(/\$\("([\w-]+)"\)/g)].map(m => m[1]))].filter(i => !ids.has(i) && !made.has(i));
  assert.deepEqual(miss, []); assert.equal([...html.matchAll(/\sid="([^"]+)"/g)].length, ids.size, "powtórzony identyfikator")
});
test("pliki wersji offline, ikony i manifest", () => {
  const sw = read("sw.js"), shell = [...sw.match(/const SHELL = \[(.*?)\];/s)[1].matchAll(/"([\w./-]+\.\w+)"/g)].map(m => m[1]);
  assert.ok(shell.length > 8); for (const f of [...shell, ...JSON.parse(read("manifest.webmanifest")).icons.map(i => i.src), ...[...html.matchAll(/href="((?:icons\/)?[\w.-]+\.(?:png|css|svg|webmanifest))"/g)].map(m => m[1])]) assert.ok(has(f), f)
});
