-- Say once that opinion is separate from news, on the article itself, not in every description.
UPDATE sections SET description = 'The views of the editorial board and our columnists.' WHERE slug = 'opinion' AND description = 'The views of the editorial board and our columnists. Kept apart from news reporting, always.';
