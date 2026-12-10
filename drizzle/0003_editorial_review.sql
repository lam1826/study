CREATE TABLE editorial_flags (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  question TEXT NOT NULL,
  part INTEGER NOT NULL DEFAULT -1,
  chapter TEXT NOT NULL,
  prompt TEXT NOT NULL,
  part_text TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL,
  created INTEGER NOT NULL,
  closed INTEGER,
  resolution TEXT NOT NULL DEFAULT ''
);
--> statement-breakpoint
CREATE INDEX editorial_flags_status ON editorial_flags(closed, created);
--> statement-breakpoint
CREATE TABLE question_edits (
  id TEXT PRIMARY KEY,
  question TEXT NOT NULL,
  created INTEGER NOT NULL,
  reason TEXT NOT NULL,
  previous_json TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX question_edits_question ON question_edits(question, created);
