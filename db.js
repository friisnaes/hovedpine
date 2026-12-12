/* Hovedpinedagbog – lokal lagring i IndexedDB.
   Data forlader aldrig telefonen. Skemaændringer må kun tilføje, aldrig slette data. */
(function (root) {
  'use strict';
  const DB_VERSION = 1;
  const STORE_KEYS = {
    days: 'date', episodes: 'id', intakes: 'id', meds: 'id', factors: 'id', events: 'id',
    profile: 'key', settings: 'key', snapshots: 'id',
  };

  function req(r) {
    return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  }
  function done(tx) {
    return new Promise((res, rej) => {
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
      tx.onabort = () => rej(tx.error || new Error('Transaktionen blev afbrudt'));
    });
  }

  class Store {
    constructor(name) { this.name = name; this.db = null; }
    async open() {
      if (this.db) return this.db;
      this.db = await new Promise((res, rej) => {
        const r = indexedDB.open(this.name, DB_VERSION);
        r.onupgradeneeded = (e) => {
          const db = r.result;
          // Version 1: opret de stores, der mangler. Fremtidige versioner tilføjer – sletter aldrig.
          Object.keys(STORE_KEYS).forEach((s) => {
            if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: STORE_KEYS[s] });
          });
          void e;
        };
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
        r.onblocked = () => rej(new Error('Databasen er åben i en anden fane. Luk de andre faner og prøv igen.'));
      });
      this.db.onversionchange = () => { this.db.close(); this.db = null; };
      return this.db;
    }
    async all(store) {
      const db = await this.open();
      return req(db.transaction(store).objectStore(store).getAll());
    }
    async get(store, key) {
      const db = await this.open();
      return req(db.transaction(store).objectStore(store).get(key));
    }
    async put(store, value) {
      const db = await this.open();
      const tx = db.transaction(store, 'readwrite');
      tx.objectStore(store).put(value);
      return done(tx);
    }
    async putMany(store, values) {
      const db = await this.open();
      const tx = db.transaction(store, 'readwrite');
      values.forEach((v) => tx.objectStore(store).put(v));
      return done(tx);
    }
    async del(store, key) {
      const db = await this.open();
      const tx = db.transaction(store, 'readwrite');
      tx.objectStore(store).delete(key);
      return done(tx);
    }
    /* Flere ændringer i én transaktion: enten lykkes alle, eller ingen. */
    async batch(ops) {
      const db = await this.open();
      const stores = Array.from(new Set(ops.map((o) => o.store)));
      const tx = db.transaction(stores, 'readwrite');
      ops.forEach((o) => {
        const os = tx.objectStore(o.store);
        if (o.op === 'put') os.put(o.value); else if (o.op === 'del') os.delete(o.key);
      });
      return done(tx);
    }
    async dumpAll(storeList) {
      const db = await this.open();
      const tx = db.transaction(storeList);
      const out = {};
      await Promise.all(storeList.map(async (s) => { out[s] = await req(tx.objectStore(s).getAll()); }));
      return out;
    }
    /* Erstat alle data atomart. Fejler noget, er intet ændret. */
    async replaceAll(data, storeList) {
      const db = await this.open();
      const tx = db.transaction(storeList, 'readwrite');
      storeList.forEach((s) => {
        const os = tx.objectStore(s);
        os.clear();
        (data[s] || []).forEach((v) => os.put(v));
      });
      return done(tx);
    }
    async clearAll(storeList) {
      const db = await this.open();
      const tx = db.transaction(storeList, 'readwrite');
      storeList.forEach((s) => tx.objectStore(s).clear());
      return done(tx);
    }
  }

  root.HDB = { Store, DB_VERSION };
})(typeof self !== 'undefined' ? self : this);
