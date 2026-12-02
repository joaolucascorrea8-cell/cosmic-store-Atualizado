export const COSMIC_SUPABASE_URL = "https://gweynaargwsvwzlbovik.supabase.co";
export const COSMIC_STORE_URL = "https://www.cosmicstore.com.br";

export const CATALOG_IMAGE_FIELDS = [
  { table: "products", column: "image_url" },
  { table: "categories", column: "image_url" },
  { table: "games", column: "image_url" },
  { table: "game_servers", column: "image_url" },
  { table: "combos", column: "image_url" },
  { table: "campaigns", column: "banner_url" },
] as const;

// Arquivos identificados pelo nome e pelo total de ~12,92 MB informado no piloto.
// Não usar um LIKE por nome de produto: há vários produtos "Venom", "Portal" e "Buddha".
export const PILOT_IMAGE_FILES = [
  "2a06fec3-abb8-4916-af14-e13e0781a0a9.png", // Venom
  "9fc08e1b-8ac0-4d53-bec9-a08824a84ac8.png", // Skins de Frutas
  "3b983e99-54c8-485b-8c8f-2428d13d01b7.png", // Buddha
  "f86861f7-27c8-4242-a02f-6f7129607b1f.png", // Portal
  "3d838492-4c12-400f-b0e0-0bb8380aba5a.png", // Frutas Fisicas
] as const;

export type MigrationMode = "plan" | "pilot" | "next15";

export function selectCatalogMigrationFiles(paths: string[], mode: MigrationMode) {
  const unique = Array.from(new Set(paths)).sort();
  const pilot = new Set<string>(PILOT_IMAGE_FILES);
  if (mode === "plan") return unique;
  if (mode === "pilot") {
    const missing = PILOT_IMAGE_FILES.filter(file => !unique.includes(file));
    if (missing.length) {
      throw new Error("Piloto incompleto ou já publicado. Verifique as referências antes de continuar.");
    }
    return [...PILOT_IMAGE_FILES];
  }
  if (PILOT_IMAGE_FILES.some(file => unique.includes(file))) {
    throw new Error("Publique e confira as cinco imagens do piloto antes dos lotes de 15.");
  }
  return unique.filter(file => !pilot.has(file)).slice(0, 15);
}

export function validMigrationMode(value: string): value is MigrationMode {
  return value === "plan" || value === "pilot" || value === "next15";
}
