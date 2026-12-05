export function getAutomatedFetchRestriction(input: string | URL): string | undefined {
  let url: URL;
  try {
    url = typeof input === "string" ? new URL(input) : input;
  } catch {
    return undefined;
  }
  const hostname = url.hostname.replace(/\.$/, "");
  if (hostname === "royalroad.com" || hostname.endsWith(".royalroad.com")) {
    return "Royal Road chapters use Manual Entry. Copy the chapter text from your browser and paste it into the Manual tab.";
  }
}
