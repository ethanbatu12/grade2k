#!/usr/bin/env python3
"""Tiny local web server for Grade 2K that tells the browser to always fetch the newest files
(so updates show up without hard-refreshing). Usage: python3 serve.py [port]"""
import http.server, os, sys

class NoCache(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-cache, must-revalidate')
        super().end_headers()
    def log_message(self, *args):
        pass

os.chdir(os.path.dirname(os.path.abspath(__file__)))
port = int(sys.argv[1]) if len(sys.argv) > 1 else 8420
http.server.ThreadingHTTPServer(('127.0.0.1', port), NoCache).serve_forever()
