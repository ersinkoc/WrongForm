ALTER TABLE core.document_render_jobs
  ADD COLUMN pdfa boolean NOT NULL DEFAULT false;
