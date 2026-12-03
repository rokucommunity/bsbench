# Frozen schema fixtures

One real file per schema version. Never edit or delete these: `schema.spec.ts` loads each through the current reader to prove that files already stored in bsbench-results still parse. When you bump a schema version, add `run.vN.json` / `catalog.vN.json` next to these.
