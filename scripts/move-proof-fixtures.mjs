const split = (text) => (Array.isArray(text) ? text : text.replace(/\n$/, "").split("\n"));
const hunk = (sign, lines) => split(lines).map((line) => `${sign}${line}`);

/** A diff that deletes `file`, whose content is a line array or a text. */
export function deleteFile(file, text) {
  const lines = split(text);
  const head = [`diff --git a/${file} b/${file}`, "deleted file mode 100644", `--- a/${file}`];
  return [...head, "+++ /dev/null", `@@ -1,${lines.length} +0,0 @@`, ...hunk("-", lines)].join("\n");
}

/** A diff that creates `file`, whose content is a line array or a text. */
export function addFile(file, text) {
  const lines = split(text);
  const head = [`diff --git a/${file} b/${file}`, "new file mode 100644", "--- /dev/null"];
  return [...head, `+++ b/${file}`, `@@ -0,0 +1,${lines.length} @@`, ...hunk("+", lines)].join("\n");
}

/** A delete and a create, the diff of a move with rename detection off. */
export function move(oldFile, oldText, newFile, newText) {
  return `${deleteFile(oldFile, oldText)}\n${addFile(newFile, newText)}\n`;
}
