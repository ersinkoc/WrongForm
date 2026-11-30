# 0005 — Takvim ve saat dilimi

Durum: Kabul edildi

## Bağlam

@oxog/kairos 1.1.0 artık günü ve yıl geçişini işledi. `YYYY-MM-DD` yerel gece yarısında ayrıştırılıyor. Tallinn ve New York'ta yaz saati farkları `getTimezoneOffset` işaret düzeniyle döndü.

## Karar

Sunucu ve admin tarih hesaplarında Kairos kullanılır. Saat dilimi dönüşümünde dönen yerel saat gösterim için kullanılır. Tarih-only kalıcılığında ISO gün dizgesi saklanır.

## Sonuçlar

Engine'in saf tarih aritmetiği, 02 ve 05 numaralı şartnameleri izler.
