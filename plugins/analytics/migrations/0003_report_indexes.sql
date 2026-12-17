CREATE INDEX daily_form_report_idx ON plugin_analytics.daily_form (tenant_id, form_id, day);
CREATE INDEX daily_page_report_idx ON plugin_analytics.daily_page (tenant_id, form_id, day);
CREATE INDEX daily_field_report_idx ON plugin_analytics.daily_field (tenant_id, form_id, day);
