-- F-070: Zustimmung zu den Nutzungsregeln. Fassung (Datum) und Zeitpunkt; leer = noch nicht zugestimmt.
ALTER TABLE users ADD COLUMN terms_version text;
ALTER TABLE users ADD COLUMN terms_accepted_at timestamptz;
