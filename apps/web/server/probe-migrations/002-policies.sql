CREATE VIRTUAL TABLE probe_policies USING fts5(anchor UNINDEXED, version UNINDEXED, tokens);
INSERT INTO probe_policies VALUES ('hotel-v2', 'v2', '餐补 打车');
INSERT INTO probe_policies VALUES ('hotel-v3', 'v3', '餐补 打车');
INSERT INTO probe_policies VALUES ('rail-v3', 'v3', '火车 改签');
