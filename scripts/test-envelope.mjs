// 信封加密的回归测试：往返一致、错口令报错、篡改报错、密文里看不到明文。
// 用法： node scripts/test-envelope.mjs
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { decryptFile, encryptFile } from "../lib/server/backup.ts";

const PASS = "TEST-PASSPHRASE-0123456789";
const WORK = mkdtempSync(path.join(os.tmpdir(), "yh-envelope-"));
const SRC = path.join(WORK, "plain.tar.gz");
const ENC = path.join(WORK, "cipher.tar.gz.enc");
const OUT = path.join(WORK, "out.tar.gz");

const MARKER = "伏见稻荷的照片元数据不该出现在密文里 1234567890";
writeFileSync(SRC, Buffer.concat([Buffer.alloc(64 * 1024, 0x5a), Buffer.from(MARKER)]));

const sha = (f) => createHash("sha256").update(readFileSync(f)).digest("hex");
let pass = 0;
let fail = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
    pass++;
  } catch (err) {
    console.log(`  ✗ ${name}\n      ${err.message}`);
    fail++;
  }
}

async function expectThrow(fn) {
  try {
    await fn();
  } catch {
    return;
  }
  throw new Error("本该报错，却成功了");
}

try {
  await check("加密后能原样解回来（sha256 一致）", async () => {
    await encryptFile(SRC, ENC, PASS);
    await decryptFile(ENC, OUT, PASS);
    if (sha(SRC) !== sha(OUT)) throw new Error("解出来的字节和原文不一致");
  });

  await check("密文里找不到明文", async () => {
    const buf = readFileSync(ENC);
    if (buf.includes(Buffer.from(MARKER))) throw new Error("明文出现在密文里");
  });

  await check("密文头部带格式标识", async () => {
    const buf = readFileSync(ENC);
    if (buf.subarray(0, 6).toString() !== "YHBE1\n") throw new Error("magic 不对");
  });

  await check("口令不对会报错（不会解出垃圾）", async () => {
    await expectThrow(() => decryptFile(ENC, OUT, "WRONG-PASSPHRASE-000000"));
  });

  await check("密文中间被改一个字节会报错", async () => {
    const tampered = path.join(WORK, "tampered.enc");
    const buf = readFileSync(ENC);
    buf[Math.floor(buf.length / 2)] ^= 0xff;
    writeFileSync(tampered, buf);
    await expectThrow(() => decryptFile(tampered, OUT, PASS));
  });

  await check("末尾认证标签被改会报错", async () => {
    const tampered = path.join(WORK, "tagged.enc");
    const buf = readFileSync(ENC);
    buf[buf.length - 1] ^= 0xff;
    writeFileSync(tampered, buf);
    await expectThrow(() => decryptFile(tampered, OUT, PASS));
  });

  await check("文件被截断会报错", async () => {
    const short = path.join(WORK, "short.enc");
    writeFileSync(short, readFileSync(ENC).subarray(0, 40));
    await expectThrow(() => decryptFile(short, OUT, PASS));
  });

  await check("不是信封的文件会报错", async () => {
    const notEnvelope = path.join(WORK, "plain.bin");
    writeFileSync(notEnvelope, Buffer.alloc(100));
    await expectThrow(() => decryptFile(notEnvelope, OUT, PASS));
  });

  await check("两次加密同一文件，密文不同（随机 salt/iv）", async () => {
    const other = path.join(WORK, "cipher2.enc");
    await encryptFile(SRC, other, PASS);
    if (readFileSync(ENC).equals(readFileSync(other))) throw new Error("两次密文完全相同，不该发生");
  });

  await check("密文大小 ≈ 明文大小（只多几十字节头部）", async () => {
    const plain = statSync(SRC).size;
    const cipher = statSync(ENC).size;
    if (cipher - plain > 64 || cipher < plain) throw new Error(`大小异常：明文 ${plain} / 密文 ${cipher}`);
  });
} finally {
  rmSync(WORK, { recursive: true, force: true });
}

console.log(`\n通过 ${pass} 项，失败 ${fail} 项。`);
process.exit(fail ? 1 : 0);
