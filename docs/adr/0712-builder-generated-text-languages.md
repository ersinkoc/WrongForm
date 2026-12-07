# ADR 0712 — Yeni formda önerilen çevirilerin dillerini öneriye ekle

Durum: Kabul edildi

## Bağlam

Model yeni formun sayfa veya alan metninde geçerli bir çeviri önerdiği halde form dilleri listesine ilgili dili eklemeyebildi.

## Karar

Boş formun üretim önerisinde, sayfa ve alan metinlerindeki dolu çevirilerin eksik dilleri `form.locale.add` olarak aynı önerinin sonuna eklenir. Mevcut işlem sınırı uygulanır.

## Sonuçlar

Kural boş form üretiminde çalışır. Dil eklemeleri inceleme ekranında ayrı işlemler olarak görünür.
