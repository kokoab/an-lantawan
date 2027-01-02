-- Some SQLite versions turn array subqueries into quoted strings in json_set.
-- Repair only encoded arrays from tag conversion or event removal. Leave real
-- arrays, missing fields, and unrelated document content untouched.
UPDATE newsroom_plans
SET document = json_set(document, '$.rows', json(document->>'$.rows'))
WHERE CASE
  WHEN NOT json_valid(document) THEN 0
  WHEN json_type(document, '$.rows') = 'text' AND json_valid(document->>'$.rows')
    THEN json_type(document->>'$.rows') = 'array'
  ELSE 0 END;
--> statement-breakpoint
UPDATE newsroom_plans
SET document = json_set(document, '$.tabs', json(document->>'$.tabs'))
WHERE CASE
  WHEN NOT json_valid(document) THEN 0
  WHEN json_type(document, '$.tabs') = 'text' AND json_valid(document->>'$.tabs')
    THEN json_type(document->>'$.tabs') = 'array'
  ELSE 0 END;
--> statement-breakpoint
UPDATE newsroom_versions
SET document = json_set(document, '$.rows', json(document->>'$.rows'))
WHERE CASE
  WHEN NOT json_valid(document) THEN 0
  WHEN json_type(document, '$.rows') = 'text' AND json_valid(document->>'$.rows')
    THEN json_type(document->>'$.rows') = 'array'
  ELSE 0 END;
--> statement-breakpoint
UPDATE newsroom_versions
SET document = json_set(document, '$.tabs', json(document->>'$.tabs'))
WHERE CASE
  WHEN NOT json_valid(document) THEN 0
  WHEN json_type(document, '$.tabs') = 'text' AND json_valid(document->>'$.tabs')
    THEN json_type(document->>'$.tabs') = 'array'
  ELSE 0 END;
