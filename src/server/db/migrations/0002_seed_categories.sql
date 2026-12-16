-- 0002 — starting category groups and values (ORG-1). Append-only.

INSERT INTO category_groups (id, key, name, position) VALUES
  (1, 'solo_couple', 'Solo or Couple', 1),
  (2, 'style', 'Dance style', 2),
  (3, 'video_type', 'Video type', 3),
  (4, 'teacher', 'Teacher / artist', 4);

INSERT INTO category_values (id, group_id, parent_id, name, position) VALUES
  (1, 1, NULL, 'Solo', 1),
  (2, 1, NULL, 'Couple', 2),
  (3, 2, NULL, 'Swing', 1),
  (4, 2, 3, 'Lindy Hop', 1),
  (5, 2, 3, 'Balboa', 2),
  (6, 2, 3, 'Collegiate Shag', 3),
  (7, 2, 3, 'Jazz Steps', 4),
  (8, 3, NULL, 'Class', 1),
  (9, 3, NULL, 'Social', 2),
  (10, 3, NULL, 'Performance', 3),
  (11, 3, NULL, 'Practice', 4),
  (12, 3, NULL, 'Tutorial', 5),
  (13, 3, NULL, 'Competition', 6);
