# 0135 — Sunucu sırasına göre form düzenleme dönüşümü

Durum: Kabul edildi

## Bağlam

Bir taşıma veya silme op’u eski ebeveyn ve dizini taşımaz. Bekleyen bir işlem grubu, kendi önceki op’larının oluşturduğu veya kaldırdığı öğeleri kullanabilir.

## Karar

- Dönüşüm doğrulanmış taban şeması ve tam işlem gruplarından oluşan kesintisiz uzak geçmişle çalışır. `apply` geçerliliği ve gerçekleşen değişikliği doğrular. Kaynak konumu o op’tan önceki şemadan alınır.
- Sayfa, kardeş ve değişken dizilerinin ekleme aralıkları yerel ve sunucu sıraları arasında eşlenir. Uzak ekleme aynı aralıkta önceliklidir. Aynı öğenin taşınmasında önce her iki kaynak konumu çıkarılır.
- Bir işlem grubu önce eski iyimser şemada, sonra yeni sunucu şemasında değerlendirilir. Ret halinde yeni şema ve aralık değişiklikleri geri alınır. Onaylı grup kendi revizyonunda kuyruktan düşer ve sonraki sunucu işlemleri ayrı uygulanır.
- Dönüşüm hedefleri güncel ağaçtan, yetki ve sürüm doğrulaması çağıranın katmanından gelir. Eksik revizyon `resync_required` döndürür.

## Sonuçlar

Sunucu ve istemci aynı dönüşümü kullanır. İyimser kuyruk, başarılı onaylar ve retlerden sonra sunucu şemasından yeniden üretilir.
