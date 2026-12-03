import { spawnSync } from "node:child_process";
import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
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
  return result.status === 0;
}

if (!run(java, ["-jar", jar, "--version"])) process.exit(1);

const fixtures = await mkdtemp(join(tmpdir(), "fanficbinder-epubcheck-"));
try {
  const generator = fileURLToPath(new URL("./generateEpubCheckFixtures.ts", import.meta.url));
  if (!run(process.execPath, ["--import", "tsx", generator, fixtures])) {
    throw new Error("EPUBCheck fixture generation failed.");
  }

  const books = (await readdir(fixtures)).filter((file) => file.endsWith(".epub")).sort();
  if (books.length === 0) throw new Error("No EPUBCheck fixtures were generated.");
  for (const book of books) {
    console.log("Checking " + book);
    if (!run(java, ["-jar", jar, join(fixtures, book)])) process.exitCode = 1;
  }
} finally {
  await rm(fixtures, { recursive: true });
}
