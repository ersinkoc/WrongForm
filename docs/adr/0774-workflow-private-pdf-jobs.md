# ADR 0774 — Akıştan özel PDF işi

Durum: Kabul edildi

## Bağlam

Bir akış onaydan sonra yanıtın sürümünü özel PDF olarak arşivleyebilir. Belge üreticisi depolama ve Chromium işlemlerini ayrı işte yapar.

## Karar

- Akış, değişmez yayını yapan etkin kullanıcı veya API anahtarının kaynak yanıtta belge okuma ve üretme yetkileriyle iş oluşturur. İşçi, yürütme ve çıktı yazımı sırasında aynı izinleri yeniden değerlendirir.
- İş, kuruluş ve akış tokenı başına benzersizdir. İlk çağrı akış sonucunu yazmadan işlemli belge olayı oluşturur. Hazır veya başarısız iş, aynı adımı eldeki sonuçla tekrar çağırır.
- Belge yalnız kaynak yanıta eklenir. İptal edilen ya da ilerlemiş token iş sonucunu uygulamaz. Kapanan token için yayımlanmamış iş özel çıktı oluşturmaz.
- PDF işi var olan özel depoyu, şablon denetimini ve renderer politikasını kullanır.

## Sonuçlar

Akış ve PDF işleri bağımsız yeniden teslim edilebilir. Sonuç kabulü kalıcı görev girdisiyle tekilleşir.
