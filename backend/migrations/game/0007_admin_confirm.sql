CREATE UNIQUE INDEX admin_log_tx_once ON admin_log (tx) WHERE tx IS NOT NULL;
CREATE UNIQUE INDEX admin_log_prepared_once ON admin_log ((params->>'prepared')) WHERE status <> 'prepared';
