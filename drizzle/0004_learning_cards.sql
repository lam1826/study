CREATE TABLE learning_cards (
  owner TEXT NOT NULL,
  chapter TEXT NOT NULL,
  card TEXT NOT NULL,
  rating TEXT NOT NULL CHECK (rating IN ('again','remembered')),
  stage INTEGER NOT NULL,
  due_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  previous_updated_at INTEGER NOT NULL,
  PRIMARY KEY (owner, chapter, card)
);
