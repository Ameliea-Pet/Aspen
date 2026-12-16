/** Only pass local paths to the router, including after URL normalization. */
export function safeReturnPath(value: string | null, fallback = "/") {
  if (!value?.startsWith("/") || value.startsWith("//") || value.includes("\\") ||
      Array.from(value).some((character) => character.charCodeAt(0) < 32)) return fallback;
  const base = "https://aspen.invalid";
  const url = new URL(value, base);
  if (url.origin !== base || url.pathname.startsWith("//")) return fallback;
  return url.pathname + url.search + url.hash;
}
