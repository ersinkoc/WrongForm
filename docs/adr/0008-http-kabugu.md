# 0008 — HTTP kabuğu

Durum: Kabul edildi

## Bağlam

Hono 4.13.23 rota parametrelerini tipledi, Request body akışını ve SSE helper'ını sundu. @hono/node-server 2.1.11 ile WebSocket echo testi çalıştı. Adapter ve @types/ws 8.18.2 overload tanımları strict modda uyumsuz.

@oxog/spark 1.1.1 Node request ve response nesneleri üzerinden akışa izin verdi. Spark, NodeNext çözümlemesinde deklarasyonları dışa aktarmıyor ve HTTP yükseltmesini ham sunucuya bırakıyor.

## Karar

Faz 1'de tanımlı Hono varsayılanı korunur. Route katmanı `apps/server/src/http/adapter.ts` üzerinden soyutlanır.

## Sonuçlar

Spark'a ESM tip dışa aktarımları, WebSocket ve SSE entegrasyonları eklenecek. Hono Node adapter ile @types/ws tip uyumu sunucu görevi öncesinde kontrol edilecek.
