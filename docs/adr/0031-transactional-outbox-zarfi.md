# 0031 — Transactional outbox zarfı

Durum: Kabul edildi

## Bağlam

Bir event iş verisiyle birlikte yazılmalı ve rollback durumunda dinleyicilere ulaşmamalıdır.

## Karar

Outbox çekirdek transaction'ına `emit` ekler. Zarf metadata'sı işlem bağlamından, payload sürümü event kataloğundan alınır. PostgreSQL `pg_notify` aynı SQL yazımına bağlıdır.

## Sonuçlar

Commit satırı ve bildirim teslimini birlikte görünür yapar. Dinleyici kanalında sadece event kimliği bulunur.
