import os
import sys
from pathlib import Path

# Dummy keys, set before main.py loads .env, so tests can never reach the real services
os.environ["GOOGLE_API_KEY"] = "test"
os.environ["PINECONE_API_KEY"] = "test"
os.environ["PINECONE_INDEX_NAME"] = "test"

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
