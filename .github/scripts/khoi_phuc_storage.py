"""Restore per-tenant Storage archives from Drive and verify every uploaded object."""
import base64
import hashlib
import hmac
import json
import os
from pathlib import Path, PurePosixPath
import subprocess
import tempfile
import urllib.request
import zipfile
from urllib.parse import quote

import psycopg

ALLOWED_BUCKETS = {"banner-designs", "banner-kho", "company-photos", "giay-to", "gioi-thieu"}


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


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def digest_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open('rb') as source:
        for block in iter(lambda: source.read(1024 * 1024), b''):
            h.update(block)
    return h.hexdigest()


def run_storage_cp(source: str, destination: str, target_flags: list[str], mime: str | None = None,
                   cache_control: str | None = None) -> None:
    command = ["supabase", "storage", "cp", source, destination, "--experimental"]
    if mime:
        command += ["--content-type", mime]
    if cache_control:
        command += ["--cache-control", cache_control]
    command += target_flags
    try:
        subprocess.run(command, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True, timeout=600)
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as error:
        raise RuntimeError("Supabase Storage copy failed") from error


def main() -> None:
    target_api = os.environ.get("TARGET_API_URL", "")
    if "127.0.0.1" in target_api or "localhost" in target_api:
        target_flags = ["--local"]
    else:
        ref = os.environ.get("REF", "").strip()
        if not ref:
            raise RuntimeError("Missing target Supabase project reference")
        target_flags = [f"--remote={ref}"]

    with psycopg.connect(os.environ["NEON_DATABASE_URL"]) as conn:
        backups = conn.execute(
            "select distinct on (b.tenant_id) b.tenant_id::text, b.drive_id, b.file_name, "
            "d.url, d.key from public.tenant_backups b "
            "join public.tenant_drive d on d.tenant_id = b.tenant_id "
            "where b.kind = 'tay' and left(b.file_name, 8) = 'storage_' "
            "order by b.tenant_id, b.created_at desc"
        ).fetchall()
    if not backups:
        raise RuntimeError("No Storage backup snapshots found in Neon; run the nightly backup once before a full restore drill")

    total_objects = 0
    with tempfile.TemporaryDirectory(prefix="tms-storage-restore-") as tmp:
        root = Path(tmp)
        for tenant_index, (tenant_id, manifest_id, file_name, drive_url, drive_key) in enumerate(backups, 1):
            manifest_response = gas(drive_url, drive_key, {"action": "hs_get", "id": str(manifest_id)})
            outer = json.loads(base64.b64decode(manifest_response["data"]).decode("utf-8"))
            if outer.get("format") != "tms-storage-backup" or outer.get("version") != 1:
                raise RuntimeError("Unsupported Storage backup manifest")
            if outer.get("tenant_id") != tenant_id:
                raise RuntimeError("Storage backup tenant mismatch")
            with psycopg.connect(os.environ["NEON_DATABASE_URL"]) as signing_db:
                expected_signature = signing_db.execute(
                    "select app.backup_sig(%s::uuid, 'storage', %s)",
                    (tenant_id, str(outer.get("archive_sha256", ""))),
                ).fetchone()[0]
            if not hmac.compare_digest(str(outer.get("signature", "")), str(expected_signature)):
                raise RuntimeError("Storage backup manifest signature is invalid")

            archive_path = root / f"tenant-{tenant_index}.zip"
            with archive_path.open("wb") as archive:
                for chunk in outer.get("chunks", []):
                    part = gas(drive_url, drive_key, {"action": "hs_get", "id": str(chunk["drive_id"])})
                    raw = base64.b64decode(part["data"])
                    if len(raw) != int(chunk["size"]) or digest(raw) != chunk["sha256"]:
                        raise RuntimeError("Storage backup chunk checksum mismatch")
                    archive.write(raw)
            if archive_path.stat().st_size != int(outer["archive_size"]) or digest_file(archive_path) != outer["archive_sha256"]:
                raise RuntimeError("Storage archive checksum mismatch")

            with zipfile.ZipFile(archive_path, "r") as zf:
                internal = json.loads(zf.read("manifest.json").decode("utf-8"))
                if internal.get("format") != "tms-storage-objects" or internal.get("version") != 1:
                    raise RuntimeError("Unsupported Storage object manifest")
                if internal.get("tenant_id") != tenant_id:
                    raise RuntimeError("Storage object tenant mismatch")
                objects = internal.get("objects", [])
                if len(objects) != int(outer.get("object_count", -1)):
                    raise RuntimeError("Storage object count mismatch")

                for object_index, item in enumerate(objects, 1):
                    bucket = str(item["bucket"])
                    name = str(item["name"])
                    if bucket not in ALLOWED_BUCKETS:
                        raise RuntimeError("Unexpected Storage bucket in backup")
                    rel = PurePosixPath(name)
                    if rel.is_absolute() or not rel.parts or any(p in ("", ".", "..") for p in rel.parts):
                        raise RuntimeError("Unsafe Storage object path")
                    if rel.parts[0] != tenant_id:
                        raise RuntimeError("Storage object tenant path mismatch")
                    archive_name = f"{bucket}/{name}"
                    local = root / f"object-{tenant_index}-{object_index}"
                    with zf.open(archive_name, "r") as source, local.open("wb") as destination:
                        h = hashlib.sha256()
                        size = 0
                        while True:
                            block = source.read(1024 * 1024)
                            if not block:
                                break
                            destination.write(block)
                            h.update(block)
                            size += len(block)
                    if size != int(item["size"]) or h.hexdigest() != item["sha256"]:
                        raise RuntimeError("Storage object checksum mismatch")

                    remote_path = f"ss://{bucket}/" + "/".join(quote(p, safe="") for p in rel.parts)
                    mime = str(item.get("mime") or "application/octet-stream")
                    cache = str(item.get("cache_control") or "max-age=3600")
                    run_storage_cp(str(local), remote_path, target_flags, mime, cache)

                    verified = root / f"verify-{tenant_index}-{object_index}"
                    run_storage_cp(remote_path, str(verified), target_flags)
                    if digest_file(verified) != item["sha256"]:
                        raise RuntimeError("Restored Storage object failed read-back checksum")
                    verified.unlink(missing_ok=True)
                    local.unlink(missing_ok=True)
                    total_objects += 1
            print(f"Tenant {tenant_index}: restored and SHA-256 verified {len(objects)} Storage object(s)")

    print(f"Storage restore complete: {len(backups)} tenant snapshot(s), {total_objects} object(s) verified")


if __name__ == "__main__":
    main()
