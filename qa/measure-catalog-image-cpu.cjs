// node --import tsx qa/measure-catalog-image-cpu.cjs <worktree-base> <worktree-candidato>
// Ambos os worktrees precisam das dependências instaladas. Não há chamadas de rede.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = "https://fixture.invalid";
const fixture = fs.readFileSync(path.join(__dirname, "../public/images/products/20560-perm-dragon-blox-fruits.png"));

async function sample(directory) {
  const { createCatalogImageResponder } = require(path.resolve(directory, "lib/catalog-image-response.ts"));
  let clock = 0;
  let reads = 0;
  let bytes;
  const respond = createCatalogImageResponder({ now: () => clock });
  const started = process.cpuUsage();
  for (let attempt = 0; attempt < 5; attempt++) {
    const request = new Request(root + "/api/catalog-image?file=bench.png&w=384");
    const response = await respond(request, root, async () => {
      reads++;
      return new Response(fixture);
    });
    assert.equal(response.status, 200);
    bytes = (await response.arrayBuffer()).byteLength;
    clock += 120_000;
  }
  const cpu = process.cpuUsage(started);
  return { reads, bytes, cpuMs: Math.round((cpu.user + cpu.system) / 1000) };
}

async function main() {
  const [baseline, candidate] = process.argv.slice(2);
  if (!baseline || !candidate) throw new Error("Informe os diretórios da base e da versão candidata.");
  const cases = { base: baseline, candidato: candidate };
  for (const label of ["base", "candidato", "candidato", "base", "base", "candidato"]) {
    console.log(label, await sample(cases[label]));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
