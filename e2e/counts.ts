import { readFileSync } from "node:fs";

/** How many examples there are, by the reference page made from the code (tests/docs.test.ts keeps it right). */
export const EXAMPLE_COUNT = Number(/The (\d+) circuits under/.exec(readFileSync("docs/reference/examples.md", "utf8"))![1]);
