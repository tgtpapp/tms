"""Back up private Supabase Storage objects to each tenant's own Google Drive.

Objects are downloaded by the Supabase CLI into STORAGE_BACKUP_DIR, packaged per tenant,
split into small Drive files, and described by a SHA-256 manifest. No file bytes or secrets
are printed to logs.
"""
import base64
import datetime as dt
import hashlib
import hmac
import json
import os
import re
from pathlib import Path, PurePosixPath
import sys
import tempfile
import urllib.request
import zipfile

import psycopg

BUCKETS = ("banner-designs", "banner-kho", "company-photos", "giay-to", "gioi-thieu")
CHUNK_BYTES = 2 * 1024 * 1024
KEEP = int(os.environ.get("STORAGE_BACKUP_KEEP", "30"))
VN = dt.timezone(dt.timedelta(hours=7))


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()


def gas(url: str, key: str, body: dict, timeout: int = 300) -> dict:
    req = urllib.request.Request(
        url,
        data=json.dumps({**body, "key": key}).encode("utf-8"),
        headers={"Content-Type": "text/plain;charset=utf-8"},
    )
    with urllib.request.urlopen(req, timeout=timeout) as response:
        result = json.loads(response.read().decode("utf-8"))
    if not result.get("ok"):
        raise RuntimeError("Google Drive Apps Script rejected the request")
    return result


def local_object(root: Path, bucket: str, name: str) -> Path:
    rel = PurePosixPath(name)
    if rel.is_absolute() or not rel.parts or any(p in ("", ".", "..") for p in rel.parts):
        raise RuntimeError("Unsafe Storage object path")
    candidates = (root / bucket / Path(*rel.parts), root / Path(*rel.parts),
                  root / bucket / bucket / Path(*rel.parts))
    for candidate in candidates:
        resolved = candidate.resolve()
        if resolved.is_relative_to(root.resolve()) and resolved.is_file():
            return resolved
    raise FileNotFoundError(f"Downloaded Storage object missing: {bucket}/{name}")


def delete_drive_snapshot(cur, tenant_id: str, url: str, key: str, manifest_id: str) -> bool:
    try:
        response = gas(url, key, {"action": "hs_get", "id": manifest_id})
        manifest = json.loads(base64.b64decode(response["data"]).decode("utf-8"))
        if manifest.get("format") != "tms-storage-backup" or manifest.get("tenant_id") != tenant_id:
            return False
        expected = cur.execute(
            "select app.backup_sig(%s::uuid, 'storage', %s)", (tenant_id, str(manifest.get("archive_sha256", "")))
        ).fetchone()[0]
        if not hmac.compare_digest(str(manifest.get("signature", "")), str(expected)):
            return False
        for chunk in manifest.get("chunks", []):
            gas(url, key, {"action": "hs_del", "id": chunk["drive_id"]}, 90)
        gas(url, key, {"action": "hs_del", "id": manifest_id}, 90)
        return True
    except Exception:
        return False


def main() -> None:
    root = Path(os.environ.get("STORAGE_BACKUP_DIR", "/tmp/tms-storage")).resolve()
    now = dt.datetime.now(VN)
    stamp = now.strftime("%Y-%m-%d_%H%M%S")
    failures = 0

    with psycopg.connect(autocommit=True) as conn:
        cur = conn.cursor()
        tenants = cur.execute(
            "select t.id::text, t.name, d.url, d.key "
            "from public.tenants t join public.tenant_drive d on d.tenant_id = t.id "
            "order by t.created_at"
        ).fetchall()
        unmatched = cur.execute(
            "select count(*) from storage.objects o "
            "left join public.tenants t on t.id::text = split_part(o.name, '/', 1) "
            "left join public.tenant_drive d on d.tenant_id = t.id "
            "where o.bucket_id = any(%s) and (t.id is null or d.tenant_id is null)",
            (list(BUCKETS),),
        ).fetchone()[0]
        if unmatched:
            raise RuntimeError(f"{unmatched} Storage object(s) have no matching tenant Drive configuration")

        object_rows = cur.execute(
            "select t.id::text, o.bucket_id, o.name, o.metadata, o.created_at, o.updated_at "
            "from storage.objects o "
            "join public.tenants t on t.id::text = split_part(o.name, '/', 1) "
            "where o.bucket_id = any(%s) order by t.id, o.bucket_id, o.name",
            (list(BUCKETS),),
        ).fetchall()

        # The workflow captures metadata before downloading the buckets. Compare it
        # with the database after download so a concurrent upload/delete/update cannot
        # silently produce a mixed or stale snapshot (including same-size replacements).
        metadata_file = os.environ.get("STORAGE_BACKUP_METADATA_FILE", "")
        if not metadata_file or not Path(metadata_file).is_file():
            raise RuntimeError("Missing pre-download Storage metadata snapshot")
        before = json.loads(Path(metadata_file).read_text(encoding="utf-8"))
        def fingerprint(rows):
            return sorted(
                (str(row["bucket"]), str(row["name"]), str(row["updated_at"]),
                 None if row.get("size") is None else str(row["size"]))
                for row in rows
            )
        after = [{
            "bucket": bucket,
            "name": name,
            "updated_at": updated_at.isoformat() if updated_at else None,
            "size": (metadata or {}).get("size"),
        } for _tid, bucket, name, metadata, _created_at, updated_at in object_rows]
        if fingerprint(before) != fingerprint(after):
            raise RuntimeError("Storage objects changed during download; refusing an inconsistent backup")

        grouped = {tenant[0]: [] for tenant in tenants}
        for tid, bucket, name, metadata, created_at, updated_at in object_rows:
            if tid not in grouped:
                raise RuntimeError("Storage object belongs to a tenant without Drive backup configuration")
            if isinstance(metadata, str):
                metadata = json.loads(metadata)
            grouped[tid].append({
                "bucket": bucket,
                "name": name,
                "metadata": metadata or {},
                "created_at": created_at.isoformat() if created_at else None,
                "updated_at": updated_at.isoformat() if updated_at else None,
            })

        print(f"Storage: {len(tenants)} tenant Drive(s), {len(object_rows)} object(s) across {len(BUCKETS)} private buckets")
        for index, (tid, tenant_name, url, key) in enumerate(tenants, 1):
            uploaded_ids = []
            try:
                objects = grouped[tid]
                archive_path = Path(tempfile.gettempdir()) / f"tms-storage-{tid}-{stamp}.zip"
                manifest_objects = []
                with zipfile.ZipFile(archive_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
                    for item in objects:
                        bucket, name, metadata = item["bucket"], item["name"], item["metadata"]
                        local = local_object(root, bucket, name)
                        actual_size = local.stat().st_size
                        expected_size = int(metadata.get("size", actual_size))
                        if actual_size != expected_size:
                            raise RuntimeError("Storage download size does not match database metadata")
                        digest = sha256_file(local)
                        archive.write(local, arcname=f"{bucket}/{name}")
                        manifest_objects.append({
                            "bucket": bucket,
                            "name": name,
                            "size": actual_size,
                            "mime": metadata.get("mimetype") or "application/octet-stream",
                            "cache_control": metadata.get("cacheControl") or "max-age=3600",
                            "sha256": digest,
                            "created_at": item["created_at"],
                            "updated_at": item["updated_at"],
                        })
                    archive.writestr("manifest.json", json.dumps({
                        "format": "tms-storage-objects",
                        "version": 1,
                        "tenant_id": tid,
                        "created_at": now.isoformat(),
                        "objects": manifest_objects,
                    }, ensure_ascii=False, separators=(",", ":")))

                archive_size = archive_path.stat().st_size
                archive_sha = sha256_file(archive_path)
                signature = cur.execute(
                    "select app.backup_sig(%s::uuid, 'storage', %s)", (tid, archive_sha)
                ).fetchone()[0]
                chunks = []
                folder = ["Sao lưu dữ liệu", "Storage", stamp]
                try:
                    with archive_path.open("rb") as source:
                        part = 0
                        while True:
                            data = source.read(CHUNK_BYTES)
                            if not data:
                                break
                            part += 1
                            part_name = f"storage_{stamp}_{part:05d}.part"
                            result = gas(url, key, {
                                "action": "hs_put",
                                "path": folder,
                                "name": part_name,
                                "mime": "application/octet-stream",
                                "data": base64.b64encode(data).decode("ascii"),
                            })
                            uploaded_ids.append(str(result["id"]))
                            chunks.append({
                                "drive_id": str(result["id"]),
                                "name": part_name,
                                "size": len(data),
                                "sha256": hashlib.sha256(data).hexdigest(),
                            })

                    outer = {
                        "format": "tms-storage-backup",
                        "version": 1,
                        "tenant_id": tid,
                        "created_at": now.isoformat(),
                        "archive_size": archive_size,
                        "archive_sha256": archive_sha,
                        "signature": signature,
                        "object_count": len(manifest_objects),
                        "chunks": chunks,
                    }
                    manifest_name = f"storage_{stamp}.manifest.json"
                    saved = gas(url, key, {
                        "action": "hs_put",
                        "path": folder,
                        "name": manifest_name,
                        "mime": "application/json",
                        "data": base64.b64encode(json.dumps(outer, separators=(",", ":")).encode()).decode("ascii"),
                    })
                    manifest_id = str(saved["id"])
                    uploaded_ids.append(manifest_id)
                    cur.execute(
                        "insert into public.tenant_backups "
                        "(tenant_id, kind, drive_id, file_name, size_bytes, row_count) "
                        "values (%s, 'tay', %s, %s, %s, %s)",
                        (tid, manifest_id, manifest_name, archive_size, len(manifest_objects)),
                    )
                except Exception:
                    for drive_id in uploaded_ids:
                        try:
                            gas(url, key, {"action": "hs_del", "id": drive_id}, 90)
                        except Exception:
                            pass
                    raise

                removed = 0
                if os.environ.get("STORAGE_BACKUP_DISABLE_PRUNE", "").lower() not in ("1", "true", "yes"):
                    old = cur.execute(
                        "select id, drive_id from public.tenant_backups "
                        "where tenant_id = %s and kind = 'tay' and left(file_name, 8) = 'storage_' "
                        "order by created_at desc offset %s",
                        (tid, KEEP),
                    ).fetchall()
                    for backup_id, old_manifest_id in old:
                        if delete_drive_snapshot(cur, tid, url, key, str(old_manifest_id)):
                            cur.execute("delete from public.tenant_backups where id = %s", (backup_id,))
                            removed += 1
                print(f"Tenant {index}: {len(manifest_objects)} object(s), {archive_size} bytes, pruned {removed}")
                archive_path.unlink(missing_ok=True)
            except Exception as error:
                failures += 1
                print(f"Tenant {index}: STORAGE BACKUP ERROR ({type(error).__name__})")
                # Phát lỗi dạng annotation ::error:: (đọc được qua GitHub API kể cả khi không tải được raw log).
                # Chỉ giữ loại lỗi + thông điệp đã lược: bỏ URL, khóa, chữ số dài, byte dữ liệu.
                safe = re.sub(r"https?://\S+", "[url]", str(error))
                safe = re.sub(r"(?i)(key|token|secret|password)\s*[:=]\s*\S+", r"\1=[redacted]", safe)
                safe = re.sub(r"\b[A-Za-z0-9_+/=-]{80,}\b", "[redacted]", safe)
                print(f"::error file=.github/scripts/sao_luu_storage.py::Sao lưu Storage tenant {index} thất bại: {type(error).__name__}: {safe[:300]}")
    if failures:
        sys.exit(1)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        # Lỗi trước vòng lặp tenant (thiếu cấu hình Drive, snapshot lệch, DB) cũng cần annotation.
        safe = re.sub(r"https?://\S+", "[url]", str(error))
        safe = re.sub(r"(?i)(key|token|secret|password)\s*[:=]\s*\S+", r"\1=[redacted]", safe)
        print(f"::error file=.github/scripts/sao_luu_storage.py::Sao lưu Storage thất bại: {type(error).__name__}: {safe[:300]}")
        raise
