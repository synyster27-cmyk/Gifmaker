/* =========================================================================
 * projectStore.js – local persistence for GIF Studio projects (IndexedDB)
 * Exposes a single global: ProjectStore
 *
 * Why IndexedDB (and not the Capacitor Filesystem plugin)?
 *   - identical behaviour inside the Android WebView and in a normal browser
 *   - Blobs are stored natively (no base64 inflation of every frame)
 *   - a project is written in ONE transaction, so a crash/kill mid-save can
 *     never leave a half-written project behind
 *
 * Layout
 *   projects : key = project id   -> { id, name, thumb, createdAt, updatedAt, frameCount,
 *                                      width, height, doc }  (doc = full editable state)
 *   sources  : key = "<projectId>:<srcId>" -> { key, projectId, srcId, blob, width, height }
 *
 * The special id ProjectStore.DRAFT_ID holds the autosave draft; it is hidden
 * from list().
 * ========================================================================= */
(function (global) {
  'use strict';

  var DB_NAME = 'gif-studio';
  var DB_VERSION = 1;
  var DRAFT_ID = '__autosave__';
  var dbPromise = null;

  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      if (!global.indexedDB) { reject(new Error('Local storage is not available in this browser.')); return; }
      var req = global.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('sources')) db.createObjectStore('sources', { keyPath: 'key' });
      };
      req.onsuccess = function () {
        var db = req.result;
        db.onversionchange = function () { db.close(); dbPromise = null; };
        resolve(db);
      };
      req.onerror = function () { reject(req.error || new Error('Could not open local storage.')); };
      req.onblocked = function () { reject(new Error('Local storage is blocked by another tab.')); };
    });
    dbPromise.catch(function () { dbPromise = null; });
    return dbPromise;
  }

  function reqResult(request) {
    return new Promise(function (resolve, reject) {
      request.onsuccess = function () { resolve(request.result); };
      request.onerror = function () { reject(request.error); };
    });
  }

  function sourceKey(projectId, srcId) { return projectId + ':' + srcId; }
  function sourceRange(projectId) {
    return global.IDBKeyRange.bound(projectId + ':', projectId + ':\uffff');
  }

  function newId() {
    return 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  /** Saved projects, newest first (the autosave draft is not included). */
  function listProjects() {
    return open().then(function (db) {
      return new Promise(function (resolve, reject) {
        var req = db.transaction('projects', 'readonly').objectStore('projects').getAll();
        req.onsuccess = function () {
          var rows = (req.result || []).filter(function (r) { return r.id !== DRAFT_ID; });
          rows.sort(function (a, b) { return b.updatedAt - a.updatedAt; });
          resolve(rows.map(function (r) {
            return {
              id: r.id, name: r.name, thumb: r.thumb, createdAt: r.createdAt, updatedAt: r.updatedAt,
              frameCount: r.frameCount, width: r.width, height: r.height
            };
          }));
        };
        req.onerror = function () { reject(req.error); };
      });
    });
  }

  function getRecord(id) {
    return open().then(function (db) {
      return reqResult(db.transaction('projects', 'readonly').objectStore('projects').get(id));
    });
  }

  /** Keys of the sources already stored for a project -> Set of srcIds. */
  function sourceIds(projectId) {
    return open().then(function (db) {
      return reqResult(db.transaction('sources', 'readonly').objectStore('sources')
        .getAllKeys(sourceRange(projectId)));
    }).then(function (keys) {
      var set = {};
      var prefix = projectId + ':';
      keys.forEach(function (k) { set[String(k).slice(prefix.length)] = true; });
      return set;
    });
  }

  /**
   * Write a project atomically.
   *   meta     { id, name, thumb, createdAt, updatedAt, frameCount, width, height, doc }
   *   sources  [{ srcId, blob, width, height }]  new/changed sources to store
   *   keep     [srcId, ...]  every source the project still references; all others are deleted
   */
  function save(meta, sources, keep) {
    var keepSet = {};
    keep.forEach(function (k) { keepSet[String(k)] = true; });
    var id = meta.id;

    return open().then(function (db) {
      return new Promise(function (resolve, reject) {
        var t = db.transaction(['projects', 'sources'], 'readwrite');
        var projects = t.objectStore('projects');
        var src = t.objectStore('sources');

        sources.forEach(function (s) {
          src.put({ key: sourceKey(id, s.srcId), projectId: id, srcId: String(s.srcId), blob: s.blob, width: s.width, height: s.height });
        });
        projects.put(meta);

        // drop sources the project no longer references
        var cur = src.openKeyCursor(sourceRange(id));
        var prefix = id + ':';
        cur.onsuccess = function () {
          var c = cur.result;
          if (!c) return;
          if (!keepSet[String(c.key).slice(prefix.length)]) src.delete(c.key);
          c.continue();
        };

        t.oncomplete = function () { resolve(); };
        t.onerror = function () { reject(t.error || new Error('Could not write the project')); };
        t.onabort = function () { reject(t.error || new Error('Saving was aborted (is the device storage full?)')); };
      });
    });
  }

  /** Load a project: { record, sources: { srcId: { blob, width, height } } } */
  function load(id) {
    return open().then(function (db) {
      return new Promise(function (resolve, reject) {
        var t = db.transaction(['projects', 'sources'], 'readonly');
        var rec = t.objectStore('projects').get(id);
        var srcReq = t.objectStore('sources').getAll(sourceRange(id));
        t.oncomplete = function () {
          if (!rec.result) { resolve(null); return; }
          var map = {};
          (srcReq.result || []).forEach(function (r) { map[r.srcId] = { blob: r.blob, width: r.width, height: r.height }; });
          resolve({ record: rec.result, sources: map });
        };
        t.onerror = function () { reject(t.error); };
        t.onabort = function () { reject(t.error); };
      });
    });
  }

  function remove(id) {
    return open().then(function (db) {
      return new Promise(function (resolve, reject) {
        var t = db.transaction(['projects', 'sources'], 'readwrite');
        t.objectStore('projects').delete(id);
        t.objectStore('sources').delete(sourceRange(id));
        t.oncomplete = function () { resolve(); };
        t.onerror = function () { reject(t.error); };
        t.onabort = function () { reject(t.error); };
      });
    });
  }

  function rename(id, name) {
    return getRecord(id).then(function (rec) {
      if (!rec) throw new Error('Project not found');
      rec.name = name;
      rec.doc.name = name;
      return open().then(function (db) {
        return new Promise(function (resolve, reject) {
          var t = db.transaction('projects', 'readwrite');
          t.objectStore('projects').put(rec);
          t.oncomplete = function () { resolve(); };
          t.onerror = function () { reject(t.error); };
          t.onabort = function () { reject(t.error); };
        });
      });
    });
  }

  /** Ask the browser not to evict our data under storage pressure (best effort). */
  function requestPersistence() {
    try {
      if (global.navigator && navigator.storage && navigator.storage.persist) {
        return navigator.storage.persist().catch(function () { return false; });
      }
    } catch (e) { /* ignore */ }
    return Promise.resolve(false);
  }

  global.ProjectStore = {
    DRAFT_ID: DRAFT_ID,
    newId: newId,
    list: listProjects,
    get: getRecord,
    sourceIds: sourceIds,
    save: save,
    load: load,
    remove: remove,
    rename: rename,
    requestPersistence: requestPersistence
  };
})(window);
