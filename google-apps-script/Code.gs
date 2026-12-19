const MAX_BYTES = 8 * 1024 * 1024;
const MAX_SIGNED_LENGTH = Math.ceil(MAX_BYTES / 3) * 4 + 2048;
const ID_PATTERN = /^[A-Za-z0-9_-]{10,}$/;

function resposta_(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(
    ContentService.MimeType.JSON,
  );
}

function hmacHex_(payload, secret) {
  return Utilities.computeHmacSha256Signature(payload, secret, Utilities.Charset.UTF_8)
    .map(function (byte) {
      return ('0' + (byte & 255).toString(16)).slice(-2);
    })
    .join('');
}

function iguais_(expected, received) {
  if (typeof received !== 'string' || expected.length !== received.length) return false;
  let different = 0;
  for (let i = 0; i < expected.length; i++)
    different |= expected.charCodeAt(i) ^ received.charCodeAt(i);
  return different === 0;
}

function pastaDoPedido_(root, job) {
  if (job.folderId) {
    const folder = DriveApp.getFolderById(job.folderId);
    if (!temPai_(folder, root.getId())) throw new Error('Pasta fora da raiz.');
    return folder;
  }
  if (typeof job.folderName !== 'string' || !/^\d{4}-\d{2}_\d{4,}_.{1,110}$/.test(job.folderName)) {
    throw new Error('Nome de pasta inválido.');
  }
  const matches = root.getFoldersByName(job.folderName);
  return matches.hasNext() ? matches.next() : root.createFolder(job.folderName);
}

function temPai_(item, parentId) {
  const parents = item.getParents();
  while (parents.hasNext()) if (parents.next().getId() === parentId) return true;
  return false;
}

function doPost(event) {
  try {
    const properties = PropertiesService.getScriptProperties();
    const secret = properties.getProperty('DRIVE_BRIDGE_SECRET');
    const rootId = properties.getProperty('ROOT_FOLDER_ID');
    const raw = event && event.postData && event.postData.contents;
    if (
      !secret ||
      secret.length < 32 ||
      !ID_PATTERN.test(rootId || '') ||
      !raw ||
      raw.length > MAX_SIGNED_LENGTH + 2048
    )
      return resposta_({ ok: false });
    const envelope = JSON.parse(raw);
    if (
      typeof envelope.signed !== 'string' ||
      envelope.signed.length > MAX_SIGNED_LENGTH ||
      !iguais_(hmacHex_(envelope.signed, secret), envelope.signature)
    )
      return resposta_({ ok: false });
    const job = JSON.parse(envelope.signed);
    if (
      !Number.isFinite(job.timestamp) ||
      Math.abs(Date.now() - job.timestamp) > 120000 ||
      !['pasta', 'anexar', 'baixar'].includes(job.action)
    )
      return resposta_({ ok: false });

    const root = DriveApp.getFolderById(rootId);
    if (job.action === 'baixar') {
      if (!ID_PATTERN.test(job.folderId || '') || !ID_PATTERN.test(job.driveId || ''))
        return resposta_({ ok: false });
      const folder = pastaDoPedido_(root, job);
      const file = DriveApp.getFileById(job.driveId);
      if (!temPai_(file, folder.getId()) || file.getSize() > MAX_BYTES)
        return resposta_({ ok: false });
      return resposta_({ ok: true, content: Utilities.base64Encode(file.getBlob().getBytes()) });
    }

    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      const folder = pastaDoPedido_(root, job);
      if (job.action === 'pasta') return resposta_({ ok: true, folderId: folder.getId() });
      if (
        !/^[0-9a-f-]{36}$/i.test(job.fileId || '') ||
        typeof job.name !== 'string' ||
        typeof job.content !== 'string'
      ) {
        return resposta_({ ok: false });
      }
      const name = job.fileId + '_' + job.name;
      const existing = folder.getFilesByName(name);
      if (existing.hasNext())
        return resposta_({ ok: true, folderId: folder.getId(), driveId: existing.next().getId() });
      const bytes = Utilities.base64Decode(job.content);
      if (bytes.length < 1 || bytes.length > MAX_BYTES) return resposta_({ ok: false });
      const file = folder.createFile(Utilities.newBlob(bytes, job.mime, name));
      return resposta_({ ok: true, folderId: folder.getId(), driveId: file.getId() });
    } finally {
      lock.releaseLock();
    }
  } catch (_) {
    return resposta_({ ok: false });
  }
}
