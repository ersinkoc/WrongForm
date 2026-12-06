# ADR 0504 — Otomatik PDF varsayılan marka üstbilgisi

Durum: Kabul edildi

## Bağlam

Çok sayfalı çıktının ayrı sayfalarında belge başlığı ve kuruluş markası görünmelidir.

## Karar

Yayımlanmış üstbilgi ayarı yoksa başlık ve forma atanmış temanın temiz logosu yinelenir. Açıkça boş şablon üstbilgiyi kapatır. Özel şablon aynen uygulanır. Varsayılan satır baskı yönünün başlangıç kenarından başlar. Logo varsa üst kenar en az 15 mm olur.

Logo aynı kuruluşun özel deposundan okunur, boyut ve SHA-256 ile doğrulanır. En fazla 160 KiB olan PNG, JPEG ve WebP gömülür. Daha büyük bir logo, oluşturucunun alt şablon başına sınırını aşabileceğinden başlık logosuz basılır.

## Sonuçlar

Üstbilgi ağ isteği gerektirmez. Basılı başlık her sayfada okunabilir kalır.
