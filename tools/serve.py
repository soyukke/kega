"""開発用の配信 (./kega serve)。python3 -m http.server と同じだが、どの応答にも Cache-Control: no-store を付ける
(build し直した後、普通に読み直すだけで engine の js・音・絵が今のファイルになる)。

  python3 tools/serve.py <ポート> <配信する dir>
"""

import functools
import http.server
import sys


class Fresh(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


class Server(http.server.ThreadingHTTPServer):
    request_queue_size = 128
    allow_reuse_address = True
    daemon_threads = True


def main():
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    port = int(sys.argv[1])
    handler = functools.partial(Fresh, directory=sys.argv[2])
    server = Server(("", port), handler)
    print(f"http://127.0.0.1:{port}/ を配信する (止めるのは Ctrl-C)", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
