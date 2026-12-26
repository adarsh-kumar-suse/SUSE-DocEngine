# TRD variable catalog

The authenticated catalog reads only `trd.json`. It never evaluates AsciiDoc, processes includes, or fetches remote resources. The catalog is available in the authenticated Variable Picker and does not overwrite document variables automatically.

Run `python3.11 scripts/trd_catalog.py --check` from the application root to verify the pinned path and blob inventory, UTF-8 source hashes, and reproducible index offline. Run `python3.11 scripts/trd_catalog.py` to rebuild from the public pinned commit. The builder checks Git blob IDs and the inventory digest before replacing the local file. Run `python3.11 -m unittest discover -s unit-tests -p test_trd_sync.py` for parser tests.

The [pinned SUSE TRD tree](https://github.com/SUSE/technical-reference-documentation/tree/18a136c905a5e8fe19105567b325989eb6811801) supplies 13 current reference files and four separate legacy guides from kubernetes/start and linux/start. The contributor guide is outside this scope. Provider comes from the source directory. Solution is the filename stem without its document type and vars suffix.

The original source text and one-based line ranges are retained. The parser recognizes line and block comments, backslash continuations and attribute references. It preserves repeated declarations in order. Conflicts compare values of the same case-insensitive key within one file. Reference lookup is local to that file.

Classification is advisory. Document-only fields include authors, contributors, revisions, document titles and summaries. Recognized component and product attributes are reusable candidates. Unclassified keys, conflicting candidates and candidates with missing or non-reusable dependencies require review. No values are imported.
