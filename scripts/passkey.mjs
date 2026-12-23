// 生成快照加密口令。
// 用法： node scripts/passkey.mjs --into <口令文件路径>
//
// 口令只写进文件，不打印到终端：终端输出会进 shell 历史、剪贴板和会话记录。
// 去掉 0/O、1/l/I 这些容易看错的字符，手抄也抄不错。
import { randomInt } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

function makePassphrase(groups = 6, size = 5) {
  const out = [];
  for (let g = 0; g < groups; g++) {
    let s = "";
    for (let i = 0; i < size; i++) s += ALPHABET[randomInt(ALPHABET.length)];
    out.push(s);
  }
  return out.join("-");
}

const [, , ...rest] = process.argv;
const idx = rest.findIndex((a) => a === "--into");
const inline = rest.find((a) => a.startsWith("--into="))?.split("=")[1];
const target = inline ?? (idx >= 0 ? rest[idx + 1] : undefined) ?? process.env.BACKUP_PASSFILE;

if (!target) {
  console.error("用法：node scripts/passkey.mjs --into <口令文件路径>");
  console.error("  建议放在项目目录之外，例如：~/Documents/yuhao-backup-passphrase");
  process.exit(1);
}

const file = path.resolve(target);
if (existsSync(file)) {
  console.error(`✗ 文件已存在，不覆盖（怕把你原来的口令弄丢）：${file}`);
  process.exit(1);
}

mkdirSync(path.dirname(file), { recursive: true });
const pass = makePassphrase();
writeFileSync(file, pass + "\n", { mode: 0o600 });
chmodSync(file, 0o600);

console.log(`✓ 口令已写入 ${file}（权限 600，只有你能读）`);
console.log("接下来三步：");
console.log(`  1) 在 .env.local 里加一行：`);
console.log(`       BACKUP_PASSFILE=${file}`);
console.log("  2) 存一份到密码管理器 —— 这个文件丢了，已经加密的快照就永久解不开了");
console.log(`  3) 想自己看一眼：cat ${file}`);
