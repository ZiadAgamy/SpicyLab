// Checks the undo model on its own: esbuild then node.
import { History } from "../src/lib/history.ts";

let failures = 0;
function check(name: string, got: unknown, want: unknown) {
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) {
    failures += 1;
    console.log(`FAIL ${name}: got ${a}, want ${b}`);
  } else {
    console.log(`ok   ${name}`);
  }
}

{
  const h = new History<string>();
  h.push("a", false, 1000);
  check("one edit is one entry", h.depth, { undo: 1, redo: 0 });
  check("undo returns the old state", h.undo("b"), "a");
  check("undo depth falls", h.depth, { undo: 0, redo: 1 });
  check("redo returns the new state", h.redo("a"), "b");
  check("redo depth falls", h.depth, { undo: 1, redo: 0 });
}

{
  const h = new History<number>();
  for (let i = 0; i < 20; i += 1) h.push(i, true, 1000 + i * 20);
  check("a drag folds into one entry", h.depth, { undo: 1, redo: 0 });
  check("undo after a drag goes to the start of it", h.undo(20), 0);
}

{
  const h = new History<string>();
  h.push("a", false, 1000);
  h.undo("b");
  h.push("b", false, 5000);
  check("a new edit clears redo", h.depth, { undo: 1, redo: 0 });
}

{
  const h = new History<string>();
  h.push("a", false, 1000);
  h.push("b", false, 5000);
  check("separate edits stack", h.depth, { undo: 2, redo: 0 });
  check("first undo", h.undo("c"), "b");
  check("second undo", h.undo("b"), "a");
  check("nothing left to undo", h.undo("a"), null);
}

{
  const h = new History<number>(5);
  for (let i = 0; i < 50; i += 1) h.push(i, false, 1000 + i * 1000);
  check("stack is capped", h.depth.undo, 5);
}

console.log(failures === 0 ? "history: all checks passed" : `history: ${failures} failed`);
if (failures > 0) process.exit(1);
