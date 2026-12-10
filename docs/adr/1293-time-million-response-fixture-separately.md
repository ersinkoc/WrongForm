# ADR 1293 — Bir milyon yanıtlı gelen kutusu provasının hazırlık süresi

Durum: Kabul edildi

## Bağlam

Bir milyon yanıtlı PostgreSQL provası, veritabanı kurulumu ile yanıt yüklemesini de kapsayan iki dakikalık test sınırına ulaştı. Satırlar kaydedildi ancak istek ölçümleri raporlanamadı.

## Karar

İsteğe bağlı bir milyon yanıt provası için toplam on dakika ayır. Yanıt yükleme ve istatistik hazırlama süresini ayrıca kaydet. İlk sayfa ve devam sayfasını mevcut işleyici üzerinden yirmişer kez ölç ve her iki P95 değeri için 500 ms sınırını uygula.
