# ADR 0286 — Builder AI istem bağlamı

Durum: Kabul edildi

## Bağlam

Formun yapısı ve etkin katkıları öneri üretmek için gerekir. Bir alan komutunda komşu ayrıntıları istemi büyütür. Tekrarlanan anahtarlar, metin aramasıyla yanlış alana bağlanabilir.

## Karar

Bağlam seçilen dil ve formun varsayılan dili ile form şemasını sıralı ve kompakt gösterir. Seçim varsa alt ağaç, ebeveynler ve WFX çözümlemesinin doğrudan veya dolaylı bağımlılıkları ayrıntılıdır. Diğer alanların kimliği, türü ve yerel başlığı yeterlidir. Form şeması dışında saklanan yanıtlar, kimlik veya bağlantı verileri alınmaz.

Etkin tenant kataloğunda her alanın sürümü, AI açıklaması ve VLD prop özeti bulunur. Etkin fonksiyonların imzaları ve doğrulayıcıların parametre açıklamaları aynı katkılardan gelir.

## Sonuçlar

Eklenebilir tip kataloğu etkin eklentilerle sınırlıdır. Bölüm ve tekrar bağlamı korunur. Serileştirici saf çalışır ve taslağa yazmaz.
