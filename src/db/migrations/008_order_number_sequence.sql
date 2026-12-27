CREATE TABLE IF NOT EXISTS order_number_sequence (
  id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
  next_number BIGINT UNSIGNED NOT NULL
) ENGINE=InnoDB;

INSERT IGNORE INTO order_number_sequence (id, next_number) VALUES (1, 1);
