export function byteInput(send) {
  let current;
  return {
    deliver(kind, id, status, bytes) {
      const previous = current;
      current = bytes;
      try {
        send(kind, id, status, bytes.length);
      } finally {
        current = previous;
      }
    },
    read(host, offset, pointer, capacity) {
      if (!current || offset < 0 || offset >= current.length) return 0;
      return host.writeBytes(pointer, current.subarray(offset, offset + (capacity >>> 0)));
    },
  };
}
