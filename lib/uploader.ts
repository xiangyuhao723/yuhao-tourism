/**
 * 浏览器侧的分片上传：切一片 → 发一片 → 全部到齐后叫服务端合并。
 * 单片失败自动重发（同片号覆盖写，重发安全），整批文件按顺序来，
 * 免得十几条并发把家用宽带的上行挤满还更容易掉线。
 */

export interface UploadLocation {
  lat: number;
  lng: number;
  name?: string;
}

interface InitResponse {
  uploadId?: string;
  chunkBytes?: number;
  parts?: number;
  error?: string;
}

const RETRIES = 3;

async function readError(res: Response, fallback: string): Promise<string> {
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  return body?.error ?? `${fallback}（HTTP ${res.status}）`;
}

interface PartResult {
  ok: boolean;
  /** 服务端明确拒绝（参数错、没登录），重投也没用 */
  fatal: boolean;
  error?: string;
}

async function tryPart(uploadId: string, index: number, blob: Blob): Promise<PartResult> {
  try {
    const res = await fetch(`/api/upload/part?uploadId=${uploadId}&index=${index}`, {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: blob,
    });
    if (res.ok) return { ok: true, fatal: false };
    return { ok: false, fatal: res.status < 500, error: await readError(res, `第 ${index + 1} 片上传失败`) };
  } catch (err) {
    // 断网、连接被重置之类，报不出状态码，重发有意义
    return { ok: false, fatal: false, error: (err as Error).message };
  }
}

/** 发一片，掉线就重发同一个片号（服务端是覆盖写） */
async function sendPart(uploadId: string, index: number, blob: Blob): Promise<void> {
  let lastError = "分片发送失败";
  for (let attempt = 1; attempt <= RETRIES; attempt++) {
    const res = await tryPart(uploadId, index, blob);
    if (res.ok) return;
    lastError = res.error ?? lastError;
    if (res.fatal) throw new Error(lastError);
    if (attempt < RETRIES) await new Promise((r) => setTimeout(r, 400 * attempt));
  }
  throw new Error(lastError);
}

export async function uploadFileChunked(
  file: File,
  loc: UploadLocation | null,
  onProgress?: (sentBytes: number, totalBytes: number) => void,
): Promise<{ id: string; name: string }> {
  const initRes = await fetch("/api/upload/init", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: file.name,
      size: file.size,
      lat: loc?.lat ?? null,
      lng: loc?.lng ?? null,
      placeName: loc?.name ?? null,
    }),
  });
  if (!initRes.ok) throw new Error(await readError(initRes, "建立上传会话失败"));
  const init = (await initRes.json()) as InitResponse;
  if (!init.uploadId || !init.chunkBytes || !init.parts) throw new Error("服务端没给会话信息");

  const { uploadId, chunkBytes, parts } = init;
  let sent = 0;
  onProgress?.(0, file.size);
  for (let i = 0; i < parts; i++) {
    const blob = file.slice(i * chunkBytes, Math.min(file.size, (i + 1) * chunkBytes));
    await sendPart(uploadId, i, blob);
    sent += blob.size;
    onProgress?.(sent, file.size);
  }

  const doneRes = await fetch("/api/upload/complete", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ uploadId }),
  });
  if (!doneRes.ok) throw new Error(await readError(doneRes, "合并分片失败"));
  const done = (await doneRes.json()) as { accepted?: { id: string; name: string }; error?: string };
  if (!done.accepted) throw new Error(done.error ?? "合并分片失败");
  return { id: done.accepted.id, name: done.accepted.name };
}
