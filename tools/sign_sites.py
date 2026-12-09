#!/usr/bin/env python3
"""Sign each published network with the demo publisher key.

What is signed:  pact/v0.1 \\n <network name> \\n sha256(<network file>) \\n sha256(policy)
The private key stays outside the repository (../keys/). The public key is
published in the manifest, so any browser can check the signature itself.

    python3 tools/sign_sites.py            # sign
    python3 tools/sign_sites.py --verify   # check without writing
"""
import base64
import hashlib
import json
import os
import sys

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature, encode_dss_signature

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
KEYDIR = os.path.abspath(os.path.join(ROOT, "..", "keys"))
KEY_PATH = os.path.join(KEYDIR, "pact-demo-key.pem")

SITES = [
    (".", "pact_desk", "pact_desk.network.json"),
    ("peers/pharmacy", "refill_desk", "refill_desk.network.json"),
    ("peers/courier", "parcel_desk", "parcel_desk.network.json"),
]


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def der_to_raw(der: bytes) -> bytes:
    """WebCrypto wants r||s (64 bytes for P-256); OpenSSL and cryptography emit DER."""
    r, s = decode_dss_signature(der)
    return r.to_bytes(32, "big") + s.to_bytes(32, "big")


def raw_to_der(raw: bytes) -> bytes:
    return encode_dss_signature(int.from_bytes(raw[:32], "big"), int.from_bytes(raw[32:], "big"))


def message_for(network_name, network_sha, policy_digest):
    return f"pact/v0.1\n{network_name}\n{network_sha}\n{policy_digest}".encode()


def load_key(create=True):
    if os.path.exists(KEY_PATH):
        with open(KEY_PATH, "rb") as fh:
            return serialization.load_pem_private_key(fh.read(), password=None)
    if not create:
        sys.exit(f"No key at {KEY_PATH}")
    os.makedirs(KEYDIR, exist_ok=True)
    key = ec.generate_private_key(ec.SECP256R1())
    with open(KEY_PATH, "wb") as fh:
        fh.write(key.private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        ))
    os.chmod(KEY_PATH, 0o600)
    print(f"generated a new demo key at {KEY_PATH} (not published)")
    return key


def main():
    verify_only = "--verify" in sys.argv
    key = load_key(create=not verify_only)
    public_der = key.public_key().public_bytes(
        serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)
    public_b64 = base64.b64encode(public_der).decode()
    fingerprint = sha256_hex(public_der)
    print(f"publisher key fingerprint {fingerprint[:24]}…")

    for rel, name, network_file in SITES:
        site_dir = os.path.join(ROOT, rel)
        manifest_path = os.path.join(site_dir, "agent-manifest.json")
        network_path = os.path.join(site_dir, network_file)
        with open(manifest_path, encoding="utf-8") as fh:
            manifest = json.load(fh)
        with open(network_path, "rb") as fh:
            network_bytes = fh.read()
        network_sha = sha256_hex(network_bytes)
        policy = manifest["pact"]["policy"]
        policy_digest = sha256_hex(canonical(policy).encode())
        message = message_for(name, network_sha, policy_digest)
        signature_b64 = base64.b64encode(der_to_raw(key.sign(message, ec.ECDSA(hashes.SHA256())))).decode()

        if verify_only:
            try:
                published = raw_to_der(base64.b64decode(manifest["pact"]["signature"]["value"]))
                key.public_key().verify(published, message, ec.ECDSA(hashes.SHA256()))
                same = manifest["pact"]["integrity"]["value"] == network_sha
                print(f"{'OK  ' if same else 'STALE'} {name}: hash {'matches' if same else 'differs'}, signature verifies")
            except InvalidSignature:
                print(f"FAIL {name}: signature does not verify")
            continue

        manifest["pact"]["integrity"] = {"alg": "sha256", "value": network_sha}
        manifest["pact"]["signature"] = {
            "alg": "ecdsa-p256-sha256",
            "key": public_b64,
            "value": signature_b64,
        }
        with open(manifest_path, "w", encoding="utf-8") as fh:
            json.dump(manifest, fh, indent=2, ensure_ascii=False)
            fh.write("\n")
        with open(os.path.join(site_dir, "publisher-key.json"), "w", encoding="utf-8") as fh:
            json.dump({
                "alg": "ecdsa-p256-sha256",
                "key": public_b64,
                "fingerprint_sha256": fingerprint,
                "publisher": manifest["pact"]["publisher"].get("name"),
                "note": "Public key only. Compare it out of band if you care who published this network.",
            }, fh, indent=2)
            fh.write("\n")
        print(f"signed {name}: network {network_sha[:16]}… policy {policy_digest[:16]}…")


if __name__ == "__main__":
    main()
