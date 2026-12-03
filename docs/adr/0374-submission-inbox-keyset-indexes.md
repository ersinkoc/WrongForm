# ADR 0374 — Etkin yanıtların sayfa indeksleri

Durum: Kabul edildi

## Bağlam

Yanıt sayfalaması tenant ve form kapsamında yeni yanıttan eskiye ilerler. Durum filtresi aynı sıralamayı paylaşır.

## Karar

Etkin yanıtlar için zaman ve kimlik indeksleri oluşturulur. İkinci indeks zaman sırasının önüne durum sütununu koyar. İndeksler sorgunun `created_at DESC NULLS LAST, id DESC` sırasıyla aynıdır. Bir milyon yanıtlı kurulum testi, filtreli ilk sayfa ve devam sayfalarında 500 ms P95 hedefini ölçer.

## Sonuçlar

PostgreSQL sırayı indeks üzerinden dolaşır. Başlangıç ve devam sayfalarının ölçümü ayrı kaydedilir.
