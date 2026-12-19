/**
 * Library persistence.
 *
 * Extracted text and offsets live in IndexedDB, so a reload keeps the library
 * without re-parsing. Only text is stored: the original file bytes are not
 * kept, which is why the library labels restored documents "text only".
 */

export interface StoredDoc {
  id: string;
  title: string;
  kind: 'pdf' | 'docx';
  pages: number;
  chars: number;
  text: string;
  pageOffsets: Array<{ page: number; start: number }>;
  addedAt: number;
  demo?: boolean;
}

const DB_NAME = 'documind';
const STORE = 'documents';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function saveDocs(docs: StoredDoc[]): Promise<void> {
  const db = await open();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    for (const doc of docs) store.put(doc);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function loadDocs(): Promise<StoredDoc[]> {
  const db = await open();
  const docs = await new Promise<StoredDoc[]>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const request = tx.objectStore(STORE).getAll();
    request.onsuccess = () => resolve(request.result as StoredDoc[]);
    request.onerror = () => reject(request.error);
  });
  db.close();
  return docs.sort((a, b) => a.addedAt - b.addedAt);
}

export async function deleteDoc(id: string): Promise<void> {
  const db = await open();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function clearDocs(): Promise<void> {
  const db = await open();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}
