"""Offline diagnostic cross-check. Run on clipped Transportation extracts with PyArrow."""
import json
import hashlib
import sys
from pathlib import Path

import pyarrow.parquet as pq

folder = Path(sys.argv[1])
for region in ("turini", "sospel"):
    segments = folder / (region + "segment.parquet")
    connectors = folder / (region + "connector.parquet")
    rows = pq.read_table(segments, columns=[
        "id", "version", "connectors", "prohibited_transitions", "access_restrictions"
    ]).to_pylist()
    ids = pq.read_table(connectors, columns=["id"])["id"].to_pylist()
    if len(set(ids)) != len(ids) or len({s["id"] for s in rows}) != len(rows):
        raise ValueError("duplicate ID in " + region)
    manifest = {
        "sha256": [hashlib.sha256(p.read_bytes()).hexdigest() for p in (segments, connectors)],
        "connectors": ids,
        "segments": rows,
    }
    (folder / (region + "-references.json")).write_text(json.dumps(manifest, separators=(",", ":")))
