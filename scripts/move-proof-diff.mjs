export function parseDiff(diffText) {
    const files = [];
    const added = [];
    const removed = [];
  // The unchanged rows of the hunks, kept apart: only the statement rules read them.
  const context = [];
  const created = new Set();
  const touched = [];
  let oldPath = "";
  let headPath = "";
  let sawHead = false;
  let deleted = false;
  let isNew = false;
  let binary = false;
  let inHunk = false;
  let newLine = 1;
  let oldLine = 1;
  let hunk = 0;
  const finish = () => {
    if (sawHead && headPath && !deleted) files.push(headPath);
    const path = deleted ? oldPath : headPath;
    if (sawHead && path && !touched.includes(path)) touched.push(path);
    if (isNew && headPath && !deleted) created.add(headPath);
    oldPath = "";
    headPath = "";
    sawHead = false;
    deleted = false;
    isNew = false;
    binary = false;
    inHunk = false;
  };
  for (const line of String(diffText).split("\n")) {
    if (line.startsWith("diff --git ")) {
      finish();
      const match = line.match(/^diff --git a\/(.+) b\/(.+)$/);
      if (match) {
        oldPath = match[1] ?? "";
        headPath = match[2] ?? "";
        sawHead = true;
      }
      continue;
    }
    if (line.startsWith("deleted file mode")) {
      deleted = true;
      continue;
    }
    if (line.startsWith("new file mode")) {
      isNew = true;
      continue;
    }
    if (line.startsWith("Binary files ") || line.startsWith("GIT binary patch")) {
      binary = true;
      continue;
    }
    if (line.startsWith("--- ")) {
      const next = line.slice(4).trim();
      if (next === "/dev/null") isNew = true;
      else oldPath = next.replace(/^a\//, "");
      continue;
    }
    if (line.startsWith("+++ ")) {
      const next = line.slice(4).trim();
      if (next === "/dev/null") deleted = true;
      else {
        headPath = next.replace(/^b\//, "");
        sawHead = true;
        deleted = false;
      }
      continue;
    }
    if (line.startsWith("@@")) {
      const match = line.match(/@@ -(\d+)(?:,\d+)? \+(\d+)/);
      oldLine = match ? Number(match[1]) : 1;
      newLine = match ? Number(match[2]) : 1;
      hunk += 1;
      inHunk = true;
      continue;
    }
    if (binary || !inHunk || line.startsWith("\\")) continue;
    if (line.startsWith("+")) {
      if (headPath) {
        added.push({
          text: line.slice(1),
          file: headPath,
          line: newLine,
          used: false,
          kind: "",
          match: null,
          hunk,
        });
      }
      newLine += 1;
      continue;
    }
    if (line.startsWith("-")) {
      if (oldPath) {
        removed.push({
          text: line.slice(1),
          file: oldPath,
          line: oldLine,
          used: false,
          kind: "",
          match: null,
          hunk,
        });
      }
      oldLine += 1;
      continue;
    }
    if (line.startsWith(" ")) {
      if (headPath) {
        context.push({ text: line.slice(1), file: headPath, line: newLine, oldLine, used: false, hunk });
      }
      oldLine += 1;
      newLine += 1;
    }
  }
  finish();
  return { files, added, removed, context, created, touched };
}
