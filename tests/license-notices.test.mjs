import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parseHTML } from "linkedom";

const read = path => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const normalize = text => text.replaceAll("\r\n", "\n").trim();

test("the third-party notices link includes the installed library versions and complete licenses", async () => {
  const { document } = parseHTML(await read("index.html"));
  const link = document.querySelector('.terms a[href="./licenses.txt"]');
  assert.equal(link.textContent, "第三者ライセンス");
  const notices = normalize(await read("public/licenses.txt"));
  for (const name of ["three", "@tweenjs/tween.js"]) {
    const path = `node_modules/${name}`;
    const { version } = JSON.parse(await read(`${path}/package.json`));
    const license = normalize(await read(`${path}/LICENSE`));
    assert.ok(notices.includes(`=== ${name} ${version} ===\n\n${license}`), `Check the notice for ${name}`);
  }
});
