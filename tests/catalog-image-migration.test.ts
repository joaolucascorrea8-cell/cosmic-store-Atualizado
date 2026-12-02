import assert from "node:assert/strict";
import test from "node:test";
import {
  CATALOG_IMAGE_FIELDS,
  PILOT_IMAGE_FILES,
  selectCatalogMigrationFiles,
  validMigrationMode,
} from "../lib/catalog-image-migration";

test("migração manual: os cinco arquivos piloto são específicos e únicos", () => {
  const paths = [...PILOT_IMAGE_FILES, "z.png", "a.png", "a.png"];
  assert.deepEqual(selectCatalogMigrationFiles(paths, "pilot"), [...PILOT_IMAGE_FILES]);
  assert.throws(() => selectCatalogMigrationFiles(["a.png"], "pilot"));
  assert.throws(() => selectCatalogMigrationFiles(paths, "next15"));
  assert.deepEqual(selectCatalogMigrationFiles(paths, "plan"), [...new Set(paths)].sort());
});

test("lotes seguintes ignoram referências já migradas e são limitados a 15", () => {
  const paths = Array.from({ length: 30 }, (_, index) => `${String(index).padStart(2, "0")}.png`);
  assert.deepEqual(selectCatalogMigrationFiles(paths, "next15"), paths.slice(0, 15));
  assert.deepEqual(selectCatalogMigrationFiles([], "next15"), []);
  assert.equal(CATALOG_IMAGE_FIELDS.length, 5);
  assert.equal(validMigrationMode("plan"), true);
  assert.equal(validMigrationMode("pilot"), true);
  assert.equal(validMigrationMode("delete"), false);
});
