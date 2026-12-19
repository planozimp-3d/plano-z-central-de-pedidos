// Falhas de envio podem ser retomadas no mesmo navegador com o mesmo ID no Drive.
const memory = new Map();
const dbName = 'plano-z-drive-retry';
const storeName = 'uploads';
const maxAge = 24 * 60 * 60 * 1000;
let connection;

function openDatabase() {
  if (!connection)
    connection = new Promise((resolve, reject) => {
      if (!globalThis.indexedDB) return reject(new Error('Armazenamento local indisponível.'));
      const request = indexedDB.open(dbName, 1);
      request.onupgradeneeded = () => {
        request.result
          .createObjectStore(storeName, { keyPath: 'id' })
          .createIndex('escopo', 'escopo');
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  return connection;
}
async function local(mode, callback) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const request = callback(tx.objectStore(storeName));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error);
    tx.onerror = () => reject(tx.error);
  });
}
export async function rememberUpload(scope, id, payload, file) {
  const item = { id, escopo: scope, payload, file, saved: Date.now() };
  memory.set(id, item);
  try {
    await local('readwrite', (store) => store.put(item));
  } catch {
    /* tenta novamente nesta aba */
  }
  return item;
}
export async function forgetUpload(id) {
  memory.delete(id);
  try {
    await local('readwrite', (store) => store.delete(id));
  } catch {
    /* cache local indisponível */
  }
}
export async function pendingUploads(scope, savedIds) {
  if (!scope) return [];
  let previous = [];
  try {
    previous = await local('readonly', (store) => store.index('escopo').getAll(scope));
  } catch {
    /* usa a aba */
  }
  const merged = new Map(
    [...previous, ...memory.values()]
      .filter((item) => item.escopo === scope)
      .map((item) => [item.id, item]),
  );
  const pending = [];
  for (const item of merged.values()) {
    if (savedIds.has(item.id) || item.saved + maxAge <= Date.now()) await forgetUpload(item.id);
    else pending.push(item);
  }
  return pending;
}
