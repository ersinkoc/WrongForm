# ADR 0690 — Toplama planında sonuç biçimi ve takvim dönemi

Durum: Kabul edildi

## Bağlam

Yerel model, bir dönem için istenen tek sonucu takvim kırılımı olarak üretebiliyor. Elle oluşturduğu tarih değerleri de derleyici tür denetiminden geçmeyebiliyor.

## Karar

Model planı tek sonuç veya kırılım biçimini seçer. Ayrı dönem, ay, çeyrek veya yıl ve isteğe bağlı yıl numarasıyla ifade edilir. Sunucu bunu isteğin UTC yılına göre gönderim zamanı filtresine dönüştürür. Dönem içeren planda ikinci bir gönderim zamanı filtresi reddedilir.

## Sonuçlar

JSON Şema tek sonuçta boyut alanlarını, kırılımda boş boyut listesini engeller. Çıkan filtre ve toplama sorgusu mevcut yetki, tür ve gizlilik denetimlerinden geçer.
