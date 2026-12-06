import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const jarArgument = process.argv[2];
if (!jarArgument || process.argv.length !== 3) {
  console.error("Usage: npm run verify:epubcheck -- <path-to-epubcheck.jar>");
  process.exit(1);
}

const jar = resolve(jarArgument);
if (!(await stat(jar).catch(() => null))?.isFile()) {
  console.error("EPUBCheck JAR was not found.");
  process.exit(1);
}

const java = process.env.JAVA_HOME
  ? join(process.env.JAVA_HOME, "bin", process.platform === "win32" ? "java.exe" : "java")
  : "java";

function run(command: string, args: string[]) {
  const result = spawnSync(command, args, { stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.signal) throw new Error("Verification was interrupted by " + result.signal);
  return result.status;
}

const version = spawnSync(java, ["-jar", jar, "--version"], { encoding: "utf8" });
if (version.error) throw version.error;
const versionOutput = [version.stdout, version.stderr].join("\n").trim();
console.log(versionOutput);
if (version.status !== 0 || !/^EPUBCheck v5\.4\.0$/m.test(versionOutput.replace(/\r\n/g, "\n"))) {
  console.error("The release profile requires EPUBCheck v5.4.0. Version check exit code:", version.status);
  process.exit(1);
}

const fixtures = await mkdtemp(join(tmpdir(), "fanficbinder-epubcheck-"));
try {
  const generator = fileURLToPath(new URL("./generateEpubCheckFixtures.ts", import.meta.url));
  if (run(process.execPath, ["--import", "tsx", generator, fixtures]) !== 0) {
    throw new Error("EPUBCheck fixture generation failed.");
  }

  const books = (await readdir(fixtures)).filter((file) => file.endsWith(".epub")).sort();
  const requiredFixtures = [
    "generated-no-cover-multichapter-unicode.epub",
    "epub3-metadata-edited.epub",
    "epub3-cover-replaced.epub",
    "epub3-metadata-then-cover.epub",
    "epub3-cover-then-metadata.epub",
    "epub3-repeated-metadata-cover-metadata-cover.epub",
  ];
  const missingFixtures = requiredFixtures.filter((fixture) => !books.includes(fixture));
  if (books.length === 0 || missingFixtures.length > 0) {
    throw new Error("EPUBCheck release fixtures are missing: " + (missingFixtures.join(", ") || "no EPUB files were generated."));
  }
  for (const book of books) {
    const bookPath = join(fixtures, book);
    const digest = createHash("sha256").update(await readFile(bookPath)).digest("hex");
    console.log("Checking " + book + " (SHA-256 " + digest + ")");
    const status = run(java, ["-jar", jar, bookPath, "--failonwarnings"]);
    console.log(book + " exit code: " + status);
    if (status !== 0) process.exitCode = 1;
  }
} finally {
  await rm(fixtures, { recursive: true });
}
