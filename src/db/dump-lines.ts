import type { Readable } from "node:stream";

// PostgreSQL COPY escapes embedded LF and CR. Unicode line and paragraph
// separators are ordinary field data, even though Node readline splits on them.
export async function* dumpLines(input: Readable) {
  let pending = "";
  for await (const chunk of input.setEncoding("utf8")) {
    const lines = (pending + chunk).split("\n");
    pending = lines.pop()!;
    yield* lines;
  }
  if (pending) yield pending;
}
