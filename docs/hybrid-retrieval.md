# Hybrid local retrieval (`vector_memory`)

FlightPlan Mission Control's hybrid retrieval combines **SQLite FTS5 lexical ranking** with **offline vector embeddings** to search workspace **memories** and **knowledge documents** from both the web UI (`/retrieval`) and the REST API.

Everything runs locally on the Mission Control server. There are **no model downloads, no external embedding API calls, and zero network requests** during indexing or search.

---

## How the embeddings work (honest description)

The stored vectors are **deterministic local feature-hashing vectors** — they are **not** neural transformer embeddings and are not trained on a corpus.

For each text:

1. Lowercase and extract alphanumeric tokens with `[a-z0-9]+`, dropping a small English stopword list (~45 common words).
2. Build weighted lexical features:
   - **Unigrams** (`"w:" + token`, weight `1.0`)
   - **Character 4-grams** of words of length ≥ 4 (`"c:" + gram`, weight `0.35`) — these give partial robustness to morphological variation and typos
   - **Adjacent bigrams** of remaining tokens (`"b:" + w1 + "_" + w2`, weight `0.6`) — these capture short local phrase order
3. Hash each feature with `hashlib.blake2b(feature, digest_size=8)`:
   - first 4 digest bytes (little-endian integer) modulo `256` select the dimension
   - the 5th byte's parity picks the sign (`+1` if even, `-1` if odd)
   - accumulate `vec[index] += sign * weight`
4. L2-normalize to unit length (all-zero input stays zero).

Cosine similarity of unit vectors is their dot product clamped to `[-1, 1]`, and search uses `max(0, cosine)`.

**What this means in practice:**
- Documents sharing keywords, related word stems/subwords, or short phrase patterns score higher than unrelated text (e.g. `"blue-green canary rollout"` is closer to `"canary deployment rollout"` than to `"sourdough bread baking recipe"`).
- It does **not** have a neural model's deep semantic understanding (for example, it will not equate unrelated synonyms that share neither tokens nor character n-grams).
- Vectors are deterministic across processes and Python runs — identical text always produces the exact same 256 float values.

### Storage and `text_hash` deduplication

Vectors are persisted in the `vector_embeddings` SQLite table:

- `(source_type, entity_id)` has a unique constraint (`uq_vector_source_entity`), with `source_type` in `"memory" | "knowledge"`.
- `vector` is a BLOB of packed little-endian float32 values (`struct.pack("<256f", ...)` — about 1 KB per row).
- `text_hash` stores the SHA-256 of normalized text. Search auto-indexing and `/reindex` **only recompute vectors whose `text_hash` is missing or stale**.
- `project_id` is recorded alongside each embedding (nullable for global memories).

### Genuine SQLite FTS5 BM25 ranking (over authorized candidates only)

For lexical scoring, each search opens a short-lived, private in-memory database (`sqlite3.connect(":memory:")`), creates an FTS5 virtual table (`porter` tokenizer, title weighted `10.0` and body `1.0` in `bm25(docs, 10.0, 1.0)`), and inserts **only the caller's SQL-authorized candidate rows**.

- Negative `bm25()` ranks (smaller = better in SQLite) are mapped to positive scores via `1 / (1 + max(0, -rank))` and normalized so the best FTS match scores `1.0`.
- The FTS5 `MATCH` expression is sanitized by extracting up to 32 tokens matching `[a-zA-Z0-9_]+`, wrapping each in double quotes with a prefix wildcard (`"token"*`), and joining with ` OR `. Quotes, parentheses, `NEAR`, `*` or other FTS operators in user input cannot cause FTS syntax errors or SQL injection.
- If FTS5 raises `OperationalError` or the query contains no ASCII word tokens, a deterministic Python token-overlap score is used instead.
- The in-memory database is closed immediately after scoring — no cross-thread locks on SQLAlchemy connections and no persistent temp tables.

### Combining scores (`mode` and `vector_weight`)

| Mode | Score formula | Kept when | Threshold |
| --- | --- | --- | --- |
| `hybrid` | `(1 - w) * fts_score + w * vector_score` | general `w` | `fts_score > 0` or `vector_score > 0.15` (and `score > 0`) |
| `fts` | `fts_score` | always | `score > 0` (`vector_weight` ignored) |
| `vector` | `vector_score` | always | `score > 0.05` |

At `vector_weight=0.0` hybrid ranking/filtering matches `mode="fts"`; at `vector_weight=1.0` it matches `mode="vector"`. All three scores are returned rounded to 4 decimal places. Ties break deterministically by `updated_at` descending then id ascending. Candidates are drawn from up to the 500 most recently updated visible rows per search and embedded in batches of ≤ 200.

---

## Visibility & security isolation

Authorization is enforced in SQL **before** any vector is unpacked or scored:

- **Human users** see non-archived memories across all projects plus global memories (`project_id=None`, labeled `project_name="Workspace"`), and all non-empty knowledge documents (project-scoped and global `project_id=None`).
- **Agents** (`kind="agent"`) see **only** non-archived memories and knowledge documents whose `project_id` belongs to `services.agent_project_ids(db, principal.id)`.
  - Agents **never** receive global memories (`project_id=None`).
  - Agents **never** receive global knowledge docs — knowledge filtering reuses `services_knowledge.doc_visibility_clause` so results match `/api/mc/knowledge` exactly.
- Passing an explicit `project_id` query param that is outside an agent's member projects, or that does not exist, returns **404** (`"Project not found"`) — never an error that leaks project existence and never 200 with cross-project data.
- `/reindex` is **human-only**; agent tokens receive **403**.
- **Auto-index during search** only upserts missing or stale embeddings for the caller's visible candidates and **never deletes any embeddings** — an agent's search cannot remove other projects' vectors. Only human `/reindex` deletes stale embeddings for deleted/archived source rows (scoped to the requested `source`).
- Results return a title and a plain-text `excerpt` (maximum 240 characters, whitespace-normalized, `<`/`>` stripped) — never the full document body. Audit events record `vector.reindexed` with `{source, indexed, removed}` counts only (never content or embeddings).

---

## API reference

All routes require `Authorization: Bearer <token>` (human session token or agent token where allowed).

### `GET /api/mc/memory/vector/status`

Returns index stats scoped to sources the caller can see:

```json
{
  "indexed_count": 12,
  "backend": "local-hash",
  "dim": 256,
  "mode_weights": { "fts": 0.5, "vector": 0.5 }
}
```

### `POST /api/mc/memory/vector/reindex` (human user only — 403 for agents)

Optional JSON body (`extra="forbid"`): `{"source": "all"}` — `"all"`, `"memory"`, or `"knowledge"`.

Response:

```json
{
  "indexed": 14,
  "updated": 3,
  "unchanged": 11,
  "removed": 1,
  "backend": "local-hash",
  "dim": 256
}
```

Field meanings:
- `indexed`: total active (non-archived, non-empty) source rows indexed after the run (`indexed == updated + unchanged`).
- `updated`: embeddings created or recomputed during this call because `text_hash` was missing/stale.
- `unchanged`: existing embeddings reused because `text_hash` still matched.
- `removed`: stale embeddings deleted for deleted or archived source rows within the requested `source` scope.

### `GET /api/mc/memory/vector/search`

Query parameters:

| Param | Default | Rules |
| --- | --- | --- |
| `q` | *(required)* | string, length 1–300 (`422` if empty or > 300) |
| `project_id` | *(none)* | optional project id; non-member/nonexistent → `404` |
| `source` | `all` | `all`, `memory`, or `knowledge` (`422` otherwise) |
| `mode` | `hybrid` | `hybrid`, `fts`, or `vector` (`422` otherwise) |
| `limit` | `8` | integer `1..50` (`422` outside range) |
| `vector_weight` | `0.5` | float `0.0..1.0` (`422` outside range) |

Example:

```bash
curl -s -H "Authorization: Bearer $TOKEN" \
  "http://localhost:4100/api/mc/memory/vector/search?q=canary+rollout&mode=hybrid&vector_weight=0.5"
```

Response shape:

```json
{
  "query": "canary rollout",
  "mode": "hybrid",
  "vector_weight": 0.5,
  "total": 1,
  "results": [
    {
      "source_type": "knowledge",
      "id": "…",
      "title": "Hyperion Canary Runbook",
      "excerpt": "…plain-text snippet ≤ 240 chars…",
      "project_id": "…",
      "project_name": "Helios Ops",
      "score": 0.8125,
      "fts_score": 1.0,
      "vector_score": 0.625
    }
  ]
}
```

---

## Web UI (`/retrieval`)

Open **Hybrid retrieval** in the sidebar (`/retrieval`) to:

- type a query (press Enter or click **Search**), pick **Hybrid (default)** / **Keyword FTS5** / **Vector only**, adjust the **Vector weight** slider (hybrid mode), and filter by project or source (`Memory` / `Knowledge`);
- click **Reindex index** to run a full human-authorized `/reindex` (shows friendly feedback if an agent session ever receives 403);
- click suggestion chips (e.g. `canary rollout`) to run a search immediately;
- inspect result cards with source/project badges, kind, plain-text excerpt, `Score` / `FTS` / `Vec` score pills, and direct links to `/knowledge` or `/memory`.
