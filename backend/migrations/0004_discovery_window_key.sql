-- Windows of different sizes can start at the same time (6 h for busy venues, 168 h for sparse
-- ones), so a megafilter page is identified by its full window.
ALTER TABLE discovery_pages DROP CONSTRAINT discovery_pages_pkey;
ALTER TABLE discovery_pages ADD PRIMARY KEY (dex, window_start, window_end, page);
