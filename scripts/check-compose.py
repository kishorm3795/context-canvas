"""Regression checks for the resolved, local-only Loom Compose configuration."""

import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile


ROOT = Path(__file__).resolve().parents[1]
DEFAULTS = {
    "OLLAMA_BASE_URL": "http://host.docker.internal:11434",
    "LOOM_RATE_LIMIT_PER_MIN": "60",
    "OLLAMA_CONNECT_TIMEOUT_SECONDS": "1.5",
    "OLLAMA_READ_TIMEOUT_SECONDS": "30.0",
    "LLAMA_GGUF_PATH": "",
}
OVERRIDES = {
    "OLLAMA_BASE_URL": "http://ollama.internal:11434",
    "LOOM_RATE_LIMIT_PER_MIN": "0",
    "OLLAMA_CONNECT_TIMEOUT_SECONDS": "2.5",
    "OLLAMA_READ_TIMEOUT_SECONDS": "45",
    "LLAMA_GGUF_PATH": "/models/example.gguf",
}


def resolved_service(command, env_file, overrides):
    # Do not depend on the caller's .env or provider credentials.
    env = {k: v for k, v in os.environ.items() if k not in DEFAULTS}
    env.update(GEMINI_API_KEY="", GROQ_API_KEY="")
    env.update(overrides)
    config = subprocess.check_output(
        [*command, "--env-file", str(env_file), "config", "--format", "json"],
        cwd=ROOT,
        env=env,
        text=True,
    )
    return json.loads(config)["services"]["loom"]


def check_service(service, expected):
    ports = service["ports"]
    assert len(ports) == 1 and ports[0].get("host_ip") == "127.0.0.1"
    assert str(ports[0]["published"]) == "8000" and ports[0]["target"] == 8000
    assert any(
        entry.replace(":", "=", 1) == "host.docker.internal=host-gateway"
        for entry in service["extra_hosts"]
    )
    assert "no-new-privileges:true" in {option.replace("=", ":", 1) for option in service["security_opt"]}
    assert "ALL" in service["cap_drop"]
    for key, value in expected.items():
        assert service["environment"][key] == value, key


if __name__ == "__main__":
    # Optional Compose executable/arguments support standalone Compose in local tests.
    command = sys.argv[1:] or ["docker", "compose"]
    with tempfile.TemporaryDirectory() as tmp:
        env_file = Path(tmp) / "empty.env"
        env_file.touch()
        check_service(resolved_service(command, env_file, {}), DEFAULTS)
        check_service(resolved_service(command, env_file, OVERRIDES), OVERRIDES)
    print("Compose defaults, local-only mapping, hardening and env overrides passed.")
