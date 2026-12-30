// 离线恢复仅处理用户指定的词库副本，不修改原文件或自动安装拆分结果。
import { constants, mkdir, open, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { deepStrictEqual } from "node:assert";

const [, , source, output] = process.argv;
if (!source || !output) throw new Error("用法：node recover.mjs 词库副本.json 新导出目录");
const file = await open(source, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
let bytes;
try {
  const { size, mode } = await file.stat();
  if ((mode & constants.S_IFMT) !== constants.S_IFREG || size > 32 * 1024 * 1024)
    throw new Error("仅支持不超过 32 MiB 的普通文件。");
  bytes = Buffer.alloc(size);
  if ((await file.read(bytes)).bytesRead !== size || (await file.stat()).size !== size)
    throw new Error("文件读取不完整，请重新复制后重试。");
} finally {
  await file.close();
}
const document = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
if (!Array.isArray(document.questions)) throw new Error("无法识别快捷提问词库。");
await mkdir(output, { mode: 0o700 });
const save = (name, content) => writeFile(join(output, name), content, { flag: "wx", mode: 0o600 });
await save("original.json", bytes);

let parts = 0;
async function split(questions) {
  const content = JSON.stringify({ ...document, questions }, null, 2) + "\n";
  if (Buffer.byteLength(content) > 4 * 1024 * 1024 || questions.length > 500) {
    if (questions.length <= 1)
      throw new Error("单条问题或词库设置超限，原副本已导出，请手动处理。");
    const middle = Math.floor(questions.length / 2);
    await split(questions.slice(0, middle));
    await split(questions.slice(middle));
    return;
  }
  const name = `part-${String(++parts).padStart(4, "0")}.json`;
  await save(name, content);
  deepStrictEqual(JSON.parse(await readFile(join(output, name), "utf8")).questions, questions);
}
await split(document.questions);
console.log(
  `已导出并核对 ${document.questions.length} 条问题（${parts} 份）。请确认内容后自行选择替换，原文件未修改。`,
);
