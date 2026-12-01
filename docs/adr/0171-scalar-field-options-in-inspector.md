# 0171 — Alan türünün ayarlarını düzenleme

Durum: Kabul edildi

## Bağlam

Inspector etiket ve yerleşim ayarlarını gösteriyor. Kurulu alan tipleri, kendi ayarlarının şemasını katalog üzerinden sunuyor.

## Karar

Katalogda etkin tip ve sürümle eşleşen alan için Radix Alan seçenekleri sekmesi açılır. JSON Schema metin, sayı, tam sayı, boolean ve metin enum denetimlerinin görünümünü belirler. Zorunlu olmayan değer boş bırakıldığında kaldırılır. Sekmenin tanımadığı alan ayarları korunur.

Değişiklikler kaydedilmeden önce alanın kayıtlı vld şemasıyla bir bütün olarak doğrulanır. Geçerli değişiklikler tek `node.set` işlemiyle kaydolur. Bu sayede alt ve üst sınır gibi birbirine bağlı ayarlar beraber değiştirilebilir.

## Sonuçlar

Geçersiz ayar revizyon oluşturmaz. Geçerli ayarlar önizlemede aynı alan bileşeniyle çalışır ve geri alınabilir. Yapısal denetimler ve eklenti inspector'ları P2-T09 kapsamındadır.
