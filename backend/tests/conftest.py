"""Test session config — isolated SQLite DB per run."""
import os
import sys
import pathlib

BACKEND = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND))
os.environ["DATA_DIR"] = str(BACKEND / "tests" / "_data")
os.environ["MODELS_DIR"] = str(BACKEND / "tests" / "_models")
os.environ["DATABASE_URL"] = f"sqlite:///{BACKEND / 'tests' / '_data' / 'test.db'}"
os.environ["ALLOW_SIMULATION"] = "1"
