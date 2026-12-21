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

// Keep postgres.js COPY in flowing mode. Pausing its socket near CopyDone
// can strand the next query behind the final protocol messages.
export async function readCopyRows(input: Readable, rows: Map<string, string>) {
  let pending = "";
  await new Promise<void>((resolve, reject) => {
    input.once("error", reject);
    input.once("end", resolve);
    input.setEncoding("utf8").on("data", (chunk: string) => {
      const lines = (pending + chunk).split("\n");
      pending = lines.pop()!;
      for (const row of lines) rows.set(row.slice(0, 64), row.slice(65));
    });
  });
  if (pending) throw new Error("Truncated COPY row");
}
