export function cx(...classes: ReadonlyArray<string | false | null | undefined>): string {
  const tokens: Array<string> = [];
  for (const value of classes) {
    if (typeof value === "string" && value !== "") {
      tokens.push(value);
    }
  }
  return tokens.join(" ");
}
