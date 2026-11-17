-- About page: drop "How we work" and "Tips and letters", and give the office its room.
INSERT INTO settings (key, value) VALUES ('about.how_we_work', '[]')
  ON CONFLICT(key) DO UPDATE SET value = excluded.value;
--> statement-breakpoint
INSERT INTO settings (key, value) VALUES ('about.contact', '[{"label": "Facebook", "text": "Message the An Lantawan page."}, {"label": "Office", "text": "MSR 205, Leyte Normal University, Paterno Street, Tacloban City"}]')
  ON CONFLICT(key) DO UPDATE SET value = excluded.value;
--> statement-breakpoint

-- Francis was on file twice. Move everything from "Francis Batiancela" to the full record,
-- then remove the duplicate and send its old profile address to the new one.
UPDATE OR IGNORE story_authors SET person_id = (SELECT id FROM people WHERE slug = 'francis-angelo-batiancela')
  WHERE person_id = (SELECT id FROM people WHERE slug = 'francis-batiancela');
--> statement-breakpoint
DELETE FROM story_authors WHERE person_id = (SELECT id FROM people WHERE slug = 'francis-batiancela');
--> statement-breakpoint
UPDATE OR IGNORE staff_terms SET person_id = (SELECT id FROM people WHERE slug = 'francis-angelo-batiancela')
  WHERE person_id = (SELECT id FROM people WHERE slug = 'francis-batiancela');
--> statement-breakpoint
DELETE FROM staff_terms WHERE person_id = (SELECT id FROM people WHERE slug = 'francis-batiancela');
--> statement-breakpoint
UPDATE media SET credit_person_id = (SELECT id FROM people WHERE slug = 'francis-angelo-batiancela')
  WHERE credit_person_id = (SELECT id FROM people WHERE slug = 'francis-batiancela');
--> statement-breakpoint
UPDATE stories SET updated_by_person_id = (SELECT id FROM people WHERE slug = 'francis-angelo-batiancela')
  WHERE updated_by_person_id = (SELECT id FROM people WHERE slug = 'francis-batiancela');
--> statement-breakpoint
UPDATE story_versions SET person_id = (SELECT id FROM people WHERE slug = 'francis-angelo-batiancela')
  WHERE person_id = (SELECT id FROM people WHERE slug = 'francis-batiancela');
--> statement-breakpoint
UPDATE activity_log SET person_id = (SELECT id FROM people WHERE slug = 'francis-angelo-batiancela')
  WHERE person_id = (SELECT id FROM people WHERE slug = 'francis-batiancela');
--> statement-breakpoint
UPDATE sessions SET person_id = (SELECT id FROM people WHERE slug = 'francis-angelo-batiancela')
  WHERE person_id = (SELECT id FROM people WHERE slug = 'francis-batiancela');
--> statement-breakpoint
DELETE FROM story_presence WHERE person_id = (SELECT id FROM people WHERE slug = 'francis-batiancela');
--> statement-breakpoint
INSERT OR IGNORE INTO redirects (from_path, to_path)
  SELECT '/people/francis-batiancela', '/people/francis-angelo-batiancela'
  WHERE EXISTS (SELECT 1 FROM people WHERE slug = 'francis-batiancela');
--> statement-breakpoint
DELETE FROM people WHERE slug = 'francis-batiancela';
--> statement-breakpoint

-- The 2026–2027 editorial board, by full name. People already on file keep their profile
-- address and bylines; the rest are added.
INSERT INTO people (name, slug) VALUES
  ('Maureen Paula D. Gongon', 'maureen-gongon'),
  ('John Lord V. Reyes', 'john-lord-reyes'),
  ('Khlyde Danemark Jeus S. Guantero', 'khlyde-danemark-jeus-guantero'),
  ('Nerie An Therese R. Pombo', 'nerie-an-pombo'),
  ('Francis Angelo C. Batiancela', 'francis-angelo-batiancela'),
  ('Mark Jimboy C. Duavis', 'mark-jimboy-duavis'),
  ('Cyrus Jade O. Villanueva', 'cyrus-jade-villanueva'),
  ('Whevyn O. Cajudo', 'whevyn-cajudo'),
  ('Crystal Jade L. Refuerzo', 'crystal-jade-refuerzo'),
  ('John Robelle D. Luna', 'john-robelle-luna'),
  ('Niel D. Labnotin', 'niel-labnotin'),
  ('Yuri Zetth T. Llava', 'yuri-zetth-llava')
  ON CONFLICT(slug) DO UPDATE SET name = excluded.name;
--> statement-breakpoint

-- The board, in the order the editor-in-chief gave.
INSERT OR IGNORE INTO staff_terms (person_id, school_year, position, course, sort, on_board)
  SELECT id, '2026–2027', 'Editor-in-Chief', 'Bachelor of Arts in Communication 4', 1, 1 FROM people WHERE slug = 'maureen-gongon';
--> statement-breakpoint
INSERT OR IGNORE INTO staff_terms (person_id, school_year, position, course, sort, on_board)
  SELECT id, '2026–2027', 'Associate Editor', 'Bachelor of Secondary Education - English 3', 2, 1 FROM people WHERE slug = 'john-lord-reyes';
--> statement-breakpoint
INSERT OR IGNORE INTO staff_terms (person_id, school_year, position, course, sort, on_board)
  SELECT id, '2026–2027', 'Managing Editor', 'Bachelor of Science in Biology - Environmental Biology 4', 3, 1 FROM people WHERE slug = 'khlyde-danemark-jeus-guantero';
--> statement-breakpoint
INSERT OR IGNORE INTO staff_terms (person_id, school_year, position, course, sort, on_board)
  SELECT id, '2026–2027', 'Circulation Manager', 'Bachelor of Secondary Education - Social Studies 3', 4, 1 FROM people WHERE slug = 'nerie-an-pombo';
--> statement-breakpoint
INSERT OR IGNORE INTO staff_terms (person_id, school_year, position, course, sort, on_board)
  SELECT id, '2026–2027', 'Creative and Multimedia Director', 'Bachelor of Science in Information Technology 4', 5, 1 FROM people WHERE slug = 'francis-angelo-batiancela';
--> statement-breakpoint
INSERT OR IGNORE INTO staff_terms (person_id, school_year, position, course, sort, on_board)
  SELECT id, '2026–2027', 'Creative and Multimedia Director', 'Bachelor of Science in Tourism Management - Travel Management 4', 6, 1 FROM people WHERE slug = 'mark-jimboy-duavis';
--> statement-breakpoint
INSERT OR IGNORE INTO staff_terms (person_id, school_year, position, course, sort, on_board)
  SELECT id, '2026–2027', 'News Editor', 'Bachelor of Arts in Political Science 3', 7, 1 FROM people WHERE slug = 'cyrus-jade-villanueva';
--> statement-breakpoint
INSERT OR IGNORE INTO staff_terms (person_id, school_year, position, course, sort, on_board)
  SELECT id, '2026–2027', 'News Editor', 'Bachelor of Secondary Education - Social Studies 2', 8, 1 FROM people WHERE slug = 'whevyn-cajudo';
--> statement-breakpoint
INSERT OR IGNORE INTO staff_terms (person_id, school_year, position, course, sort, on_board)
  SELECT id, '2026–2027', 'Feature and Literary Editor', 'Bachelor of Secondary Education - English 3', 9, 1 FROM people WHERE slug = 'crystal-jade-refuerzo';
--> statement-breakpoint
INSERT OR IGNORE INTO staff_terms (person_id, school_year, position, course, sort, on_board)
  SELECT id, '2026–2027', 'Sports Editor', 'Bachelor of Science in Biology 2', 10, 1 FROM people WHERE slug = 'john-robelle-luna';
--> statement-breakpoint
INSERT OR IGNORE INTO staff_terms (person_id, school_year, position, course, sort, on_board)
  SELECT id, '2026–2027', 'Op-Ed Editor', 'Bachelor of Secondary Education - Social Studies 3', 11, 1 FROM people WHERE slug = 'niel-labnotin';
--> statement-breakpoint
INSERT OR IGNORE INTO staff_terms (person_id, school_year, position, course, sort, on_board)
  SELECT id, '2026–2027', 'Online Manager', 'Bachelor of Arts in Political Science 3', 12, 1 FROM people WHERE slug = 'yuri-zetth-llava';
