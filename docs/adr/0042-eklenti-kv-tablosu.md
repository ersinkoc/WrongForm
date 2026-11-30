# 0042 — Eklenti KV tablosu

Durum: Kabul edildi

## Bağlam

Her eklentinin KV verisi kendi şemasında ve tenant kapsamında saklanır. Eklenti özel migration taşımadan KV kullanabilir.

## Karar

Onaylı `storage:own` için kurulum, eklenti şemasındaki ayrılmış `kv` tablosunu eklenti migration'larından önce oluşturur. Kernel işlemi ayrı checksum ile kaydedilir. Çalışma zamanı eklenti kimliğinden tabloyu seçer, tenant filtresi ve FORCE RLS kullanır. TTL PostgreSQL saatiyle okunur.

## Sonuçlar

Tekrar kurulum tabloyu ve mevcut değerleri korur. Aynı anahtar iki tenant veya eklenti arasında bağımsızdır. Süresi dolan değer SDK okumasından çıkar.
