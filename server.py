import http.server
import socketserver
import json
import os
import sys
import urllib.parse

import koha_sync

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else int(os.environ.get("PORT", 5055))
DIRECTORY = os.path.dirname(os.path.abspath(__file__))
BOOKS_FILE = os.path.join(DIRECTORY, "books.json")
LAYOUT_FILE = os.path.join(DIRECTORY, "library_layout.json")

class LibraryHTTPRequestHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=DIRECTORY, **kwargs)

    def copyfile(self, source, outputfile):
        try:
            super().copyfile(source, outputfile)
        except (ConnectionResetError, ConnectionAbortedError, BrokenPipeError):
            pass

    def end_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Cache-Control", "no-cache, no-store, must-revalidate")
        super().end_headers()

    def guess_type(self, path):
        if path.endswith(".glb"):
            return "model/gltf-binary"
        if path.endswith(".gltf"):
            return "model/gltf+json"
        if path.endswith(".json"):
            return "application/json; charset=utf-8"
        if path.endswith(".js"):
            return "application/javascript; charset=utf-8"
        if path.endswith(".css"):
            return "text/css; charset=utf-8"
        return super().guess_type(path)

    def do_OPTIONS(self):
        self.send_response(200)
        self.end_headers()

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/api/books":
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.end_headers()
            if os.path.exists(BOOKS_FILE):
                with open(BOOKS_FILE, "r", encoding="utf-8") as f:
                    self.wfile.write(f.read().encode("utf-8"))
            else:
                self.wfile.write(b"[]")
            return

        if parsed.path == "/api/client-log":
            content_length = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(content_length).decode("utf-8")
            print(f"[CLIENT LOG]: {body}", flush=True)
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(b'{"status":"ok"}')
            return

        if parsed.path == "/api/categories":
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.end_headers()
            if os.path.exists(LAYOUT_FILE):
                with open(LAYOUT_FILE, "r", encoding="utf-8") as f:
                    data = json.load(f)
                    self.wfile.write(json.dumps(data.get("categories", []), ensure_ascii=False).encode("utf-8"))
            else:
                self.wfile.write(b"[]")
            return

        if parsed.path == "/api/layout":
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.end_headers()
            if os.path.exists(LAYOUT_FILE):
                with open(LAYOUT_FILE, "r", encoding="utf-8") as f:
                    self.wfile.write(f.read().encode("utf-8"))
            else:
                self.wfile.write(b"{}")
            return

        if parsed.path == "/api/koha/config":
            self._send_json(200, koha_sync.get_config())
            return

        if parsed.path == "/api/koha/status":
            self._send_json(200, koha_sync.get_sync_status())
            return

        if parsed.path == "/api/koha/pending":
            self._send_json(200, koha_sync.get_pending_books())
            return

        if parsed.path == "/api/koha/overdue":
            self._send_json(200, koha_sync.get_overdue_books())
            return

        if parsed.path == "/api/koha/mock":
            self._send_json(200, koha_sync.get_mock_state())
            return

        if parsed.path == "/api/koha/staged":
            self._send_json(200, koha_sync.get_staged_summary())
            return
        
        super().do_GET()

    def _send_json(self, code, data):
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.end_headers()
        self.wfile.write(json.dumps(data, ensure_ascii=False).encode("utf-8"))

    def _read_json_body(self):
        content_length = int(self.headers.get("Content-Length", 0))
        body = self.rfile.read(content_length).decode("utf-8") if content_length else "{}"
        return json.loads(body) if body.strip() else {}

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/api/books":
            content_length = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(content_length).decode("utf-8")
            try:
                new_book = json.loads(body)
                books = []
                if os.path.exists(BOOKS_FILE):
                    with open(BOOKS_FILE, "r", encoding="utf-8") as f:
                        books = json.load(f)
                
                # Check for duplicate ID or barcode
                if not new_book.get("id"):
                    new_book["id"] = f"BK-{len(books) + 1:03d}"
                
                books.append(new_book)
                with open(BOOKS_FILE, "w", encoding="utf-8") as f:
                    json.dump(books, f, indent=2, ensure_ascii=False)
                
                self.send_response(201)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.end_headers()
                self.wfile.write(json.dumps(new_book, ensure_ascii=False).encode("utf-8"))
            except Exception as e:
                self.send_response(400)
                self.end_headers()
                self.wfile.write(json.dumps({"error": str(e)}).encode("utf-8"))
            return

        if parsed.path == "/api/client-log":
            content_length = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(content_length).decode("utf-8")
            print(f"[CLIENT LOG]: {body}", flush=True)
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(b'{"status":"ok"}')
            return

        if parsed.path == "/api/categories":
            content_length = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(content_length).decode("utf-8")
            try:
                new_cat = json.loads(body)
                if not new_cat.get("id"):
                    # Slugify name or generate ID
                    new_cat["id"] = new_cat.get("name", "cat").lower().replace(" ", "_")[:20]
                
                if os.path.exists(LAYOUT_FILE):
                    with open(LAYOUT_FILE, "r", encoding="utf-8") as f:
                        data = json.load(f)
                    
                    categories = data.get("categories", [])
                    # Check if already exists; if so, update
                    idx = next((i for i, c in enumerate(categories) if c["id"] == new_cat["id"]), None)
                    if idx is not None:
                        categories[idx] = new_cat
                    else:
                        categories.append(new_cat)
                    data["categories"] = categories

                    # If rows/shelves were assigned in new_cat, update those shelves
                    assigned_side = new_cat.get("side", "left")
                    assigned_rows = new_cat.get("rows", [])
                    for s in data.get("shelves", []):
                        if s.get("side") == assigned_side and s.get("row") in assigned_rows:
                            s["category"] = new_cat["id"]

                    with open(LAYOUT_FILE, "w", encoding="utf-8") as f:
                        json.dump(data, f, indent=2, ensure_ascii=False)
                    
                    self.send_response(201)
                    self.send_header("Content-Type", "application/json; charset=utf-8")
                    self.end_headers()
                    self.wfile.write(json.dumps(new_cat, ensure_ascii=False).encode("utf-8"))
                else:
                    self.send_response(500)
                    self.end_headers()
            except Exception as e:
                self.send_response(400)
                self.end_headers()
                self.wfile.write(json.dumps({"error": str(e)}).encode("utf-8"))
            return

        if parsed.path == "/api/shelves/category":
            # Assign category to shelf or row
            content_length = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(content_length).decode("utf-8")
            try:
                payload = json.loads(body)
                cat_id = payload.get("categoryId")
                shelf_name = payload.get("shelfName")
                side = payload.get("side")
                row = payload.get("row")
                category_mode = payload.get("categoryMode")
                category_front = payload.get("categoryFront")
                category_back = payload.get("categoryBack")
                custom_sticker_text = payload.get("customStickerText")
                custom_sticker_front = payload.get("customStickerFront")
                custom_sticker_back = payload.get("customStickerBack")

                if os.path.exists(LAYOUT_FILE):
                    with open(LAYOUT_FILE, "r", encoding="utf-8") as f:
                        data = json.load(f)
                    
                    # Update matching shelves
                    for s in data.get("shelves", []):
                        match = False
                        if shelf_name and s.get("name") == shelf_name:
                            match = True
                        elif side and row is not None and s.get("side") == side and s.get("row") == int(row):
                            match = True
                        
                        if match:
                            if cat_id is not None:
                                s["category"] = cat_id
                            if category_mode is not None:
                                s["category_mode"] = category_mode
                            if category_front is not None:
                                s["category_front"] = category_front
                            if category_back is not None:
                                s["category_back"] = category_back
                            if custom_sticker_text is not None:
                                s["custom_sticker_text"] = custom_sticker_text
                            if custom_sticker_front is not None:
                                s["custom_sticker_front"] = custom_sticker_front
                            if custom_sticker_back is not None:
                                s["custom_sticker_back"] = custom_sticker_back

                    # Also update category row lists to stay in sync
                    if side and row is not None:
                        row_int = int(row)
                        for cat in data.get("categories", []):
                            if cat.get("side") == side:
                                if cat.get("id") == cat_id:
                                    if "rows" not in cat: cat["rows"] = []
                                    if row_int not in cat["rows"]:
                                        cat["rows"].append(row_int)
                                        cat["rows"].sort()
                                else:
                                    # Remove row from old category
                                    if "rows" in cat and row_int in cat["rows"]:
                                        cat["rows"].remove(row_int)

                    with open(LAYOUT_FILE, "w", encoding="utf-8") as f:
                        json.dump(data, f, indent=2, ensure_ascii=False)
                    
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json; charset=utf-8")
                    self.end_headers()
                    self.wfile.write(json.dumps({"success": True, "message": "Shelf category updated"}).encode("utf-8"))
                else:
                    self.send_response(500)
                    self.end_headers()
            except Exception as e:
                self.send_response(400)
                self.end_headers()
                self.wfile.write(json.dumps({"error": str(e)}).encode("utf-8"))
            return

        if parsed.path == "/api/shelves/position":
            content_length = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(content_length).decode("utf-8")
            try:
                payload = json.loads(body)
                shelf_name = payload.get("shelfName")
                three_pos = payload.get("threePos")
                reset = payload.get("reset", False)

                if os.path.exists(LAYOUT_FILE):
                    with open(LAYOUT_FILE, "r", encoding="utf-8") as f:
                        data = json.load(f)
                    
                    target_shelf = None
                    for s in data.get("shelves", []):
                        if "default_three_pos" not in s and "three_pos" in s:
                            s["default_three_pos"] = list(s["three_pos"])
                        if s.get("name") == shelf_name:
                            target_shelf = s
                            if reset and "default_three_pos" in s:
                                s["three_pos"] = list(s["default_three_pos"])
                            elif three_pos:
                                s["three_pos"] = [float(three_pos[0]), float(three_pos[1]), float(three_pos[2])]
                            break
                    
                    if target_shelf:
                        with open(LAYOUT_FILE, "w", encoding="utf-8") as f:
                            json.dump(data, f, indent=2, ensure_ascii=False)
                        self.send_response(200)
                        self.send_header("Content-Type", "application/json; charset=utf-8")
                        self.end_headers()
                        self.wfile.write(json.dumps({"success": True, "shelf": target_shelf}).encode("utf-8"))
                        return
                    else:
                        self.send_response(404)
                        self.end_headers()
                        self.wfile.write(json.dumps({"error": "Shelf not found"}).encode("utf-8"))
                        return
                else:
                    self.send_response(500)
                    self.end_headers()
            except Exception as e:
                self.send_response(400)
                self.end_headers()
                self.wfile.write(json.dumps({"error": str(e)}).encode("utf-8"))
            return

        if parsed.path == "/api/shelves/state":
            content_length = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(content_length).decode("utf-8")
            try:
                payload = json.loads(body)
                updates = payload.get("shelves") or []
                if os.path.exists(LAYOUT_FILE):
                    with open(LAYOUT_FILE, "r", encoding="utf-8") as f:
                        data = json.load(f)

                    by_name = {s.get("name"): s for s in data.get("shelves", [])}
                    updated_count = 0
                    for u in updates:
                        sname = u.get("name")
                        target = by_name.get(sname)
                        if not target:
                            continue
                        if "default_three_pos" not in target and "three_pos" in target:
                            target["default_three_pos"] = list(target["three_pos"])
                        if "hidden" in u:
                            target["hidden"] = bool(u["hidden"])
                        if "bag_order" in u:
                            target["bag_order"] = u["bag_order"]
                        if "three_pos" in u and isinstance(u["three_pos"], list) and len(u["three_pos"]) == 3:
                            target["three_pos"] = [float(u["three_pos"][0]), float(u["three_pos"][1]), float(u["three_pos"][2])]
                        updated_count += 1

                    with open(LAYOUT_FILE, "w", encoding="utf-8") as f:
                        json.dump(data, f, indent=2, ensure_ascii=False)

                    self.send_response(200)
                    self.send_header("Content-Type", "application/json; charset=utf-8")
                    self.end_headers()
                    self.wfile.write(json.dumps({"success": True, "updated": updated_count}).encode("utf-8"))
                    return
                else:
                    self.send_response(500)
                    self.end_headers()
            except Exception as e:
                self.send_response(400)
                self.end_headers()
                self.wfile.write(json.dumps({"error": str(e)}).encode("utf-8"))
            return

        if parsed.path == "/api/koha/config":
            try:
                payload = self._read_json_body()
                saved = koha_sync.save_config(payload)
                self._send_json(200, {"ok": True, "config": saved})
            except Exception as e:
                self._send_json(400, {"ok": False, "error": str(e)})
            return

        if parsed.path == "/api/koha/test":
            try:
                payload = self._read_json_body()
                self._send_json(200, koha_sync.test_koha_connection(payload))
            except Exception as e:
                self._send_json(400, {"ok": False, "message": str(e)})
            return

        if parsed.path == "/api/koha/sync":
            self._send_json(200, koha_sync.sync_with_koha())
            return

        if parsed.path == "/api/koha/match-dataset":
            try:
                payload = self._read_json_body()
                if payload.get("stageOnly"):
                    res = koha_sync.stage_dataset(payload.get("dataset", ""))
                else:
                    res = koha_sync.match_dataset_with_koha(payload.get("dataset"))
                self._send_json(200, res)
            except Exception as e:
                self._send_json(400, {"ok": False, "error": str(e)})
            return

        if parsed.path == "/api/koha/approve":
            try:
                payload = self._read_json_body()
                book = koha_sync.approve_pending_book(payload.get("pendingId"), payload.get("categoryId"))
                if book:
                    self._send_json(200, {"ok": True, "book": book})
                else:
                    self._send_json(404, {"ok": False, "error": "Pending book not found"})
            except Exception as e:
                self._send_json(400, {"ok": False, "error": str(e)})
            return

        if parsed.path == "/api/koha/dismiss":
            try:
                payload = self._read_json_body()
                koha_sync.dismiss_pending_book(payload.get("pendingId"))
                self._send_json(200, {"ok": True})
            except Exception as e:
                self._send_json(400, {"ok": False, "error": str(e)})
            return

        if parsed.path == "/api/koha/mock/add":
            try:
                payload = self._read_json_body()
                db = koha_sync.mock_add_book(payload.get("title", ""), payload.get("author", ""), payload.get("barcode", ""))
                self._send_json(200, {"ok": True, "mock": db})
            except Exception as e:
                self._send_json(400, {"ok": False, "error": str(e)})
            return

        if parsed.path == "/api/koha/mock/checkout":
            try:
                payload = self._read_json_body()
                db = koha_sync.mock_checkout_book(
                    payload.get("barcode", ""),
                    payload.get("patronId"),
                    payload.get("patronName"),
                    payload.get("cardNumber"),
                )
                self._send_json(200, {"ok": True, "mock": db})
            except Exception as e:
                self._send_json(400, {"ok": False, "error": str(e)})
            return

        if parsed.path == "/api/koha/mock/checkin":
            try:
                payload = self._read_json_body()
                db = koha_sync.mock_checkin_book(payload.get("barcode", ""))
                self._send_json(200, {"ok": True, "mock": db})
            except Exception as e:
                self._send_json(400, {"ok": False, "error": str(e)})
            return

        self.send_response(404)
        self.end_headers()

    def do_PUT(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path.startswith("/api/books/"):
            book_id = parsed.path.split("/")[-1]
            content_length = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(content_length).decode("utf-8")
            try:
                updated_data = json.loads(body)
                books = []
                if os.path.exists(BOOKS_FILE):
                    with open(BOOKS_FILE, "r", encoding="utf-8") as f:
                        books = json.load(f)
                
                updated_book = None
                for i, b in enumerate(books):
                    if b.get("id") == book_id or b.get("barcode") == book_id:
                        books[i].update(updated_data)
                        updated_book = books[i]
                        break
                
                if updated_book:
                    with open(BOOKS_FILE, "w", encoding="utf-8") as f:
                        json.dump(books, f, indent=2, ensure_ascii=False)
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json; charset=utf-8")
                    self.end_headers()
                    self.wfile.write(json.dumps(updated_book, ensure_ascii=False).encode("utf-8"))
                else:
                    self.send_response(404)
                    self.end_headers()
                    self.wfile.write(json.dumps({"error": "Book not found"}).encode("utf-8"))
            except Exception as e:
                self.send_response(400)
                self.end_headers()
                self.wfile.write(json.dumps({"error": str(e)}).encode("utf-8"))
            return

        if parsed.path.startswith("/api/categories/"):
            cat_id = parsed.path.split("/")[-1]
            content_length = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(content_length).decode("utf-8")
            try:
                updated_cat = json.loads(body)
                if os.path.exists(LAYOUT_FILE):
                    with open(LAYOUT_FILE, "r", encoding="utf-8") as f:
                        data = json.load(f)
                    
                    found = False
                    for i, c in enumerate(data.get("categories", [])):
                        if c["id"] == cat_id:
                            data["categories"][i].update(updated_cat)
                            found = True
                            break
                    
                    if found:
                        with open(LAYOUT_FILE, "w", encoding="utf-8") as f:
                            json.dump(data, f, indent=2, ensure_ascii=False)
                        self.send_response(200)
                        self.send_header("Content-Type", "application/json; charset=utf-8")
                        self.end_headers()
                        self.wfile.write(json.dumps(data["categories"][i], ensure_ascii=False).encode("utf-8"))
                    else:
                        self.send_response(404)
                        self.end_headers()
                else:
                    self.send_response(500)
                    self.end_headers()
            except Exception as e:
                self.send_response(400)
                self.end_headers()
                self.wfile.write(json.dumps({"error": str(e)}).encode("utf-8"))
            return

        self.send_response(404)
        self.end_headers()

    def do_DELETE(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path.startswith("/api/books/"):
            book_id = parsed.path.split("/")[-1]
            if os.path.exists(BOOKS_FILE):
                with open(BOOKS_FILE, "r", encoding="utf-8") as f:
                    books = json.load(f)
                books = [b for b in books if b.get("id") != book_id and b.get("barcode") != book_id]
                with open(BOOKS_FILE, "w", encoding="utf-8") as f:
                    json.dump(books, f, indent=2, ensure_ascii=False)
            
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({"success": True}).encode("utf-8"))
            return

        if parsed.path.startswith("/api/categories/"):
            cat_id = parsed.path.split("/")[-1]
            if os.path.exists(LAYOUT_FILE):
                with open(LAYOUT_FILE, "r", encoding="utf-8") as f:
                    data = json.load(f)
                data["categories"] = [c for c in data.get("categories", []) if c.get("id") != cat_id]
                # Reset shelves that had this category to novels
                for s in data.get("shelves", []):
                    if s.get("category") == cat_id:
                        s["category"] = "novels"
                with open(LAYOUT_FILE, "w", encoding="utf-8") as f:
                    json.dump(data, f, indent=2, ensure_ascii=False)
            
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({"success": True}).encode("utf-8"))
            return

        self.send_response(404)
        self.end_headers()

if __name__ == "__main__":
    koha_sync.start_background_poller()
    http.server.ThreadingHTTPServer.allow_reuse_address = True
    with http.server.ThreadingHTTPServer(("", PORT), LibraryHTTPRequestHandler) as httpd:
        print(f"==================================================")
        print(f"  3D Smart Library Server running on port {PORT} (Multi-threaded)")
        print(f"  Open in browser: http://localhost:{PORT}")
        print(f"==================================================")
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\nShutting down server...")
