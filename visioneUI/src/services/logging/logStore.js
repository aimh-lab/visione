// Durable browser-side buffer of the logs (IndexedDB). Records stay here
// between two saves to disk; see diskWriter.js for how they leave.
//
// Stores (database version 2):
//   events  one record per event        {id (auto), user, segmentId, event}
//   files   result and display logs     {path, user, segmentId, content}
//   meta    key/value                   {key, value}   (e.g. the folder handle)
//   logs    legacy v1 records, only read to export them once, then deleted

const DB_NAME = 'visione-vbs-logs';
const DB_VERSION = 2;

function request(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB request failed.'));
  });
}

function done(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed.'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted.'));
  });
}

function openDb() {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB_NAME, DB_VERSION);
    open.onupgradeneeded = () => {
      const db = open.result;
      if (!db.objectStoreNames.contains('events')) {
        db.createObjectStore('events', { keyPath: 'id', autoIncrement: true })
          .createIndex('by_segment', 'segmentId', { unique: false });
      }
      if (!db.objectStoreNames.contains('files')) {
        db.createObjectStore('files', { keyPath: 'path' })
          .createIndex('by_segment', 'segmentId', { unique: false });
      }
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta', { keyPath: 'key' });
      }
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error || new Error('Unable to open IndexedDB.'));
  });
}

export function isLogStoreAvailable() {
  return typeof window !== 'undefined' && typeof indexedDB !== 'undefined';
}

export function createLogStore() {
  let dbPromise = null;
  const db = () => {
    if (!dbPromise) dbPromise = openDb();
    return dbPromise;
  };

  return {
    /** @param {Array<{user: string, segmentId: string, event: object}>} records */
    async addEvents(records) {
      if (!records.length) return;
      const tx = (await db()).transaction('events', 'readwrite');
      const store = tx.objectStore('events');
      records.forEach((record) => store.add(record));
      await done(tx);
    },

    /** @param {{path: string, user: string, segmentId: string, content: string}} file */
    async putFile(file) {
      const tx = (await db()).transaction('files', 'readwrite');
      tx.objectStore('files').put(file);
      await done(tx);
    },

    /** Segment ids that have at least one event, oldest first. */
    async listSegmentIds() {
      const index = (await db()).transaction('events').objectStore('events').index('by_segment');
      const ids = [];
      await new Promise((resolve, reject) => {
        const cursorReq = index.openKeyCursor(null, 'nextunique');
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (!cursor) return resolve();
          ids.push(String(cursor.key));
          cursor.continue();
        };
        cursorReq.onerror = () => reject(cursorReq.error);
      });
      return ids.sort();
    },

    /** Events of a segment, in the order they were logged. */
    async readEvents(segmentId) {
      const index = (await db()).transaction('events').objectStore('events').index('by_segment');
      const rows = await request(index.getAll(IDBKeyRange.only(segmentId)));
      return rows.sort((a, b) => a.id - b.id);
    },

    async readFiles(segmentId) {
      const index = (await db()).transaction('files').objectStore('files').index('by_segment');
      return request(index.getAll(IDBKeyRange.only(segmentId)));
    },

    async deleteSegment(segmentId) {
      const tx = (await db()).transaction(['events', 'files'], 'readwrite');
      for (const name of ['events', 'files']) {
        const index = tx.objectStore(name).index('by_segment');
        const cursorReq = index.openKeyCursor(IDBKeyRange.only(segmentId));
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (!cursor) return;
          tx.objectStore(name).delete(cursor.primaryKey);
          cursor.continue();
        };
      }
      await done(tx);
    },

    async countEvents() {
      return request((await db()).transaction('events').objectStore('events').count());
    },

    async countFiles() {
      return request((await db()).transaction('files').objectStore('files').count());
    },

    async getMeta(key) {
      const row = await request((await db()).transaction('meta').objectStore('meta').get(key));
      return row ? row.value : undefined;
    },

    async setMeta(key, value) {
      const tx = (await db()).transaction('meta', 'readwrite');
      tx.objectStore('meta').put({ key, value });
      await done(tx);
    },

    /** Records written by the previous logger (database version 1), if any. */
    async readLegacy() {
      const database = await db();
      if (!database.objectStoreNames.contains('logs')) return [];
      return request(database.transaction('logs').objectStore('logs').getAll());
    },

    async clearLegacy() {
      const database = await db();
      if (!database.objectStoreNames.contains('logs')) return;
      const tx = database.transaction('logs', 'readwrite');
      tx.objectStore('logs').clear();
      await done(tx);
    }
  };
}
