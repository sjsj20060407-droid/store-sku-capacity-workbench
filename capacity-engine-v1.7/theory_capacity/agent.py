import json
import os
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

from .dictionary import ROOT


DEFAULT_API_BASE = "https://open.bigmodel.cn/api/paas/v4"
CONFIG_PATH = ROOT / "instance" / "glm_agent.json"


def read_config():
    try:
        value = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        value = {}
    if not isinstance(value, dict):
        value = {}
    return {
        "api_base": value.get("api_base") or DEFAULT_API_BASE,
        "model": value.get("model", ""),
        "api_key": value.get("api_key", ""),
    }


def public_config(config=None):
    config = config or read_config()
    return {
        "configured": bool(config.get("api_key") and config.get("model")),
        "api_base": config.get("api_base") or DEFAULT_API_BASE,
        "model": config.get("model", ""),
    }


def validate_config(api_base, model, api_key):
    api_base = str(api_base or DEFAULT_API_BASE).strip().rstrip("/")
    model = str(model or "").strip()
    api_key = str(api_key or "").strip()
    try:
        parts = urlsplit(api_base)
        hostname = parts.hostname
    except ValueError:
        raise ValueError("API 地址格式无效。")
    local_http = parts.scheme == "http" and hostname in ("localhost", "127.0.0.1", "::1")
    if parts.scheme != "https" and not local_http:
        raise ValueError("API 地址须使用 HTTPS；本机调试可使用 localhost HTTP。")
    if not hostname or parts.username or parts.password or parts.query or parts.fragment:
        raise ValueError("API 地址格式无效。")
    if not model or len(model) > 120:
        raise ValueError("请填写 GLM 模型名称。")
    if not api_key or len(api_key) > 4096:
        raise ValueError("请填写有效的 API Key。")
    return {"api_base": api_base, "model": model, "api_key": api_key}


def save_config(api_base, model, api_key):
    current = read_config()
    config = validate_config(api_base, model, api_key or current.get("api_key"))
    CONFIG_PATH.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    try:
        os.chmod(CONFIG_PATH.parent, 0o700)
    except OSError:
        pass
    temporary = CONFIG_PATH.with_suffix(".tmp")
    temporary.write_text(json.dumps(config, ensure_ascii=False), encoding="utf-8")
    try:
        os.chmod(temporary, 0o600)
    except OSError:
        pass
    temporary.replace(CONFIG_PATH)
    return config


def endpoint_url(api_base):
    value = api_base.rstrip("/")
    return value if value.endswith("/chat/completions") else value + "/chat/completions"


def chat_completion(config, payload):
    config = validate_config(config.get("api_base"), config.get("model"), config.get("api_key"))
    request = Request(
        endpoint_url(config["api_base"]),
        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers={"Authorization": "Bearer " + config["api_key"], "Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urlopen(request, timeout=90) as response:
            raw = response.read(8 * 1024 * 1024 + 1)
    except HTTPError as error:
        raise RuntimeError("GLM API 返回 HTTP {}。请检查 API 地址、模型和 Key。".format(error.code))
    except (URLError, TimeoutError, OSError):
        raise RuntimeError("无法连接 GLM API。请检查网络和 API 地址。")
    if len(raw) > 8 * 1024 * 1024:
        raise RuntimeError("GLM API 响应超过 8 MB。")
    try:
        return json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise RuntimeError("GLM API 返回了无法识别的响应。")
