# ADR 0639 — Hazırlanmış kağıt sayfasını ayrı ayrı çıkar

Durum: Kabul edildi

## Bağlam

Birden çok sayfanın tek görüntü isteğine verilmesi köken eşlemesini ve geçersiz bir sayfanın yeniden denenmesini zorlaştırır.

## Karar

Hazırlanmış PNG, JPEG ve WebP sayfaları mevcut kuruluş AI taşımasından sırayla geçer. İstem yalnız form yapısını ister ve yanıt verisini çıkarmamasını belirtir. VLD sayfa şeması ve çıktı bayt sınırı her sayfada uygulanır. Geçersiz model yanıtı yalnız o sayfada bir kez yeniden denenir. Her tamamlanan sayfa ilerleme bildirir.

## Sonuçlar

Hazırlama, yetki ve kullanıcı onayı çağıranın işidir. Ayrıştırma taslak veya dosya kaydı oluşturmaz.
