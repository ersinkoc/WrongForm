# ADR 0974 — Hazır özel veritabanını kuruluş için ayırma

Durum: Kabul edildi

## Bağlam

Hazırlanmış hedefin geçerli kuruluş için ayrılması, veri kopyasından ve yönlendirme değişikliğinden önce yapılabilmelidir.

## Karar

Kurulum `wrongform tenant-database reserve` ile kuruluş ve hedef verir. Komut birincildeki kuruluşu doğrular ve farklı bir etkin hedefe bağlı kuruluşu reddeder. Hedef kendi veritabanında tek sahiplik satırını ekler. Var olan aynı eşleşme yeniden kullanılabilir. Farklı kuruluş veya farklı ad reddedilir. Hazırlanmamış hedefe rezervasyon yapılmaz.

## Sonuçlar

Komut trafik yönlendirmez ve kuruluş içeriğini kopyalamaz. Bağlantı denetimi var olan sahiplik kaydının birincildeki hedefle eşleşmesini arar.
