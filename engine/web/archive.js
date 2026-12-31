import { BOX_HEAD, BOX_SNAPSHOT, boxKey, openBox, openHead, sealBox } from "./save-box.js";

export const EVENT_ARCHIVE = 43;
export const FEATURE_ARCHIVE = 65536;
export const ARCHIVE_RESULT = { ok: 0, failed: 1, missing: 2, damaged: 3, tooLarge: 4 };
export const ARCHIVE_OP = { save: 1, load: 2, groups: 3, list: 4, delete: 5, deleteGroup: 6 };
export const ARCHIVE_LISTED = 128;

const META = 14;
const LABEL = 128;
const KEY = /^[0-9a-z_-]{1,64}$/;
const NOTHING = new Uint8Array();
const decoder = new TextDecoder();

function packMeta(millis, { version, kind, label }) {
  const meta = new Uint8Array(META + label.length);
  const view = new DataView(meta.buffer);
  view.setBigInt64(0, BigInt(millis), true);
  view.setUint32(8, version, true);
  meta[12] = kind;
  meta[13] = label.length;
  meta.set(label, META);
  return meta;
}

const millisOf = (meta) => Number(new DataView(meta.buffer, meta.byteOffset).getBigInt64(0, true));

const newer = (a, b) => b.millis - a.millis || (a.name < b.name ? 1 : -1);

function packList(op, group, entries, from) {
  const shown = entries.slice(from, from + ARCHIVE_LISTED);
  const encoder = new TextEncoder();
  const bytes = [op, group.length, ...encoder.encode(group)];
  const number = (value, size) => {
    for (let k = 0; k < size; k += 1) bytes.push(Math.floor(value / 256 ** k) & 255);
  };
  number(shown.length, 2);
  number(entries.length, 4);
  for (const { name, damaged, size, snapshots, meta } of shown) {
    bytes.push(name.length, ...encoder.encode(name), damaged ? 1 : 0);
    number(size, 4);
    number(snapshots, 4);
    number(meta.length, 2);
    bytes.push(...meta);
  }
  return Uint8Array.from(bytes);
}

function memoryShelf() {
  const records = new Map();
  const place = (group, name) => `${group}/${name}`;
  return {
    read(group, name, done) {
      done(null, records.get(place(group, name)) ?? null);
    },
    write(group, name, edit, done) {
      records.set(place(group, name), { group, name, ...edit(records.get(place(group, name)) ?? null) });
      done(null);
    },
    list(group, done) {
      done(null, [...records.values()].filter((record) => group === null || record.group === group));
    },
    remove(group, name, done) {
      const gone = [...records.values()].filter((record) => record.group === group && (name === null || record.name === name));
      for (const record of gone) records.delete(place(record.group, record.name));
      done(null, gone.length);
    },
    clear: () => records.clear(),
  };
}

function databaseShelf(database) {
  let opening = null;

  function connect() {
    opening ??= new Promise((resolve, reject) => {
      const request = indexedDB.open(database, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore("heads");
        request.result.createObjectStore("bodies");
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const forget = () => {
          db.close();
          opening = null;
        };
        db.onversionchange = forget;
        db.onclose = forget;
        resolve(db);
      };
    });
    return opening;
  }

  async function run(mode, work) {
    let db;
    try {
      db = await connect();
    } catch (error) {
      opening = null;
      throw error;
    }
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(["heads", "bodies"], mode, { durability: "strict" });
      let value = null;
      transaction.oncomplete = () => resolve(value);
      transaction.onabort = () => reject(transaction.error ?? new Error("the transaction was aborted"));
      work(transaction.objectStore("heads"), transaction.objectStore("bodies"), (result) => {
        value = result;
      });
    });
  }

  const settle = (task, done) => task.then((value) => done(null, value)).catch((error) => done(error));
  const range = (group, name) => (name === null ? IDBKeyRange.bound([group], [group, []]) : IDBKeyRange.only([group, name]));

  return {
    read(group, name, done) {
      settle(run("readonly", (_heads, bodies, give) => {
        const request = bodies.get([group, name]);
        request.onsuccess = () => give(request.result ?? null);
      }), done);
    },
    write(group, name, edit, done) {
      settle(run("readwrite", (heads, bodies) => {
        const request = bodies.get([group, name]);
        request.onsuccess = () => {
          const { head, size, spareHead, spareSize, body, spare } = edit(request.result ?? null);
          heads.put({ head, size, spareHead, spareSize }, [group, name]);
          bodies.put({ body, spare }, [group, name]);
        };
      }), done);
    },
    list(group, done) {
      settle(run("readonly", (heads, _bodies, give) => {
        const inside = group === null ? IDBKeyRange.lowerBound([]) : range(group, null);
        const keys = heads.getAllKeys(inside);
        const values = heads.getAll(inside);
        values.onsuccess = () => give(values.result.map((value, k) => ({ ...value, group: keys.result[k][0], name: keys.result[k][1] })));
      }), done);
    },
    remove(group, name, done) {
      settle(run("readwrite", (heads, bodies, give) => {
        const count = heads.count(range(group, name));
        count.onsuccess = () => give(count.result);
        heads.delete(range(group, name));
        bodies.delete(range(group, name));
      }), done);
    },
    clear: () => {},
  };
}

export function createArchive({ name, deliver, preview = false, memory = false }) {
  const key = boxKey(name);
  const shelf = memory ? memoryShelf() : databaseShelf(`${name}.archives`);
  let clock = 0;
  let asked = [];
  let ready = [];
  let busy = false;

  const open = (bytes) => bytes && openBox(key, BOX_SNAPSHOT, bytes);
  const headOf = (bytes) => bytes && bytes.slice(0, BOX_HEAD + META + LABEL);

  const known = ({ group, name }) => [group, name].every((key) => typeof key === "string" && KEY.test(key));

  function look(row) {
    for (const [head, size] of [[row.head, row.size], [row.spareHead, row.spareSize]]) {
      const box = head && openHead(key, BOX_SNAPSHOT, head, size);
      if (box && box.meta.length >= META && box.meta.length <= META + LABEL) {
        return { name: row.name, group: row.group, damaged: false, size: box.length, snapshots: 1, meta: box.meta, millis: millisOf(box.meta) };
      }
    }
    return { name: row.name, group: row.group, damaged: true, size: 0, snapshots: 1, meta: NOTHING, millis: 0 };
  }

  function save(request, done) {
    if (request.payload.length !== request.amount) {
      done({ code: ARCHIVE_RESULT.tooLarge, amount: request.amount });
      return;
    }
    clock = memory ? clock + 1000 : Math.max(Date.now(), clock + 1);
    const body = sealBox(key, BOX_SNAPSHOT, packMeta(clock, request), request.payload);
    const edit = (old) => {
      const spare = open(old?.body) ? old.body : (old?.spare ?? null);
      return { body, head: headOf(body), size: body.length, spare, spareHead: headOf(spare), spareSize: spare?.length ?? 0 };
    };
    shelf.write(request.group, request.name, edit, (error) => done({ code: error ? ARCHIVE_RESULT.failed : ARCHIVE_RESULT.ok, error }));
  }

  function load(request, done) {
    shelf.read(request.group, request.name, (error, record) => {
      if (error || !record) {
        done({ code: error ? ARCHIVE_RESULT.failed : ARCHIVE_RESULT.missing, error });
        return;
      }
      const main = open(record.body);
      const box = main ?? open(record.spare);
      if (!box) {
        done({ code: ARCHIVE_RESULT.damaged });
      } else if (box.payload.length > request.amount) {
        done({ code: ARCHIVE_RESULT.tooLarge, amount: box.payload.length });
      } else {
        const bytes = new Uint8Array(2 + box.payload.length);
        bytes.set([ARCHIVE_OP.load, main ? 0 : 1]);
        bytes.set(box.payload, 2);
        done({ code: ARCHIVE_RESULT.ok, amount: box.payload.length, bytes });
      }
    });
  }

  function groupsOf(entries) {
    const groups = new Map();
    for (const entry of entries) {
      const newest = groups.get(entry.group);
      if (newest) newest.snapshots += 1;
      else groups.set(entry.group, { ...entry, name: entry.group });
    }
    return [...groups.values()].sort(newer);
  }

  function list(request, done) {
    const whole = request.op === ARCHIVE_OP.groups;
    shelf.list(whole ? null : request.group, (error, rows) => {
      const entries = error ? [] : rows.filter(known).map(look).sort(newer);
      const shown = whole ? groupsOf(entries) : entries;
      done({ code: error ? ARCHIVE_RESULT.failed : ARCHIVE_RESULT.ok, error, amount: shown.length, bytes: packList(request.op, request.group, shown, request.amount) });
    });
  }

  function remove(request, done) {
    shelf.remove(request.group, request.op === ARCHIVE_OP.deleteGroup ? null : request.name, (error, count) => {
      done({ code: error ? ARCHIVE_RESULT.failed : count > 0 ? ARCHIVE_RESULT.ok : ARCHIVE_RESULT.missing, error });
    });
  }

  const work = {
    [ARCHIVE_OP.save]: save,
    [ARCHIVE_OP.load]: load,
    [ARCHIVE_OP.groups]: list,
    [ARCHIVE_OP.list]: list,
    [ARCHIVE_OP.delete]: remove,
    [ARCHIVE_OP.deleteGroup]: remove,
  };

  function pump() {
    if (busy || asked.length === 0) return;
    busy = true;
    const request = asked.shift();
    const done = ({ code, amount = 0, bytes = NOTHING, error }) => {
      if (error) console.warn("archive:", error);
      ready.push({ id: request.id, code, amount, bytes });
      busy = false;
      pump();
    };
    try {
      work[request.op](request, done);
    } catch (error) {
      done({ code: ARCHIVE_RESULT.failed, error });
    }
  }

  return {
    featureBit: () => (preview || (!memory && typeof indexedDB === "undefined") ? 0 : FEATURE_ARCHIVE),
    ask(host, op, id, group, groupLength, name, nameLength, label, labelLength, kind, version, amount, payload, payloadLength) {
      if (preview) return;
      asked.push({
        op,
        id,
        group: decoder.decode(host.readBytes(group, groupLength)),
        name: decoder.decode(host.readBytes(name, nameLength)),
        label: host.readBytes(label, labelLength),
        kind,
        version,
        amount,
        payload: host.readBytes(payload, payloadLength),
      });
      pump();
    },
    drain() {
      const results = ready;
      ready = [];
      for (const { id, code, amount, bytes } of results) deliver(id, code, amount, bytes);
    },
    reset() {
      clock = 0;
      asked = [];
      ready = [];
      shelf.clear();
    },
  };
}
