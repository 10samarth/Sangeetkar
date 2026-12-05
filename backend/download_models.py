from hashlib import file_digest
from pathlib import Path
from tempfile import TemporaryDirectory

from .storage import CACHE

RMVPE_HASH = "5370e71ac80af8b4b7c793d27efd51fd8bf962de3a7ede0766dac0befa3660fd"


def main():
    from demucs_mlx.hub import download_model
    from demucs_mlx.model_converter import get_mlx_cache_dir
    from rmvpe_onnx import ensure_model

    dest = get_mlx_cache_dir()
    if not all((dest / file).is_file() for file in ("htdemucs.safetensors", "htdemucs_config.json")):
        download_model("htdemucs", dest)
    weights = CACHE / "models" / "rmvpe.onnx"
    if not weights.is_file():
        weights.parent.mkdir(parents=True, exist_ok=True)
        with TemporaryDirectory(dir=weights.parent) as staging:
            model = Path(ensure_model(Path(staging) / "rmvpe.onnx"))
            with model.open("rb") as stream:
                if file_digest(stream, "sha256").hexdigest() != RMVPE_HASH:
                    raise ValueError("RMVPE model checksum verification failed.")
            model.replace(weights)


if __name__ == "__main__":
    main()
