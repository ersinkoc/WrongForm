# ADR 0536 — PDF yerleşim bağlarını basılabilir kapsamdan çöz

Durum: Kabul edildi

## Bağlam

PDF üzerindeki alanlar, kurallardan sonra basılabilir kalan form verisini ve belge bağlamını kullanmalı.

## Karar

Alan bağı biçimlenmiş baskı değerini kullanır. `upper`, `digits` ve tarih biçimi açıkça seçildiğinde ham basılabilir skaler uygulanır. WFX ifadeleri tek belge değerlendirme bütçesini paylaşır. İşaretler kesin eşitlikle açılır. Görsel bağı yalnız alan anahtarını iletir. Belge QR'ı için çağıranın verdiği doğrulama adresi kullanılır.

## Sonuçlar

Çözücü ağ veya dosya erişimi yapmaz. Uygun olmayan ya da boş sonuç yerleşimde içerik üretmez. Eksik görselin yetki ve içerik kararını belge işçisi verir.
