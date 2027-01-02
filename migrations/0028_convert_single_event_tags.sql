-- A single old tag unambiguously identifies a group. Keep all original tags and
-- historical plan versions; don't choose a parent for multiply tagged work.
WITH labels(project_id, name) AS (
  SELECT project_id, trim(json_extract(tags, '$[0]')) FROM newsroom_tickets
    WHERE event_id IS NULL AND json_array_length(tags) = 1
  UNION
  SELECT p.project_id, trim(json_extract(r.value, '$.tags[0]'))
  FROM newsroom_plans p, json_each(p.document, '$.rows') r
  WHERE json_array_length(r.value, '$.tags') = 1 AND json_extract(r.value, '$.eventId') IS NULL
)
INSERT INTO newsroom_project_events(project_id, name)
SELECT project_id, name FROM labels
WHERE length(name) BETWEEN 1 AND 120 AND NOT EXISTS (
  SELECT 1 FROM newsroom_project_events e WHERE e.project_id=labels.project_id AND e.name=labels.name
);
--> statement-breakpoint
UPDATE newsroom_tickets AS t SET event_id = (
  SELECT min(e.id) FROM newsroom_project_events e
  WHERE e.project_id=t.project_id AND e.name=trim(json_extract(t.tags, '$[0]'))
) WHERE event_id IS NULL AND json_array_length(tags)=1;
--> statement-breakpoint
UPDATE newsroom_plans AS p SET document = json_set(p.document, '$.rows', (
  SELECT json_group_array(json(CASE
    WHEN json_array_length(r.value, '$.tags')=1 AND json_extract(r.value, '$.eventId') IS NULL
      THEN json_set(r.value, '$.eventId', (
        SELECT min(e.id) FROM newsroom_project_events e WHERE e.project_id=p.project_id
          AND e.name=trim(json_extract(r.value, '$.tags[0]'))
      ))
    ELSE r.value END))
  FROM json_each(p.document, '$.rows') r
)) WHERE EXISTS (
  SELECT 1 FROM json_each(p.document, '$.rows') r
  WHERE json_array_length(r.value, '$.tags')=1 AND json_extract(r.value, '$.eventId') IS NULL
);
