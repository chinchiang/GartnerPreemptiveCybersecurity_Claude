"""用指定的 CycloneDX 1.6 官方結構離線查核 SBOM，僅驗收工具需要 jsonschema。"""
import hashlib
import json
from pathlib import Path
import sys

from jsonschema import Draft7Validator
from referencing import Registry, Resource

# CycloneDX/specification 52dc6af1178c975df9b4e880ed34fee682daa7de
DIGESTS = {
    "bom-1.6.schema.json": "18f57f7482593bad9f21b4feed09084640cbeff419d62ad5090c5ceccca5b37d",
    "jsf-0.82.schema.json": "8bae002c25e723db7ee1f26afde680ae1a2b1a8f6b4b4b0fd65dc3becb090aae",
    "spdx.schema.json": "4b345e2329f209f34e960ae2a8e7cb46a166907e6a45e94978565925dc47b359",
}


def validate(document, directory):
    schemas = {}
    for name, digest in DIGESTS.items():
        raw = (directory / name).read_bytes()
        if hashlib.sha256(raw).hexdigest() != digest:
            raise ValueError(f"結構檔雜湊不符 {name}")
        schemas[name] = json.loads(raw)
    registry = Registry().with_resources(
        ("http://cyclonedx.org/schema/" + name, Resource.from_contents(schema))
        for name, schema in schemas.items()
    )
    Draft7Validator(schemas["bom-1.6.schema.json"], registry=registry,
                    format_checker=Draft7Validator.FORMAT_CHECKER).validate(document)
    print("CycloneDX 1.6 格式驗證通過")


if __name__ == "__main__":
    validate(json.loads(Path(sys.argv[1]).read_bytes()), Path(sys.argv[2]))
