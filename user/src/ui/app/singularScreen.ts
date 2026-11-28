/**
 * A stack screen's identity: its route and params. Opening a page that's already in the stack with the same params
 * (a double tap, or a prompt opening a page that's open) brings that one to the top instead of stacking a copy, so
 * Back never walks through the same page twice. Different params (another board, another route) are another page.
 */
export function sameParams(name: string, params: Record<string, unknown>): string {
  const keys = Object.keys(params)
    .filter((k) => !k.startsWith("__") && params[k] !== undefined)
    .sort();
  return `${name}?${keys.map((k) => `${k}=${JSON.stringify(params[k])}`).join("&")}`;
}
