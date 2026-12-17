// SOURCES.md explains how each chamber is read: one added without it fails here.
import { assertEquals } from "@std/assert";

const ROOT = new URL("../", import.meta.url);
const CHAMBER_FILES = ["lower.yaml", "upper.yaml", "unicameral.yaml"];

Deno.test("SOURCES.md names every chamber file", async () => {
  const doc = await Deno.readTextFile(new URL("SOURCES.md", ROOT));
  const chambers: string[] = [];
  for await (const country of Deno.readDir(new URL("data/", ROOT))) {
    if (!country.isDirectory) continue;
    for await (
      const file of Deno.readDir(new URL(`data/${country.name}/`, ROOT))
    ) {
      if (CHAMBER_FILES.includes(file.name)) {
        chambers.push(`data/${country.name}/${file.name}`);
      }
    }
  }
  const missing = chambers.filter((path) => !doc.includes(`(${path})`)).sort();
  assertEquals(missing, [], "chamber files SOURCES.md doesn't link");
});
