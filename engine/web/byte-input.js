export function byteInput(send) {
  let current;
  function lend(bytes, run) {
    const previous = current;
    current = bytes;
    try {
      run();
    } finally {
      current = previous;
    }
  }
  return {
    lend,
    deliver(kind, id, status, bytes) {
      lend(bytes, () => send(kind, id, status, bytes.length));
    },
    read(host, offset, pointer, capacity) {
      if (!current || offset < 0 || offset >= current.length) return 0;
      return host.writeBytes(pointer, current.subarray(offset, offset + (capacity >>> 0)));
    },
  };
}
