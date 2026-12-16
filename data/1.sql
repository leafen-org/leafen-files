-- Tags people put on the files of a workspace's pages, by the file's block:
-- the names of files and pages are never kept here, only read from Leafen as
-- the person looking, so a file they can't see shows them nothing.
CREATE TABLE tags (
  workspace_id TEXT NOT NULL,
  block_id TEXT NOT NULL,
  tag TEXT NOT NULL,
  added_by TEXT NOT NULL,
  added_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, block_id, tag)
);
CREATE INDEX tags_by_tag ON tags (workspace_id, tag);
