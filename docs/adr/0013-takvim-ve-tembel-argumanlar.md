# 0013 — Takvim farkları ve tembel argümanlar

Durum: Kabul edildi

## Bağlam

Takvim kabul testi gün farkını ilk tarih eksi ikinci tarih olarak tanımlıyor. Yaş örneği tarihleri ters veriyordu. Liste fonksiyonları öğe başına bir ifade, koşullu çağrılar seçili bir dal çalıştırır.

## Karar

Tüm tarih farkları ilk tarih eksi ikinci tarih yönündedir. Ay ve yıl farkı tamamlanan takvim dönemlerini sayar. Tembel argümanları çağrı bağlamı değerlendirir ve liste başına 1.000 öğe sınırı uygulanır.

## Sonuçlar

Yaş hesabı `diffYears($today, birth_date)` olur. Takvim fonksiyonları tarih dizgeleri kullanır ve Node ile tarayıcı aynı testleri çalıştırır.
